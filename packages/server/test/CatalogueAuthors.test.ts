import { assert, describe, it } from "@effect/vitest";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type { AuthorBibliography } from "@prosody/domain/Library/Catalogue";
import { ConfigProvider, Effect, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import { AuthorNotFound, Catalogue } from "../src/Catalogue.ts";
import {
	AUDIBLE,
	fakeCatalogues,
	HARDCOVER,
	OPEN_LIBRARY,
	OPEN_LIBRARY_AUTHOR,
	placeOf,
} from "./FakeCatalogues.ts";
import type { Answer, Asked, Replies } from "./FakeCatalogues.ts";

const BANKS = AuthorId.make("ol-OL32312A");

const author: Answer = ({ path }) =>
	path === "/authors/OL32312A.json"
		? {
				name: "Iain Banks",
				alternate_names: ["Iain M. Banks"],
				bio: { type: "/type/text", value: " A Scottish writer. " },
				photos: [5_543_033, -1],
			}
		: 404;

const works: Answer = () => ({
	docs: [
		{
			key: "/works/OL1W",
			title: "Consider Phlebas",
			first_publish_year: 1987,
			cover_i: 7,
			language: ["eng", "ger"],
		},
		{ key: "/works/OL2W", title: "The Player of Games", language: ["eng"] },
		{ key: "/works/OL3W", title: "Die Wespenfabrik", language: ["ger"] },
		{ key: "/works/OL4W", title: "  " },
		{ key: "/works/OL5W", title: "The Bridge", first_publish_year: 1986 },
	],
});

const recorded = (title: string, sequence: string, change = {}) => ({
	asin: `B-${title.replaceAll(" ", "")}`,
	title,
	authors: [{ asin: "B000APPYKE", name: "Iain M. Banks" }],
	language: "english",
	release_date: "2011-06-01",
	product_images: { "500": "https://m.media-amazon.com/images/I/1.jpg" },
	series: [{ title: "Culture", sequence }],
	...change,
});

const audible: Answer = () => ({
	products: [
		recorded("The Player of Games", "2"),
		recorded("Consider Phlebas", "1"),
		recorded("Matter", "8"),
		recorded("The Bridge", "1", { authors: [{ name: "Somebody Else" }] }),
	],
});

const named: Answer = () => ({
	docs: [
		{ key: "OL9A", name: "iain m. banks", work_count: 0 },
		{ key: "OL8A", name: "Iain Bankes", work_count: 400 },
		{
			key: "OL32312A",
			name: "Iain Banks",
			alternate_names: ["BANKS, IAIN M."],
			work_count: 133,
		},
	],
});

const OPEN: Replies = {
	author,
	authors: named,
	openLibrary: works,
	audible,
	contributor: () => ({
		contributor: { name: "Iain M. Banks", bio: "He wrote the Culture." },
	}),
};

const hardcover: Answer = ({ body }) =>
	body.includes("authors_by_pk")
		? {
				data: {
					authors_by_pk: { name: "Iain M. Banks", bio: "", image: null },
					books: [
						{
							id: 1,
							title: "Consider Phlebas",
							release_date: "1987-04-23",
							release_year: 1987,
							compilation: false,
							image: { url: "https://assets.hardcover.app/book/1.jpg" },
							contributions: [{ contribution: null }],
							book_series: [{ position: 1, series: { name: "Culture" } }],
						},
						{
							id: 2,
							title: "Three Novels",
							compilation: true,
							contributions: [{ contribution: "Author" }],
						},
						{
							id: 3,
							title: "Somebody Else's Book",
							contributions: [{ contribution: "Foreword" }],
						},
					],
				},
			}
		: {
				data: {
					search: {
						results: {
							hits: [
								{ document: { id: "7", name: "Iain Banksy" } },
								{ document: { id: "90", name: "Iain M. Banks" } },
							],
						},
					},
				},
			};

const withCatalogue = <A, E>(
	test: Effect.Effect<A, E, Catalogue>,
	replies: Replies,
	settings: { readonly key?: string; readonly log?: Array<Asked> } = {}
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
			fakeCatalogues(() => replies, settings.log),
		])
	);

