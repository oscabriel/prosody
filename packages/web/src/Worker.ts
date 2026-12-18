import {
	isPrivateCache,
	isPrivateWorkId,
	pieceOf,
	piecesOf,
	privateCacheOf,
	rangeOf,
	sliceOf,
} from "./OnDevice.ts";

declare const self: ServiceWorkerGlobalScope;

declare const SHELL: ReadonlyArray<string>;

const APP = "app";

const ACTIVE_READER_KEY = "/_prosody_active_reader";

const PATIENCE = 3000;

let activeReader: string | null = null;

let readerState: "unloaded" | "cleared" | "known" = "unloaded";

const readActiveReader = async (): Promise<string | null> => {
	if (readerState === "cleared") {
		return null;
	}

	if (readerState === "known") {
		return activeReader;
	}

	const cache = await caches.open(APP);
	const stored = await cache.match(ACTIVE_READER_KEY);

	if (readerState !== "unloaded") {
		return activeReader;
	}

	if (stored === undefined) {
		return null;
	}

	const text = await stored.text();

	if (readerState !== "unloaded") {
		return activeReader;
	}

	const value = text.trim();

	activeReader = value === "" ? null : value;
	readerState = activeReader === null ? "unloaded" : "known";

	return activeReader;
};

const writeActiveReader = async (reader: string | null): Promise<void> => {
	activeReader = reader;
	readerState = reader === null || reader === "" ? "cleared" : "known";

	const cache = await caches.open(APP);

	if (reader === null || reader === "") {
		await cache.delete(ACTIVE_READER_KEY);

		return;
	}

	await cache.put(
		ACTIVE_READER_KEY,
		new Response(reader, { headers: { "content-type": "text/plain" } })
	);
};

const deleteAllPrivateCaches = async (): Promise<void> => {
	const names = await caches.keys();

	await Promise.all(
		names.filter(isPrivateCache).map(async (name) => await caches.delete(name))
	);
};

const soon = async (network: Promise<Response>): Promise<Response> => {
	const late = Promise.withResolvers<never>();

	const timer = setTimeout(() => {
		late.reject(new Error("The network is slow to answer"));
	}, PATIENCE);

	try {
		return await Promise.race([network, late.promise]);
	} finally {
		clearTimeout(timer);
	}
};

const page = async (request: Request): Promise<Response> => {
	const cache = await caches.open(APP);
	const network = fetch(request);

	try {
		const response = await soon(network);

		if (response.ok) {
			await cache.put("/", response.clone());
		}

		return response;
	} catch {
		return (await cache.match("/")) ?? (await network);
	}
};

const built = async (request: Request): Promise<Response> => {
	const kept = await caches.match(request);

	return kept ?? (await fetch(request));
};

const copyFile = async (request: Request): Promise<Response> => {
	const network = fetch(request);

	try {
		return await soon(network);
	} catch {
		return (await caches.match(request)) ?? (await network);
	}
};

const privateWorkFrom = (pathname: string): string | undefined => {
	const parts = pathname.split("/");
	const work = parts[2] ?? "";

	return isPrivateWorkId(work) ? work : undefined;
};

const privateFile = async (
	request: Request,
	pathname: string
): Promise<Response> => {
	try {
		return await fetch(request);
	} catch {
		const reader = await readActiveReader();
		const work = privateWorkFrom(pathname);

		if (reader === null || work === undefined) {
			return Response.error();
		}

		const cache = await caches.open(privateCacheOf(reader, work));

		return (await cache.match(request)) ?? Response.error();
	}
};

const piecesFrom = (
	path: string,
	from: number,
	to: number,
	cache: Cache | null
): ReadableStream<Uint8Array> => {
	const indexes = piecesOf(from, to);
	let next = 0;

	return new ReadableStream<Uint8Array>({
		pull: async (controller) => {
			const index = indexes[next];

			if (index === undefined) {
				controller.close();

				return;
			}

			next += 1;

			const key = pieceOf(path, index);

			const piece =
				cache === null ? await caches.match(key) : await cache.match(key);

			if (piece === undefined) {
				controller.error(new Error("A piece of the kept audio is missing"));

				return;
			}

			const [start, end] = sliceOf(index, from, to);
			const blob = await piece.blob();
			const slice = blob.slice(start, end);

			controller.enqueue(new Uint8Array(await slice.arrayBuffer()));
		},
	});
};

