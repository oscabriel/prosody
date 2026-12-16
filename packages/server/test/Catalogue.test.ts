import { assert, describe, expect, it } from "@effect/vitest";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import { ConfigProvider, Effect, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import { coverOf } from "../src/AudibleCatalogue.ts";
import { Catalogue } from "../src/Catalogue.ts";
import {
	AUDIBLE,
	fakeCatalogues,
	HARDCOVER,
	OPEN_LIBRARY,
	OPEN_LIBRARY_AUTHORS,
	placeOf,
} from "./FakeCatalogues.ts";
import type { Answer, Asked, Replies } from "./FakeCatalogues.ts";

const HAIL_MARY = {
	key: "/works/OL21745884W",
	title: "Project Hail Mary",
	author_name: ["Andy Weir"],
	author_key: ["OL7234434A"],
	first_publish_year: 2021,
};

const RECORDED = {
	asin: "B08G9PRS1K",
	title: "Project Hail Mary",
	authors: [{ asin: "B00G0WYW92", name: "Andy Weir" }],
	language: "english",
	release_date: "2021-05-04",
	product_images: { "500": "https://m.media-amazon.com/images/I/hail.jpg" },
	series: null,
};

const GAMES = {
	asin: "B0030H7V9C",
	title: "The Player of Games",
	authors: [{ name: "Iain M. Banks" }],
	language: "english",
	release_date: "2011-06-01",
	product_images: { "500": "https://covers.example.com/games.jpg" },
	series: [{ title: "Culture", sequence: "2" }],
};

const openLibrary: Answer = () => ({ docs: [HAIL_MARY] });

const authors: Answer = () => ({
	docs: [
		{
			key: "OL7234434A",
			name: "Andy Weir",
			top_work: "The Martian",
			work_count: 13,
		},
		{ key: "OL16980877A", name: "Andy Weir", work_count: 0 },
	],
});

const audible: Answer = () => ({
	products: [
		GAMES,
		RECORDED,
		{ ...RECORDED, asin: "8418037121", language: "spanish" },
	],
});

const OPEN: Replies = { openLibrary, authors, audible };

const hits = (...documents: ReadonlyArray<object>) => ({
	data: {
		search: { results: { hits: documents.map((document) => ({ document })) } },
	},
});

const hardcover: Answer = ({ body }) =>
	body.includes('"type":"Author"')
		? hits({
				id: "90",
				name: "Andy Weir",
				books_count: 9,
				books: ["The Martian"],
				image: { url: "https://assets.hardcover.app/author/90.jpg" },
			})
		: hits({
				id: "427578",
				title: "Project Hail Mary",
				author_names: ["Ray Porter", "Andy Weir"],
				contributions: [
					{
						author: { id: 7, name: "Ray Porter" },
						contribution: "Narrator",
					},
					{ author: { id: 90, name: "Andy Weir" }, contribution: null },
				],
				release_year: 2021,
				image: { url: "https://assets.hardcover.app/book/1.jpg" },
				featured_series: { position: 1.5, series: { name: "Hail" } },
			});

const withCatalogue = <A, E>(
	test: Effect.Effect<A, E, Catalogue>,
	replies: () => Replies,
	settings: {
		readonly key?: string;
		readonly log?: Array<Asked>;
	} = {}
) =>
	test.pipe(
		Effect.provide([
			Catalogue.layer.pipe(
				Layer.provide(FetchHttpClient.layer),
				Layer.provide(
					ConfigProvider.layer(
						ConfigProvider.fromUnknown({
							HARDCOVER_API_KEY: settings.key ?? "",
						})
					)
				)
			),
			fakeCatalogues(replies, settings.log),
		])
	);

const searching = (query: string) =>
	Catalogue.use((catalogue) => catalogue.search(query));

const placesIn = (log: ReadonlyArray<Asked>) => log.map(placeOf).toSorted();

describe("searching with no key", () => {
	it.effect("joins Open Library and Audible into one list of books", () =>
		withCatalogue(
			Effect.gen(function* () {
				const result = yield* searching("  Project   Hail Mary ");

				assert.strictEqual(result.query, "Project   Hail Mary");
				assert.strictEqual(result.source, "openLibrary");
				assert.deepStrictEqual(result.books, [
					{
						key: "ol-OL21745884W",
						title: "Project Hail Mary",
						author: "Andy Weir",
						authorId: AuthorId.make("ol-OL7234434A"),
						year: 2021,
						cover: "https://m.media-amazon.com/images/I/hail.jpg",
						series: null,
						asin: "B08G9PRS1K",
						openLibrary: "OL21745884W",
						source: "openLibrary",
					},
					{
						key: "au-B0030H7V9C",
						title: "The Player of Games",
						author: "Iain M. Banks",
						authorId: null,
						year: 2011,
						cover: null,
						series: { name: "Culture", position: "2" },
						asin: "B0030H7V9C",
						openLibrary: null,
						source: "audible",
					},
				]);
				assert.deepStrictEqual(result.authors, [
					{
						id: AuthorId.make("ol-OL7234434A"),
						name: "Andy Weir",
						cover: null,
						bookCount: 13,
						topWork: "The Martian",
						source: "openLibrary",
					},
				]);
			}),
			() => OPEN
		)
	);

	it.effect("leaves out a work nobody is named for", () =>
		withCatalogue(
			Effect.gen(function* () {
				const { books } = yield* searching("project hail mary");

				assert.lengthOf(books, 1);
			}),
			() => ({
				...OPEN,
				openLibrary: () => ({
					docs: [{ key: "/works/OL1W", title: "Project Hail Mary" }, HAIL_MARY],
				}),
				audible: () => ({ products: [] }),
			})
		)
	);

	it.effect("puts the books that hold every word asked for first", () =>
		withCatalogue(
			Effect.gen(function* () {
				const { books } = yield* searching("banks games");

				assert.strictEqual(books[0]?.title, "The Player of Games");
			}),
			() => OPEN
		)
	);

	it.effect.each([
		["Audible", { ...OPEN, openLibrary: () => 503 }, "audible"],
		["Open Library", { ...OPEN, audible: () => 500 }, "openLibrary"],
	] as const)("answers from %s alone", ([, replies, source]) =>
		withCatalogue(
			Effect.gen(function* () {
				const result = yield* searching("project hail mary");

				assert.strictEqual(result.source, source);
				assert.strictEqual(result.books[0]?.title, "Project Hail Mary");
			}),
			() => replies
		)
	);

	it.effect("gives a silent catalogue six seconds", () =>
		withCatalogue(
			Effect.gen(function* () {
				const asking = yield* Effect.forkChild(searching("project hail mary"));

				yield* TestClock.adjust("6 seconds");

				const result = yield* Fiber.join(asking);

				assert.strictEqual(result.source, "audible");
			}),
			() => ({ ...OPEN, openLibrary: () => "silent" })
		)
	);

	it.effect("fails when no catalogue of books answers", () =>
		withCatalogue(
			Effect.gen(function* () {
				const failure = yield* Effect.flip(searching("project hail mary"));

				assert.strictEqual(
					failure.reason,
					"External catalogues did not answer"
				);
			}),
			() => ({ authors })
		)
	);
});

describe("searching with a Hardcover key", () => {
	it.effect("asks Hardcover alone, with the bare token", () => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				const result = yield* searching("project hail mary");

				assert.strictEqual(result.source, "hardcover");
				assert.deepStrictEqual(result.books, [
					{
						key: "hc-427578",
						title: "Project Hail Mary",
						author: "Andy Weir",
						authorId: AuthorId.make("hc-90"),
						year: 2021,
						cover: "https://assets.hardcover.app/book/1.jpg",
						series: { name: "Hail", position: "1.5" },
						asin: null,
						openLibrary: null,
						source: "hardcover",
					},
				]);
				assert.deepStrictEqual(result.authors, [
					{
						id: AuthorId.make("hc-90"),
						name: "Andy Weir",
						cover: "https://assets.hardcover.app/author/90.jpg",
						bookCount: 9,
						topWork: "The Martian",
						source: "hardcover",
					},
				]);
				assert.deepStrictEqual(placesIn(log), [HARDCOVER, HARDCOVER]);
				assert.strictEqual(
					log[0]?.headers.get("authorization"),
					"Bearer a-key"
				);
			}),
			() => ({ ...OPEN, hardcover }),
			{ key: "Bearer a-key", log }
		);
	});

	it.effect.each([
		["refuses the key", 401],
		["is too busy", 429],
		["answers with errors", { errors: [{ message: "no" }] }],
	] as const)("falls back to the others when Hardcover %s", ([, reply]) => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				const result = yield* searching("project hail mary");

				assert.strictEqual(result.source, "openLibrary");
				assert.lengthOf(result.books, 2);
				assert.includeMembers(placesIn(log), [
					AUDIBLE,
					OPEN_LIBRARY,
					OPEN_LIBRARY_AUTHORS,
				]);
			}),
			() => ({ ...OPEN, hardcover: () => reply }),
			{ key: "a-key", log }
		);
	});

	it.effect("falls back once Hardcover has been silent for four seconds", () =>
		withCatalogue(
			Effect.gen(function* () {
				const asking = yield* Effect.forkChild(searching("project hail mary"));

				yield* TestClock.adjust("4 seconds");

				const result = yield* Fiber.join(asking);

				assert.strictEqual(result.source, "openLibrary");
			}),
			() => ({ ...OPEN, hardcover: () => "silent" }),
			{ key: "a-key" }
		)
	);
});