const pageOf = (id: AuthorId) =>
	Catalogue.use((catalogue) => catalogue.author(id));

const resolving = (name: string) =>
	Catalogue.use((catalogue) => catalogue.resolveAuthor(name));

const titlesIn = ({ series, standalone, extras }: AuthorBibliography) =>
	[...series.flatMap((group) => group.works), ...standalone, ...extras].map(
		({ title }) => title
	);

describe("an author's page from Open Library", () => {
	it.effect("lists its works alone, told more by Audible", () => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				const page = yield* pageOf(BANKS);

				assert.strictEqual(page.name, "Iain Banks");
				assert.strictEqual(page.bio, "A Scottish writer.");
				assert.strictEqual(
					page.image,
					"https://covers.openlibrary.org/a/id/5543033-M.jpg?default=false"
				);
				assert.strictEqual(page.source, "openLibrary");
				assert.deepStrictEqual(page.series, [
					{
						name: "Culture",
						works: [
							{
								key: "ol-OL1W",
								title: "Consider Phlebas",
								year: 1987,
								releaseDate: "2011-06-01",
								cover:
									"https://covers.openlibrary.org/b/id/7-M.jpg?default=false",
								series: { name: "Culture", position: "1" },
								kind: "book",
								asin: null,
								openLibrary: "OL1W",
							},
							{
								key: "ol-OL2W",
								title: "The Player of Games",
								year: null,
								releaseDate: "2011-06-01",
								cover: "https://m.media-amazon.com/images/I/1.jpg",
								series: { name: "Culture", position: "2" },
								kind: "book",
								asin: null,
								openLibrary: "OL2W",
							},
						],
					},
				]);
				assert.deepStrictEqual(
					page.standalone.map(({ title }) => title),
					["The Bridge"]
				);

				const asked = log.find((each) => placeOf(each) === OPEN_LIBRARY);

				assert.strictEqual(asked?.params.get("author_key"), "OL32312A");
				assert.strictEqual(asked?.params.get("sort"), "editions");
				assert.isTrue(log.every(({ path }) => !path.endsWith("/works.json")));
			}),
			OPEN,
			{ log }
		);
	});

	it.effect("keeps foreign works when there are no others", () =>
		withCatalogue(
			Effect.gen(function* () {
				assert.deepStrictEqual(titlesIn(yield* pageOf(BANKS)), ["Solaris"]);
			}),
			{
				...OPEN,
				openLibrary: () => ({
					docs: [{ key: "/works/OL1W", title: "Solaris", language: ["pol"] }],
				}),
			}
		)
	);

	it.effect("is read without Audible when it fails", () =>
		withCatalogue(
			Effect.gen(function* () {
				const page = yield* pageOf(BANKS);

				assert.deepStrictEqual(page.series, []);
				assert.lengthOf(page.standalone, 3);
			}),
			{ ...OPEN, audible: () => 503 }
		)
	);

	it.effect(
		"waits no more than a moment for a silent Audible, and remembers it briefly",
		() => {
			const log: Array<Asked> = [];

			return withCatalogue(
				Effect.gen(function* () {
					const asking = yield* Effect.forkChild(pageOf(BANKS));

					yield* TestClock.adjust("1500 millis");

					const page = yield* Fiber.join(asking);

					assert.lengthOf(page.standalone, 3);
					assert.include(page.aliases, "Iain M. Banks");

					const count = log.length;

					yield* TestClock.adjust("5 minutes");

					const again = yield* Effect.forkChild(pageOf(BANKS));

					yield* TestClock.adjust("1500 millis");
					yield* Fiber.join(again);

					assert.isAbove(log.length, count);
				}),
				{ ...OPEN, audible: () => "silent" },
				{ log }
			);
		}
	);

	it.effect("follows an author who was merged into another", () =>
		withCatalogue(
			Effect.gen(function* () {
				const page = yield* pageOf(AuthorId.make("ol-OL1A"));

				assert.strictEqual(page.id, BANKS);
				assert.strictEqual(page.name, "Iain Banks");
			}),
			{
				...OPEN,
				author: (asked) =>
					asked.path === "/authors/OL1A.json"
						? { location: "/authors/OL32312A" }
						: author(asked),
			}
		)
	);

	it.effect("is not found for an id nobody has", () =>
		withCatalogue(
			Effect.gen(function* () {
				assert.instanceOf(
					yield* Effect.flip(pageOf(AuthorId.make("ol-OL404A"))),
					AuthorNotFound
				);
			}),
			OPEN
		)
	);

	it.effect("fails when Open Library does, and is asked for again", () => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				const failure = yield* Effect.flip(pageOf(BANKS));
				const count = log.length;

				yield* Effect.flip(pageOf(BANKS));

				assert.strictEqual(failure._tag, "CatalogueFailed");
				assert.isAbove(log.length, count);
			}),
			{ ...OPEN, openLibrary: () => 503 },
			{ log }
		);
	});

	it.effect("is remembered for six hours", () => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				yield* pageOf(BANKS);

				const count = log.length;

				yield* TestClock.adjust("5 hours");
				yield* pageOf(BANKS);

				assert.lengthOf(log, count);

				yield* TestClock.adjust("1 hour");
				yield* pageOf(BANKS);

				assert.lengthOf(log, count * 2);
			}),
			OPEN,
			{ log }
		);
	});
});

