import { assert, describe, it, vi } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect } from "effect";

import { copyUrl } from "../src/Copy.ts";
import { keptText } from "../src/KeptText.ts";
import { cacheFor } from "../src/OnDevice.ts";
import { SpeechApi } from "../src/SpeechApi.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";
import { adminAda } from "./Readers.ts";

const BOOK = WorkId.make("w-0123456789ab");

const PATHS = ["ch1.xhtml", "gone.xhtml"];

const listing = (title: string) =>
	JSON.stringify({
		audio: null,
		pages: [{ path: "ch1.xhtml", title, sentences: 1 }],
	});

const parsePlain = (html: string) => ({
	querySelector: (selector: string) =>
		selector === "body"
			? { innerHTML: html, querySelectorAll: () => [] }
			: null,
});

class PlainParser {
	readonly parseFromString = parsePlain;
}

const device = Effect.acquireRelease(
	Effect.promise(async () => {
		const { restore, storage } = installMemoryCaches();
		const asked: Array<string> = [];
		const server = { isUp: true };
		const cache = await storage.open(cacheFor(BOOK));

		await cache.put(
			copyUrl(BOOK, "contents.json"),
			new Response(listing("Old"))
		);
		await cache.put(copyUrl(BOOK, "text/ch1.xhtml"), new Response("Old words"));

		vi.stubGlobal("DOMParser", PlainParser);
		vi.stubGlobal("location", { origin: "https://example.com" });
		vi.stubGlobal("fetch", async (url: string) => {
			asked.push(url);

			if (!server.isUp) {
				throw new TypeError("offline");
			}

			return await Promise.resolve(
				new Response(
					url.includes("contents.json") ? listing("New") : "New words"
				)
			);
		});

		return { asked, restore, server };
	}),
	({ restore }) =>
		Effect.sync(() => {
			vi.unstubAllGlobals();
			restore();
		})
);

describe("the text a voice is paired with", () => {
	it.effect("is read past the copy on this device", () =>
		Effect.gen(function* () {
			const { asked } = yield* device;
			const api = yield* SpeechApi;
			const { contents, sections } = yield* api.text(BOOK, PATHS);

			assert.strictEqual(contents.sections[0]?.title, "New");
			assert.deepStrictEqual(sections, { "ch1.xhtml": "New words" });
			assert.deepStrictEqual(asked, [
				`${copyUrl(BOOK, "contents.json")}?fresh`,
				`${copyUrl(BOOK, "text/ch1.xhtml")}?fresh`,
			]);
		})
	);

	it.effect("is not swapped for the kept text when the host is away", () =>
		Effect.gen(function* () {
			const { server } = yield* device;

			server.isUp = false;

			const api = yield* SpeechApi;
			const missed = yield* Effect.flip(api.text(BOOK, PATHS));

			assert.isFalse(missed.isRefused);
			assert.include(missed.reason, "reopen the book");
		})
	);

	it.effect("comes from this device for the voice kept with it", () =>
		Effect.gen(function* () {
			const { asked } = yield* device;
			const { sections } = yield* keptText(BOOK, adminAda.id, PATHS);

			assert.deepStrictEqual(sections, { "ch1.xhtml": "Old words" });
			assert.deepStrictEqual(asked, []);
		})
	);
});
