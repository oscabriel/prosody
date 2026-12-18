import { Context, Data, Effect, FileSystem, Option } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

export const COPIES = "/copies";

export const CopiesRoot = Context.Reference<string>(
	"@prosody/server/CopiesRoot",
	{ defaultValue: () => COPIES }
);

export const SERVED =
	/^(?:contents\.json|timeline\.json|cover\.jpg|text\/.+|pictures\/[^/]+|audio\/[^/]+)$/u;

const WORK = /^w-[0-9a-f]{12}$/u;

const TYPES = new Map([
	["m4b", "audio/mp4"],
	["m4a", "audio/mp4"],
	["mp3", "audio/mpeg"],
	["xhtml", "application/xhtml+xml"],
	["html", "text/html; charset=utf-8"],
	["htm", "text/html; charset=utf-8"],
	["json", "application/json"],
	["jpg", "image/jpeg"],
	["jpeg", "image/jpeg"],
	["png", "image/png"],
	["gif", "image/gif"],
	["webp", "image/webp"],
	["svg", "image/svg+xml"],
	["css", "text/css; charset=utf-8"],
	["woff", "font/woff"],
	["woff2", "font/woff2"],
	["ttf", "font/ttf"],
	["otf", "font/otf"],
]);

const METHODS = new Set(["GET", "HEAD"]);

const notFound = HttpServerResponse.text("Not Found", { status: 404 });

export type Requested = Data.TaggedEnum<{
	Whole: { readonly size: number };
	Part: {
		readonly offset: number;
		readonly length: number;
		readonly size: number;
	};
	Unsatisfiable: { readonly size: number };
}>;

export const Requested = Data.taggedEnum<Requested>();

export const rangeOf = (
	header: string | undefined,
	size: number
): Requested => {
	const match = /^bytes=(?<from>\d*)-(?<to>\d*)$/u.exec(header ?? "");
	const from = match?.groups?.from ?? "";
	const to = match?.groups?.to ?? "";

	if (match === null || (from === "" && to === "")) {
		return Requested.Whole({ size });
	}

	const offset = from === "" ? Math.max(0, size - Number(to)) : Number(from);

	const last =
		from === "" || to === "" ? size - 1 : Math.min(Number(to), size - 1);

	return offset > last
		? Requested.Unsatisfiable({ size })
		: Requested.Part({ offset, length: last - offset + 1, size });
};

export const etagOf = (size: number, mtime: Option.Option<Date>): string =>
	Option.match(mtime, {
		onNone: () => `W/"${size}"`,
		onSome: (modified) => `W/"${size}-${modified.getTime()}"`,
	});

const opaque = (tag: string) => tag.trim().replace(/^W\//u, "");

export const etagMatches = (
	header: string | undefined,
	etag: string
): boolean => {
	const wanted = (header ?? "").trim();

	if (wanted === "") {
		return false;
	}

	if (wanted === "*") {
		return true;
	}

	return wanted
		.split(",")
		.some((tag) => tag.trim() !== "" && opaque(tag) === opaque(etag));
};

export const serveFileAt = Effect.fn("Copies.serveFileAt")(
	function* (filePath: string, fileName: string, cacheControl: string) {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const fs = yield* FileSystem.FileSystem;

		if (!METHODS.has(request.method)) {
			return notFound;
		}

		const info = yield* fs.stat(filePath).pipe(Effect.option);

		if (Option.isNone(info) || info.value.type !== "File") {
			return notFound;
		}

		const size = Number(info.value.size);

		const contentType = TYPES.get(
			fileName.split(".").at(-1)?.toLowerCase() ?? ""
		);

		const etag = etagOf(size, info.value.mtime);

		const headers: Record<string, string> = Option.match(info.value.mtime, {
			onNone: () => ({
				"accept-ranges": "bytes",
				"cache-control": cacheControl,
				etag,
			}),
			onSome: (modified) => ({
				"accept-ranges": "bytes",
				"cache-control": cacheControl,
				etag,
				"last-modified": modified.toUTCString(),
			}),
		});

		if (etagMatches(request.headers["if-none-match"], etag)) {
			return HttpServerResponse.empty({ status: 304, headers });
		}

		const typed =
			contentType === undefined
				? headers
				: { ...headers, "content-type": contentType };

		const requested = rangeOf(request.headers.range, size);

		if (request.method === "HEAD") {
			return Requested.$match(requested, {
				Whole: () =>
					HttpServerResponse.empty({
						status: 200,
						headers: { ...typed, "content-length": String(size) },
					}),
				Unsatisfiable: ({ size: whole }) =>
					HttpServerResponse.empty({
						status: 416,
						headers: { ...headers, "content-range": `bytes */${whole}` },
					}),
				Part: ({ offset, length, size: whole }) =>
					HttpServerResponse.empty({
						status: 206,
						headers: {
							...typed,
							"content-length": String(length),
							"content-range": `bytes ${offset}-${offset + length - 1}/${whole}`,
						},
					}),
			});
		}

		const response = yield* Requested.$match(requested, {
			Whole: () => HttpServerResponse.file(filePath, { contentType, headers }),
			Unsatisfiable: ({ size: whole }) =>
				Effect.succeed(
					HttpServerResponse.empty({
						status: 416,
						headers: { ...headers, "content-range": `bytes */${whole}` },
					})
				),
			Part: ({ offset, length, size: whole }) =>
				HttpServerResponse.file(filePath, {
					contentType,
					status: 206,
					offset,
					bytesToRead: length,
					headers: {
						...headers,
						"content-range": `bytes ${offset}-${offset + length - 1}/${whole}`,
					},
				}),
		});

		return HttpServerResponse.setHeaders(response, headers);
	},
	Effect.catchCause(() => Effect.succeed(notFound))
);

export const serveCopy = Effect.gen(function* () {
	const request = yield* HttpServerRequest.HttpServerRequest;
	const root = yield* CopiesRoot;

	const route = decodeURIComponent(
		new URL(request.url, "http://localhost").pathname
	);

	const parts = route.split("/");
	const work = parts[2] ?? "";
	const rest = parts.slice(3);
	const file = rest.join("/");

	if (
		!METHODS.has(request.method) ||
		!WORK.test(work) ||
		!SERVED.test(file) ||
		rest.some((part) => part === "" || part === "." || part === "..")
	) {
		return notFound;
	}

	return yield* serveFileAt(`${root}/${work}/${file}`, file, "no-cache");
}).pipe(Effect.catchCause(() => Effect.succeed(notFound)));
