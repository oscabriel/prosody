import { BunFileSystem } from "@effect/platform-bun";
import { assert, describe, expect, it, layer } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option } from "effect";
import {
	Etag,
	HttpPlatform,
	HttpServerRequest,
	HttpServerResponse,
} from "effect/http";

import {
	etagMatches,
	etagOf,
	rangeOf,
	Requested,
	serveCopy,
} from "../src/Copies.ts";

const SIZE = 1000;

describe("a byte range", () => {
	it("is read in the three forms a media element asks for", () => {
		expect(rangeOf("bytes=0-99", SIZE)).toStrictEqual(
			Requested.Part({ offset: 0, length: 100, size: SIZE })
		);
		expect(rangeOf("bytes=900-", SIZE)).toStrictEqual(
			Requested.Part({ offset: 900, length: 100, size: SIZE })
		);
		expect(rangeOf("bytes=-100", SIZE)).toStrictEqual(
			Requested.Part({ offset: 900, length: 100, size: SIZE })
		);
	});

	it("stops at the end of the file", () => {
		expect(rangeOf("bytes=900-5000", SIZE)).toStrictEqual(
			Requested.Part({ offset: 900, length: 100, size: SIZE })
		);
		expect(rangeOf("bytes=-5000", SIZE)).toStrictEqual(
			Requested.Part({ offset: 0, length: 1000, size: SIZE })
		);
	});

	it("asks for the whole file when there is no header, or one it cannot read", () => {
		expect(rangeOf(undefined, SIZE)).toStrictEqual(
			Requested.Whole({ size: SIZE })
		);
		expect(rangeOf("", SIZE)).toStrictEqual(Requested.Whole({ size: SIZE }));
		expect(rangeOf("bytes=-", SIZE)).toStrictEqual(
			Requested.Whole({ size: SIZE })
		);
		expect(rangeOf("bytes=0-1,5-9", SIZE)).toStrictEqual(
			Requested.Whole({ size: SIZE })
		);
		expect(rangeOf("items=0-99", SIZE)).toStrictEqual(
			Requested.Whole({ size: SIZE })
		);
	});

	it("cannot be satisfied when it starts past the end of the file", () => {
		expect(rangeOf("bytes=1000-", SIZE)).toStrictEqual(
			Requested.Unsatisfiable({ size: SIZE })
		);
		expect(rangeOf("bytes=2000-", SIZE)).toStrictEqual(
			Requested.Unsatisfiable({ size: SIZE })
		);
		expect(rangeOf("bytes=2000-3000", SIZE)).toStrictEqual(
			Requested.Unsatisfiable({ size: SIZE })
		);
		expect(rangeOf("bytes=500-200", SIZE)).toStrictEqual(
			Requested.Unsatisfiable({ size: SIZE })
		);
	});

	it("cannot be satisfied when it asks for nothing, or the file is empty", () => {
		expect(rangeOf("bytes=-0", SIZE)).toStrictEqual(
			Requested.Unsatisfiable({ size: SIZE })
		);
		expect(rangeOf("bytes=0-", 0)).toStrictEqual(
			Requested.Unsatisfiable({ size: 0 })
		);
	});
});

describe("an entity tag", () => {
	const MODIFIED = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));

	it("is weak and drawn from the size and the modification time", () => {
		expect(etagOf(SIZE, Option.some(MODIFIED))).toBe(
			`W/"${SIZE}-${MODIFIED.getTime()}"`
		);
		expect(etagOf(SIZE, Option.none())).toBe(`W/"${SIZE}"`);
	});

	it("matches itself", () => {
		expect(etagMatches('W/"1000-5"', 'W/"1000-5"')).toBeTruthy();
	});

	it("matches the strong form of the same tag under weak comparison", () => {
		expect(etagMatches('"1000-5"', 'W/"1000-5"')).toBeTruthy();
		expect(etagMatches('W/"1000-5"', '"1000-5"')).toBeTruthy();
	});

	it("matches any tag in a list", () => {
		expect(etagMatches('"a", W/"1000-5" ,"b"', 'W/"1000-5"')).toBeTruthy();
		expect(etagMatches('"a","b"', 'W/"1000-5"')).toBeFalsy();
	});

	it("matches anything with a wildcard", () => {
		expect(etagMatches("*", 'W/"1000-5"')).toBeTruthy();
		expect(etagMatches(" * ", 'W/"1000-5"')).toBeTruthy();
	});

	it("does not match another tag, or no tag at all", () => {
		expect(etagMatches('W/"1000-6"', 'W/"1000-5"')).toBeFalsy();
		expect(etagMatches('"1000"', 'W/"1000-5"')).toBeFalsy();
		expect(etagMatches("", 'W/"1000-5"')).toBeFalsy();
		expect(etagMatches(",", 'W/"1000-5"')).toBeFalsy();
		expect(etagMatches(undefined, 'W/"1000-5"')).toBeFalsy();
	});
});

const COPY = "http://localhost/copies/w-0123456789ab";

const AUDIO = `${COPY}/audio/book.m4b`;

const StandFiles = Layer.effect(
	FileSystem.FileSystem,
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const file = yield* fs.makeTempFileScoped({ prefix: "prosody-copy-" });

		yield* fs.writeFile(file, new Uint8Array(SIZE));

		return FileSystem.makeNoop({ stat: () => fs.stat(file) });
	})
).pipe(Layer.provide(BunFileSystem.layer));

const Stand = HttpPlatform.layer.pipe(
	Layer.provideMerge(Layer.mergeAll(Etag.layerWeak, StandFiles))
);

const served = (url: string, headers: Record<string, string>, method = "GET") =>
	Effect.provideService(
		serveCopy,
		HttpServerRequest.HttpServerRequest,
		HttpServerRequest.fromWeb(new Request(url, { headers, method }))
	);

