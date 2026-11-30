import { BunFileSystem } from "@effect/platform-bun";
import { assert, describe, expect, it, layer } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";
import { Etag, HttpPlatform, HttpServerRequest } from "effect/http";

import { rangeOf, Requested, serveCopy } from "../src/Copies.ts";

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

const AUDIO = "http://localhost/copies/w-0123456789ab/audio/book.m4b";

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

const served = (url: string, headers: Record<string, string>) =>
	Effect.provideService(
		serveCopy,
		HttpServerRequest.HttpServerRequest,
		HttpServerRequest.fromWeb(new Request(url, { headers }))
	);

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
});
