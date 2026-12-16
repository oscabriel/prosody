import { assert, describe, expect, it } from "@effect/vitest";
import { Metadata } from "@prosody/domain/Library/Metadata.external";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";

import {
	completes,
	OpenLibraryMetadata,
	recordingOf,
} from "../src/OpenLibraryMetadata.ts";
import { AUDIBLE, fakeCatalogues, placeOf } from "./FakeCatalogues.ts";
import type { Answer, Asked, Replies } from "./FakeCatalogues.ts";

describe("a name Open Library gives", () => {
	it("is taken when it has every word you gave", () => {
		expect(completes("weir", "Andy Weir")).toBeTruthy();
		expect(completes("project hail mary", "Project Hail Mary")).toBeTruthy();
		expect(
			completes("Alice in Wonderland", "Alice's Adventures in Wonderland")
		).toBeTruthy();
		expect(completes("naive", "Naïve")).toBeTruthy();
		expect(completes("Garcia Marquez", "Gabriel García Márquez")).toBeTruthy();
	});

	it("is not taken when it would replace what you gave", () => {
		expect(completes("Homer", "Ὅμηρος")).toBeFalsy();
		expect(
			completes("The Odyssey", "The Martian / Artemis / Project Hail Mary")
		).toBeFalsy();
	});
});

describe("an audiobook from Audnexus", () => {
	it("has its narrators, its length in minutes, and its chapters in seconds", () => {
		expect(
			recordingOf(
				{
					asin: "B08G9PRS1K",
					narrators: [{ name: "Ray Porter" }],
					runtimeLengthMin: 970,
				},
				{
					chapters: [
						{ title: "Opening Credits", startOffsetMs: 0, lengthMs: 11_264 },
						{ title: "Chapter 1", startOffsetMs: 17_173, lengthMs: 2_203_838 },
					],
				}
			)
		).toStrictEqual({
			asin: "B08G9PRS1K",
			narrators: ["Ray Porter"],
			minutes: 970,
			chapters: [
				{ title: "Opening Credits", start: 0, end: 11.264 },
				{ title: "Chapter 1", start: 17.173, end: 2221.011 },
			],
		});
	});
});

const WEIR = { title: "project hail mary", author: "weir" };

const AUDIOBOOK = {
	asin: "B08G9PRS1K",
	narrators: [{ name: "Ray Porter" }],
	runtimeLengthMin: 970,
};

const RECORDING = {
	asin: "B08G9PRS1K",
	narrators: ["Ray Porter"],
	minutes: 970,
	chapters: [],
};

const PRODUCT = {
	asin: "B08G9PRS1K",
	title: "Project Hail Mary",
	authors: [{ asin: "B00G0WYW92", name: "Andy Weir" }],
	language: "english",
	release_date: "2021-05-04",
};

const audnexus: Answer = ({ path }) =>
	path.endsWith("/chapters") ? 404 : AUDIOBOOK;

interface Work {
	readonly key: string;
	readonly title: string;
	readonly author_name: ReadonlyArray<string>;
	readonly first_publish_year: number;
}

const work = (title: string, change: Partial<Work> = {}): Work => ({
	key: "/works/OL21745884W",
	title,
	author_name: ["Andy Weir"],
	first_publish_year: 2021,
	...change,
});

const describing = (replies: Replies, asked = WEIR, log: Array<Asked> = []) =>
	Effect.gen(function* () {
		const metadata = yield* Metadata;

		return yield* metadata.describe(asked);
	}).pipe(
		Effect.provide([
			OpenLibraryMetadata.pipe(Layer.provide(RuntimeContext.phantom)),
			RuntimeContext.phantom,
			fakeCatalogues(() => replies, log),
		])
	);