const bodyOf = (response: HttpServerResponse.HttpServerResponse) =>
	Effect.promise(async () => await HttpServerResponse.toWeb(response).text());

layer(Stand)("a reading copy's file", (test) => {
	test.effect("is sent whole without a range", () =>
		Effect.gen(function* () {
			const response = yield* served(AUDIO, {});

			assert.strictEqual(response.status, 200);
			assert.strictEqual(response.headers["accept-ranges"], "bytes");
		})
	);

	test.effect("is sent in part for a range it holds", () =>
		Effect.gen(function* () {
			const response = yield* served(AUDIO, { range: "bytes=900-" });

			assert.strictEqual(response.status, 206);
			assert.strictEqual(
				response.headers["content-range"],
				`bytes 900-999/${SIZE}`
			);
		})
	);

	test.effect("is refused with 416 for a range past its end", () =>
		Effect.gen(function* () {
			const response = yield* served(AUDIO, { range: "bytes=2000-" });

			assert.strictEqual(response.status, 416);
			assert.strictEqual(response.headers["content-range"], `bytes */${SIZE}`);
		})
	);

	test.effect("is not found outside the copies' served files", () =>
		Effect.gen(function* () {
			const response = yield* served(
				"http://localhost/copies/w-0123456789ab/source.epub",
				{ range: "bytes=2000-" }
			);

			assert.strictEqual(response.status, 404);
		})
	);

	test.effect("refuses personal import work ids on the shared copy route", () =>
		Effect.gen(function* () {
			const response = yield* served(
				"http://localhost/copies/w-p0123456789ab/contents.json",
				{}
			);

			assert.strictEqual(response.status, 404);
		})
	);

	test.effect("carries a weak entity tag and its modification time", () =>
		Effect.gen(function* () {
			const response = yield* served(AUDIO, {});
			const etag = response.headers.etag ?? "";

			assert.match(etag, /^W\/"1000-\d+"$/u);
			assert.isDefined(response.headers["last-modified"]);
			assert.strictEqual(response.headers["cache-control"], "no-cache");
		})
	);

	test.effect(
		"answers HEAD for the whole file with its headers and no body",
		() =>
			Effect.gen(function* () {
				const whole = yield* served(AUDIO, {});
				const response = yield* served(AUDIO, {}, "HEAD");

				assert.strictEqual(response.status, 200);
				assert.strictEqual(response.headers["content-length"], String(SIZE));
				assert.strictEqual(response.headers["content-type"], "audio/mp4");
				assert.strictEqual(response.headers["accept-ranges"], "bytes");
				assert.strictEqual(response.headers.etag, whole.headers.etag);
				assert.strictEqual(
					response.headers["last-modified"],
					whole.headers["last-modified"]
				);
				assert.strictEqual(response.body._tag, "Empty");
				assert.strictEqual(yield* bodyOf(response), "");
			})
	);

	test.effect("answers HEAD for a range with 206 and no body", () =>
		Effect.gen(function* () {
			const response = yield* served(AUDIO, { range: "bytes=900-" }, "HEAD");

			assert.strictEqual(response.status, 206);
			assert.strictEqual(response.headers["content-length"], "100");
			assert.strictEqual(
				response.headers["content-range"],
				`bytes 900-999/${SIZE}`
			);
			assert.strictEqual(response.headers["content-type"], "audio/mp4");
			assert.strictEqual(response.body._tag, "Empty");
		})
	);

	test.effect("answers HEAD for a range past its end with 416", () =>
		Effect.gen(function* () {
			const response = yield* served(AUDIO, { range: "bytes=2000-" }, "HEAD");

			assert.strictEqual(response.status, 416);
			assert.strictEqual(response.headers["content-range"], `bytes */${SIZE}`);
			assert.strictEqual(response.body._tag, "Empty");
		})
	);

	test.effect("is not modified when its tag is already held", () =>
		Effect.gen(function* () {
			const { headers } = yield* served(AUDIO, {});
			const etag = headers.etag ?? "";
			const strong = etag.replace(/^W\//u, "");

			for (const method of ["GET", "HEAD"]) {
				for (const held of [etag, strong, `"other", ${etag}`, "*"]) {
					const response = yield* served(
						AUDIO,
						{ "if-none-match": held },
						method
					);

					assert.strictEqual(response.status, 304);
					assert.strictEqual(response.headers.etag, etag);
					assert.strictEqual(response.body._tag, "Empty");
				}
			}
		})
	);

	test.effect("is sent again when the tag held is another", () =>
		Effect.gen(function* () {
			for (const method of ["GET", "HEAD"]) {
				const response = yield* served(
					AUDIO,
					{ "if-none-match": 'W/"1000-0"' },
					method
				);

				assert.strictEqual(response.status, 200);
			}
		})
	);

	test.effect("is not found for any method but GET and HEAD", () =>
		Effect.gen(function* () {
			for (const method of ["POST", "DELETE", "PUT"]) {
				const response = yield* served(AUDIO, {}, method);

				assert.strictEqual(response.status, 404);
			}
		})
	);

	test.effect("is sent with the type of what it holds", () =>
		Effect.gen(function* () {
			const expected = [
				["contents.json", "application/json"],
				["cover.jpg", "image/jpeg"],
				["audio/book.m4b", "audio/mp4"],
				["audio/BOOK.MP3", "audio/mpeg"],
				["text/ch1.xhtml", "application/xhtml+xml"],
				["text/style.css", "text/css; charset=utf-8"],
				["pictures/map.png", "image/png"],
			];

			for (const [file, type] of expected) {
				const response = yield* served(`${COPY}/${file}`, {}, "HEAD");

				assert.strictEqual(response.headers["content-type"], type, file);
			}
		})
	);
});