describe("an author's page from Audible", () => {
	it.effect("lists the books they wrote", () =>
		withCatalogue(
			Effect.gen(function* () {
				const page = yield* pageOf(AuthorId.make("au-B000APPYKE"));

				assert.strictEqual(page.bio, "He wrote the Culture.");
				assert.deepStrictEqual(titlesIn(page), [
					"Consider Phlebas",
					"The Player of Games",
					"Matter",
				]);
			}),
			OPEN
		)
	);

	it.effect("leaves out books by a namesake with another Audible id", () =>
		withCatalogue(
			Effect.gen(function* () {
				const page = yield* pageOf(AuthorId.make("au-B000APPYKE"));

				assert.deepStrictEqual(titlesIn(page), ["Consider Phlebas"]);
			}),
			{
				...OPEN,
				audible: () => ({
					products: [
						{
							asin: "B1",
							title: "Consider Phlebas",
							authors: [{ asin: "B000APPYKE", name: "Iain M. Banks" }],
						},
						{
							asin: "B2",
							title: "Wrong Banks",
							authors: [{ asin: "B000OTHER", name: "Iain M. Banks" }],
						},
					],
				}),
			}
		)
	);

	it.effect("is not found for an id Audible returns 404 for", () =>
		withCatalogue(
			Effect.gen(function* () {
				assert.instanceOf(
					yield* Effect.flip(pageOf(AuthorId.make("au-B404"))),
					AuthorNotFound
				);
			}),
			{ ...OPEN, contributor: () => 404 }
		)
	);

	it.effect("is not found for an id with no name", () =>
		withCatalogue(
			Effect.gen(function* () {
				assert.instanceOf(
					yield* Effect.flip(pageOf(AuthorId.make("au-B000"))),
					AuthorNotFound
				);
			}),
			{ ...OPEN, contributor: () => ({ contributor: {} }) }
		)
	);
});

describe("looking an author up by name", () => {
	it.effect("takes the known name with the most works", () => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				const page = yield* resolving("Iain M. Banks");
				const count = log.length;

				assert.strictEqual(page.id, BANKS);

				yield* resolving(" iain m.  banks ");
				yield* pageOf(BANKS);

				assert.lengthOf(log, count);
			}),
			OPEN,
			{ log }
		);
	});

	it.effect.each([
		["does not know them", { ...OPEN, authors: () => ({ docs: [] }) }],
		["is down", { audible }],
	] as const)("turns to Audible when Open Library %s", ([, replies]) =>
		withCatalogue(
			Effect.gen(function* () {
				const page = yield* resolving("Iain M. Banks");

				assert.strictEqual(page.id, AuthorId.make("au-B000APPYKE"));
				assert.strictEqual(page.source, "audible");
			}),
			replies
		)
	);

	it.effect("finds nobody when no catalogue knows the name", () =>
		withCatalogue(
			Effect.gen(function* () {
				assert.instanceOf(
					yield* Effect.flip(resolving("Nobody At All")),
					AuthorNotFound
				);
			}),
			OPEN
		)
	);

	it.effect("fails when Open Library misses and Audible is down", () =>
		withCatalogue(
			Effect.gen(function* () {
				const failure = yield* Effect.flip(resolving("Nobody At All"));

				assert.strictEqual(failure._tag, "CatalogueFailed");
			}),
			{ ...OPEN, authors: () => ({ docs: [] }), audible: () => 503 }
		)
	);

	it.effect("fails when no catalogue answers", () =>
		withCatalogue(
			Effect.gen(function* () {
				const failure = yield* Effect.flip(resolving("Iain M. Banks"));

				assert.strictEqual(failure._tag, "CatalogueFailed");
			}),
			{}
		)
	);
});