describe("looking up a wanted book", () => {
	it.effect("takes the first of five candidates that completes the title", () =>
		Effect.gen(function* () {
			const log: Array<Asked> = [];

			const found = yield* describing(
				{
					openLibrary: () => ({
						docs: [
							work("Artemis", { key: "/works/OL1W" }),
							work("The Martian", { key: "/works/OL2W" }),
							work("Project Hail Mary: A Novel"),
						],
					}),
					audible: () => ({ products: [] }),
				},
				WEIR,
				log
			);

			assert.deepStrictEqual(found, {
				title: "Project Hail Mary: A Novel",
				author: "Andy Weir",
				description: {
					year: 2021,
					openLibrary: "OL21745884W",
					recording: null,
				},
			});
			assert.strictEqual(log[0]?.params.get("limit"), "5");
		})
	);

	it.effect("prefers the very title asked for over a longer one", () =>
		Effect.gen(function* () {
			const found = yield* describing(
				{
					openLibrary: () => ({
						docs: [
							work("Dune Messiah", {
								author_name: ["Frank Herbert"],
								first_publish_year: 1969,
							}),
							work("Dune", {
								author_name: ["Frank Herbert"],
								first_publish_year: 1965,
							}),
						],
					}),
				},
				{ title: "Dune", author: "Frank Herbert" }
			);

			assert.strictEqual(found.title, "Dune");
			assert.strictEqual(found.description.year, 1965);
		})
	);

	it.effect.each([
		["refuses", 500],
		["knows nothing of it", { docs: [] }],
		["answers with another book", { docs: [work("Artemis")] }],
	] as const)(
		"falls back to Audible when Open Library %s, and asks it once",
		([, openLibrary]) =>
			Effect.gen(function* () {
				const log: Array<Asked> = [];

				const found = yield* describing(
					{
						openLibrary: () => openLibrary,
						audible: () => ({ products: [PRODUCT] }),
						audnexus,
					},
					WEIR,
					log
				);

				assert.deepStrictEqual(found, {
					title: "Project Hail Mary",
					author: "Andy Weir",
					description: { year: null, openLibrary: null, recording: RECORDING },
				});
				assert.lengthOf(
					log.filter((asked) => placeOf(asked) === AUDIBLE),
					1
				);
			})
	);

	it.effect("waits five seconds for Open Library, then asks Audible", () =>
		Effect.gen(function* () {
			const asking = yield* Effect.forkChild(
				describing({
					openLibrary: () => "silent",
					audible: () => ({ products: [PRODUCT] }),
					audnexus,
				})
			);

			yield* TestClock.adjust("5 seconds");

			const found = yield* Fiber.join(asking);

			assert.strictEqual(found.title, "Project Hail Mary");
			assert.deepStrictEqual(found.description.recording, RECORDING);
		})
	);

	it.effect("keeps the names it was given when neither catalogue answers", () =>
		Effect.gen(function* () {
			const asking = yield* Effect.forkChild(
				describing({ openLibrary: () => "silent", audible: () => "silent" })
			);

			yield* TestClock.adjust("5 seconds");
			yield* TestClock.adjust("4 seconds");

			assert.deepStrictEqual(yield* Fiber.join(asking), {
				...WEIR,
				description: { year: null, openLibrary: null, recording: null },
			});
		})
	);

	it.effect("prefers the Open Library work whose author matches", () =>
		Effect.gen(function* () {
			const found = yield* describing({
				openLibrary: () => ({
					docs: [
						{
							key: "/works/OL99W",
							title: "Project Hail Mary",
							author_name: ["Someone Else"],
							first_publish_year: 1999,
						},
						{
							key: "/works/OL42W",
							title: "Project Hail Mary",
							author_name: ["Andy Weir"],
							first_publish_year: 2021,
						},
					],
				}),
				audible: () => 503,
			});

			assert.deepStrictEqual(found, {
				title: "Project Hail Mary",
				author: "Andy Weir",
				description: { year: 2021, openLibrary: "OL42W", recording: null },
			});
		})
	);

	it.effect("does not take a book by someone else from Audible", () =>
		Effect.gen(function* () {
			const found = yield* describing({
				openLibrary: () => 503,
				audible: () => ({
					products: [{ ...PRODUCT, authors: [{ name: "Someone Else" }] }],
				}),
			});

			assert.deepStrictEqual(found, {
				...WEIR,
				description: { year: null, openLibrary: null, recording: null },
			});
		})
	);
});