const keptAudio = async (
	request: Request,
	path: string,
	scoped: Cache | null
): Promise<Response> => {
	const key = pieceOf(path, 0);

	const first =
		scoped === null ? await caches.match(key) : await scoped.match(key);

	const size = Number(first?.headers.get("content-range")?.split("/")[1]);

	if (first === undefined || !Number.isFinite(size)) {
		return await fetch(path, { headers: request.headers });
	}

	const header = request.headers.get("range");
	const [from, to] = rangeOf(header, size);

	if (from > to) {
		return new Response(null, {
			status: 416,
			headers: { "content-range": `bytes */${size}` },
		});
	}

	return new Response(piecesFrom(path, from, to, scoped), {
		status: header === null ? 200 : 206,
		headers: {
			"accept-ranges": "bytes",
			"content-length": String(to - from + 1),
			"content-range": `bytes ${from}-${to}/${size}`,
			"content-type": first.headers.get("content-type") ?? "audio/mp4",
		},
	});
};

const keptPrivateAudio = async (
	request: Request,
	path: string
): Promise<Response> => {
	const reader = await readActiveReader();
	const work = privateWorkFrom(path);

	if (reader === null || work === undefined) {
		return await fetch(path, { headers: request.headers });
	}

	const cache = await caches.open(privateCacheOf(reader, work));

	return await keptAudio(request, path, cache);
};

const install = async (): Promise<void> => {
	const cache = await caches.open(APP);

	await cache.addAll(SHELL);
	await self.skipWaiting();
};

const activate = async (): Promise<void> => {
	const cache = await caches.open(APP);
	const current = new Set([...SHELL, ACTIVE_READER_KEY]);

	const kept = await cache.keys();

	const old = kept.filter(
		(request) => !current.has(new URL(request.url).pathname)
	);

	await Promise.all(old.map(async (request) => await cache.delete(request)));
	await self.clients.claim();
};

self.addEventListener("install", (event) => {
	event.waitUntil(install());
});

self.addEventListener("activate", (event) => {
	event.waitUntil(activate());
});

const READER_PREFIX = "prosody:reader:";

self.addEventListener("message", (event) => {
	if (Object.prototype.toString.call(event.data) !== "[object String]") {
		return;
	}

	const signal = String(event.data);

	if (signal === "prosody:clear-private") {
		event.waitUntil(
			Promise.all([writeActiveReader(null), deleteAllPrivateCaches()])
		);

		return;
	}

	if (signal.startsWith(READER_PREFIX)) {
		const raw = signal.slice(READER_PREFIX.length);

		event.waitUntil(writeActiveReader(raw === "" ? null : raw));
	}
});

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);

	if (request.method !== "GET" || url.origin !== self.location.origin) {
		return;
	}

	if (
		request.mode === "navigate" &&
		(url.pathname === "/" ||
			url.pathname === "/desk" ||
			url.pathname === "/account" ||
			url.pathname.startsWith("/desk/") ||
			url.pathname.startsWith("/read/"))
	) {
		event.respondWith(page(request));
	} else if (SHELL.includes(url.pathname)) {
		event.respondWith(built(request));
	} else if (
		url.pathname.startsWith("/copies/") &&
		url.searchParams.has("kept")
	) {
		event.respondWith(keptAudio(request, url.pathname, null));
	} else if (
		url.pathname.startsWith("/copies/") &&
		!url.pathname.includes("/audio/")
	) {
		event.respondWith(copyFile(request));
	} else if (
		url.pathname.startsWith("/private/") &&
		url.searchParams.has("kept")
	) {
		event.respondWith(keptPrivateAudio(request, url.pathname));
	} else if (
		url.pathname.startsWith("/private/") &&
		!url.pathname.includes("/audio/")
	) {
		event.respondWith(privateFile(request, url.pathname));
	}
});