describe("an author's page from Hardcover", () => {
	it.effect("is read by name in one go, leaving out what others wrote", () => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				const page = yield* resolving("Iain M. Banks");

				assert.strictEqual(page.id, AuthorId.make("hc-90"));
				assert.isNull(page.bio);
				assert.deepStrictEqual(titlesIn(page), [
					"Consider Phlebas",
					"Three Novels",
				]);
				assert.lengthOf(page.extras, 1);
				assert.strictEqual(page.series[0]?.works[0]?.releaseDate, "1987-04-23");
				assert.deepStrictEqual(log.map(placeOf), [HARDCOVER, HARDCOVER]);
			}),
			{ ...OPEN, hardcover },
			{ key: "a-key", log }
		);
	});

	it.effect("gives way to Open Library by name when it is silent", () =>
		withCatalogue(
			Effect.gen(function* () {
				const asking = yield* Effect.forkChild(resolving("Iain M. Banks"));

				yield* TestClock.adjust("4 seconds");

				assert.strictEqual((yield* Fiber.join(asking)).id, BANKS);
			}),
			{ ...OPEN, hardcover: () => "silent" },
			{ key: "a-key" }
		)
	);

	it.effect("answers inside the browser's wait at the very worst", () =>
		withCatalogue(
			Effect.gen(function* () {
				const asking = yield* Effect.forkChild(
					Effect.flip(resolving("Iain M. Banks"))
				);

				yield* TestClock.adjust("10 seconds");

				assert.strictEqual((yield* Fiber.join(asking))._tag, "CatalogueFailed");
			}),
			{
				hardcover: () => "silent",
				authors: () => "silent",
				audible: () => "silent",
			},
			{ key: "a-key" }
		)
	);

	it.effect.each([
		["Hardcover refuses", "a-key", 401],
		["there is no key", "", 200],
	] as const)("fails by id when %s", ([, key, status]) => {
		const log: Array<Asked> = [];

		return withCatalogue(
			Effect.gen(function* () {
				const failure = yield* Effect.flip(pageOf(AuthorId.make("hc-90")));

				assert.strictEqual(failure._tag, "CatalogueFailed");
				assert.isTrue(
					log.every(
						(asked) =>
							placeOf(asked) !== AUDIBLE &&
							!placeOf(asked).startsWith(OPEN_LIBRARY_AUTHOR)
					)
				);
			}),
			{ ...OPEN, hardcover: () => status },
			{ key, log }
		);
	});

	it.effect("is not found when Hardcover has no such author", () =>
		withCatalogue(
			Effect.gen(function* () {
				assert.instanceOf(
					yield* Effect.flip(pageOf(AuthorId.make("hc-90"))),
					AuthorNotFound
				);
			}),
			{
				hardcover: () => ({ data: { authors_by_pk: null, books: [] } }),
			},
			{ key: "a-key" }
		)
	);

	it.effect("fails when Hardcover answers with GraphQL errors", () =>
		withCatalogue(
			Effect.gen(function* () {
				const failure = yield* Effect.flip(pageOf(AuthorId.make("hc-90")));

				assert.strictEqual(failure._tag, "CatalogueFailed");
			}),
			{
				hardcover: () => ({
					errors: [{ message: "denied" }],
					data: { authors_by_pk: null, books: [] },
				}),
			},
			{ key: "a-key" }
		)
	);
});
