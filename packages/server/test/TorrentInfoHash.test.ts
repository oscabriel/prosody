import { createHash } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { infoHashOf } from "../src/TorrentInfoHash.ts";

const bytesOf = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));

const V1 =
	"d5:filesld6:lengthi12e4:pathl6:folder9:book.epubeee4:name4:book12:piece lengthi16384e6:pieces20:\u0000ÿe:dli0123456789abce";

const HYBRID =
	"d9:file treed9:book.epubd0:d6:lengthi12eeee12:meta versioni2e4:name4:book6:pieces20:aaaaaaaaaaaaaaaaaaaae";

const V2 =
	"d9:file treed9:book.epubd0:d6:lengthi12eeee12:meta versioni2e4:name4:booke";

const around = (info: string) =>
	bytesOf(
		`d8:announce14:http://tracker13:creation datei-1e4:info${info}5:nodesll4:hosti6881eeee`
	);

const digest = (algorithm: string, info: string) =>
	createHash(algorithm).update(bytesOf(info)).digest("hex").slice(0, 40);

describe("a torrent file's infohash", () => {
	it.effect("is the SHA-1 of its raw info dictionary", () =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* infoHashOf(around(V1)), {
				hash: digest("sha1", V1),
				alternate: Option.none(),
			});
		})
	);

	it.effect("matches a hash worked out by hand", () =>
		Effect.gen(function* () {
			const { hash } = yield* infoHashOf(bytesOf("d4:infod4:name1:aee"));

			assert.strictEqual(hash, "9e3f71178c577dcb032d2d7dfbb436d21769d456");
		})
	);

	it.effect("has a version 2 alternate when the torrent is a hybrid", () =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* infoHashOf(around(HYBRID)), {
				hash: digest("sha1", HYBRID),
				alternate: Option.some(digest("sha256", HYBRID)),
			});
		})
	);

	it.effect("is the shortened SHA-256 for version 2 alone", () =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* infoHashOf(around(V2)), {
				hash: digest("sha256", V2),
				alternate: Option.none(),
			});
		})
	);

	it.effect("ignores an info entry nested in another dictionary", () =>
		Effect.gen(function* () {
			const { hash } = yield* infoHashOf(
				bytesOf(`d1:ad4:infod1:xi1eee4:info${V1}e`)
			);

			assert.strictEqual(hash, digest("sha1", V1));
		})
	);

	it.effect("reads only its own part of a larger buffer", () =>
		Effect.gen(function* () {
			const file = around(V1);
			const padded = new Uint8Array(file.length + 8);

			padded.set(file, 4);

			const { hash } = yield* infoHashOf(padded.subarray(4, 4 + file.length));

			assert.strictEqual(hash, digest("sha1", V1));
		})
	);

	it.effect.each([
		["nothing", ""],
		["a web page", "<html></html>"],
		["a list", "l4:infodee"],
		["no info", "d8:announce4:http1:ae"],
		["info that is not a dictionary", "d4:info3:abce"],
		["an end inside info", "d4:infod4:name4:book"],
		["an end inside a string", "d4:infod4:name9:booke"],
		["an end inside a string's length", "d4"],
		["an end inside a number", "d4:infod6:lengthi12"],
		["an end before a value", "d4:info"],
		["a malformed number", "d4:infod6:lengthi1x2eee"],
		["a key that is not a string", "di1e4:infodee"],
		["a negative length", "d-1:ae"],
		["info twice", "d4:infode4:infodee"],
		["endless nesting", `d1:a${"l".repeat(100_000)}`],
	] as const)("cannot come from %s", ([, file]) =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(infoHashOf(bytesOf(file)));

			assert.strictEqual(error._tag, "TorrentUnreadable");
		})
	);
});
