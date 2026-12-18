import { assert, describe, expect, it } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import type { Timeline } from "@prosody/domain/Reading/Copy";
import { Effect, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
	activeKindOf,
	CopyFiles,
	copyUrl,
	isUnsyncedPair,
	kindOf,
} from "../src/Copy.ts";
import { ALICE, audioContents, textContents } from "./Fixtures.ts";

const sections = [{ path: "ch1.xhtml", title: "Chapter 1", sentences: 2 }];

const pair = audioContents({
	sections,
	chapters: [{ title: "Chapter 1", start: 0, end: 40 }],
});

const unsynced: Contents = { ...pair, synced: false };

const encoded = Schema.encodeSync(Contents)(unsynced);

const withFiles = Effect.provide(CopyFiles.layer);

const openFrom = (
	files: Readonly<
		Record<
			string,
			| typeof Contents.Encoded
			| typeof Timeline.Encoded
			| Omit<typeof Contents.Encoded, "synced">
		>
	>
) => {
	const asked: Array<string> = [];

	const client = HttpClient.make((request) =>
		Effect.sync(() => {
			const file = request.url.split("/").at(-1) ?? "";

			asked.push(file);

			return HttpClientResponse.fromWeb(
				request,
				file in files
					? Response.json(files[file])
					: new Response(null, { status: 404 })
			);
		})
	).pipe(
		HttpClient.mapRequest(HttpClientRequest.prependUrl("https://example.com"))
	);

	return Effect.gen(function* () {
		const copies = yield* CopyFiles;
		const opened = yield* copies.open(ALICE);

		return { asked, opened };
	}).pipe(withFiles, Effect.provideService(HttpClient.HttpClient, client));
};

describe("what kind of copy a room has", () => {
	it("knows a pair the press has not synced yet", () => {
		expect(isUnsyncedPair(unsynced)).toBeTruthy();
		expect(isUnsyncedPair(pair)).toBeFalsy();
		expect(isUnsyncedPair({ ...unsynced, audio: null })).toBeFalsy();
		expect(isUnsyncedPair({ ...unsynced, sections: [] })).toBeFalsy();
		expect(isUnsyncedPair({ ...unsynced, pictures: ["1.webp"] })).toBeFalsy();
	});

	it("reads or listens to an unsynced pair, whichever is chosen", () => {
		expect(activeKindOf(unsynced, "text")).toBe("text");
		expect(activeKindOf(unsynced, "audio")).toBe("audio");
		expect(kindOf(unsynced)).toBe("text");
	});

	it.each(["text", "audio"] as const)(
		"ignores the choice of %s for every other copy",
		(mode) => {
			expect(activeKindOf(pair, mode)).toBe("synced");
			expect(activeKindOf({ ...pair, audio: null }, mode)).toBe("text");
			expect(activeKindOf({ ...pair, sections: [] }, mode)).toBe("audio");
			expect(
				activeKindOf({ ...pair, audio: null, pictures: ["1.webp"] }, mode)
			).toBe("pages");
		}
	);
});

describe("opening a copy", () => {
	it.effect("asks for no timeline while the pair is not synced", () =>
		Effect.gen(function* () {
			const { asked, opened } = yield* openFrom({ "contents.json": encoded });

			assert.deepStrictEqual(asked, ["contents.json"]);
			assert.deepStrictEqual(
				opened,
				Option.some({ contents: unsynced, timeline: [] })
			);
		})
	);

	it.effect("reads a copy from before pairs could wait as synced", () =>
		Effect.gen(function* () {
			const { synced: _, ...before } = encoded;

			const { asked, opened } = yield* openFrom({
				"contents.json": before,
				"timeline.json": [],
			});

			assert.deepStrictEqual(asked, ["contents.json", "timeline.json"]);
			assert.deepStrictEqual(
				opened,
				Option.some({ contents: pair, timeline: [] })
			);
		})
	);

	it.effect("finds nothing when the press has made nothing", () =>
		Effect.gen(function* () {
			const { opened } = yield* openFrom({});

			assert.deepStrictEqual(opened, Option.none());
		})
	);

	it.effect("fetches personal imports from /private rather than /copies", () =>
		Effect.gen(function* () {
			const personal = WorkId.make("w-p0123456789ab");
			const urls: Array<string> = [];
			const textOnly = yield* Schema.encodeEffect(Contents)(textContents());

			const client = HttpClient.make((request) =>
				Effect.sync(() => {
					urls.push(new URL(request.url).pathname);

					return HttpClientResponse.fromWeb(
						request,
						request.url.endsWith("contents.json")
							? Response.json(textOnly)
							: new Response("<p>Hello</p>", { status: 200 })
					);
				})
			).pipe(
				HttpClient.mapRequest(
					HttpClientRequest.prependUrl("https://example.com")
				)
			);

			const opened = yield* Effect.gen(function* () {
				const copies = yield* CopyFiles;

				return yield* copies.open(personal);
			}).pipe(withFiles, Effect.provideService(HttpClient.HttpClient, client));

			assert.strictEqual(
				copyUrl(personal, "contents.json"),
				`/private/${personal}/contents.json`
			);
			assert.strictEqual(
				copyUrl(personal, "text/OEBPS/ch1.xhtml"),
				`/private/${personal}/text/OEBPS/ch1.xhtml`
			);
			assert.strictEqual(
				copyUrl(ALICE, "contents.json"),
				`/copies/${ALICE}/contents.json`
			);
			assert.deepStrictEqual(urls, [`/private/${personal}/contents.json`]);
			assert.isTrue(Option.isSome(opened));
		})
	);
});
