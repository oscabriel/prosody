import {
	ACTIVE_READER_KEY,
	APP_CACHE,
	FRESH,
	isPrivateCache,
	isPrivateWorkId,
	pieceOf,
	piecesOf,
	privateCacheOf,
	rangeOf,
	sliceOf,
	speechCacheOwner,
	speechCachesFor,
	speechPathOf,
	speechUrl,
} from "./OnDevice.ts";
import { SHARE_PATH, shareHref } from "./SharePath.ts";

declare const self: ServiceWorkerGlobalScope;

declare const SHELL: ReadonlyArray<string>;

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

	const cache = await caches.open(APP_CACHE);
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

	const cache = await caches.open(APP_CACHE);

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
	const cache = await caches.open(APP_CACHE);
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

const share = async (request: Request): Promise<Response> =>
	Response.redirect(
		new URL(shareHref(await request.formData()), request.url).href,
		303
	);

const built = async (request: Request): Promise<Response> => {
	const kept = await caches.match(request);

	return kept ?? (await fetch(request));
};

const copyFile = async (request: Request, path: string): Promise<Response> => {
	const network = fetch(request);
	const isText = path.endsWith("/contents.json") || path.includes("/text/");

	try {
		return isText ? await network : await soon(network);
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

		return (
			(await caches.match(request, {
				cacheName: privateCacheOf(reader, work),
			})) ?? Response.error()
		);
	}
};

const piecesFrom = (
	path: string,
	from: number,
	to: number,
	scope: MultiCacheQueryOptions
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

			const piece = await caches.match(key, scope);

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
	scope: MultiCacheQueryOptions
): Promise<Response> => {
	const key = pieceOf(path, 0);

	const first = await caches.match(key, scope);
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

	return new Response(piecesFrom(path, from, to, scope), {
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

	return await keptAudio(request, path, {
		cacheName: privateCacheOf(reader, work),
	});
};

const keptSpeechCache = async (
	pathname: string
): Promise<string | undefined> => {
	const reader = await readActiveReader();
	const asked = speechPathOf(pathname);

	if (reader === null || asked === undefined) {
		return undefined;
	}

	const { version, work } = asked;

	const names = speechCachesFor(await caches.keys(), reader, work).filter(
		(name) =>
			version === undefined || speechCacheOwner(name)?.version === version
	);

	const finished = await Promise.all(
		names.map(
			async (cacheName) =>
				(await caches.match(speechUrl(work), { cacheName })) !== undefined
		)
	);

	return names.findLast((_, index) => finished[index] === true);
};

const speechFile = async (
	request: Request,
	pathname: string
): Promise<Response> => {
	try {
		return await fetch(request);
	} catch {
		const cacheName = await keptSpeechCache(pathname);

		return cacheName === undefined
			? Response.error()
			: ((await caches.match(pathname, { cacheName })) ?? Response.error());
	}
};

const keptSpeechAudio = async (
	request: Request,
	path: string
): Promise<Response> => {
	const cacheName = await keptSpeechCache(path);

	return cacheName === undefined
		? await fetch(path, { headers: request.headers })
		: await keptAudio(request, path, { cacheName });
};

const install = async (): Promise<void> => {
	const cache = await caches.open(APP_CACHE);

	await cache.addAll(SHELL);
	await self.skipWaiting();
};

const activate = async (): Promise<void> => {
	const cache = await caches.open(APP_CACHE);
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
			(async () => {
				await writeActiveReader(null);
				await deleteAllPrivateCaches();
			})()
		);

		return;
	}

	if (signal.startsWith(READER_PREFIX)) {
		const raw = signal.slice(READER_PREFIX.length);

		event.waitUntil(writeActiveReader(raw === "" ? null : raw));
	}
});

const answerSpeech = (event: FetchEvent, url: URL): void => {
	if (url.searchParams.has("kept")) {
		event.respondWith(keptSpeechAudio(event.request, url.pathname));
	} else if (!url.pathname.endsWith("/voice.m4a")) {
		event.respondWith(speechFile(event.request, url.pathname));
	}
};

const isAppPage = ({ pathname }: URL): boolean =>
	["/", "/desk", "/account", SHARE_PATH].includes(pathname) ||
	pathname.startsWith("/desk/") ||
	pathname.startsWith("/read/");

const isShare = (request: Request, url: URL): boolean =>
	request.method === "POST" &&
	request.mode === "navigate" &&
	url.origin === self.location.origin &&
	url.pathname === SHARE_PATH;

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);

	if (isShare(request, url)) {
		event.respondWith(share(request));

		return;
	}

	if (
		request.method !== "GET" ||
		url.origin !== self.location.origin ||
		url.searchParams.has(FRESH)
	) {
		return;
	}

	if (request.mode === "navigate" && isAppPage(url)) {
		event.respondWith(page(request));
	} else if (SHELL.includes(url.pathname)) {
		event.respondWith(built(request));
	} else if (
		url.pathname.startsWith("/copies/") &&
		url.searchParams.has("kept")
	) {
		event.respondWith(keptAudio(request, url.pathname, {}));
	} else if (
		url.pathname.startsWith("/copies/") &&
		!url.pathname.includes("/audio/")
	) {
		event.respondWith(copyFile(request, url.pathname));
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
	} else if (url.pathname.startsWith("/speech/")) {
		answerSpeech(event, url);
	}
});