describe("what the catalogue remembers", () => {
	it.effect("is an answer, for fifteen minutes", () => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				yield* searching("Project Hail Mary");
				yield* searching("project  hail mary");
				yield* TestClock.adjust("14 minutes");
				yield* searching("project hail mary");

				assert.lengthOf(log, 3);

				yield* TestClock.adjust("1 minute");
				yield* searching("project hail mary");

				assert.lengthOf(log, 6);
			}),
			() => OPEN,
			{ log }
		);
	});

	it.effect("is never a failure", () => {
		const empty: Replies = {};
		const stage = { replies: empty };

		return withCatalogue(
			Effect.gen(function* () {
				yield* Effect.flip(searching("project hail mary"));

				stage.replies = OPEN;

				const result = yield* searching("project hail mary");

				assert.lengthOf(result.books, 2);
			}),
			() => stage.replies
		);
	});
});

describe("a cover", () => {
	it.each([
		"https://assets.hardcover.app/book/1.jpg",
		"https://covers.openlibrary.org/b/id/1-M.jpg?default=false",
		"https://m.media-amazon.com/images/I/1.jpg",
		"https://images-na.ssl-images-amazon.com/images/I/1.jpg",
	])("is shown from %s", (url) => {
		expect(coverOf(url)).toBe(url);
	});

	it.each([
		"http://m.media-amazon.com/images/I/1.jpg",
		"https://evil.example.com/1.jpg",
		"https://m.media-amazon.com.example.com/1.jpg",
		"https://m.media-amazon.com:8443/1.jpg",
		"https://reader@m.media-amazon.com/1.jpg",
		"data:image/png;base64,AAAA",
		"not a link",
		"",
		null,
		undefined,
	])("is left out from %s", (url) => {
		expect(coverOf(url)).toBeNull();
	});
});
