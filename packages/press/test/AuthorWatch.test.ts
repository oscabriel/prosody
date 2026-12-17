import { assert, describe, it } from "@effect/vitest";
import type { RecordAuthorReleases } from "@prosody/domain/Acquisition/RecordAuthorReleases.command";
import type { WatchedAuthorTarget } from "@prosody/domain/Acquisition/WatchedAuthors.view";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	AuthorBibliography,
	AuthorWork,
} from "@prosody/domain/Library/Catalogue";
import { PressApi } from "@prosody/domain/PressApi.api";
import { CatalogueFailed } from "@prosody/server/Catalogue";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { watchAuthors } from "../src/AuthorWatch.ts";

const BANKS = AuthorId.make("ol-OL32312A");

const CLARKE = AuthorId.make("ol-OL1A");

const WATCHED_AT = Date.UTC(2026, 5, 1);

const workOf = (key: string, change: Partial<AuthorWork> = {}): AuthorWork => ({
	key,
	title: `Title ${key}`,
	year: null,
	releaseDate: null,
	cover: null,
	series: null,
	kind: "book",
	asin: null,
	openLibrary: null,
	...change,
});

const pageOf = (
	id: AuthorId,
	change: Partial<AuthorBibliography>
): AuthorBibliography => ({
	id,
	name: id,
	aliases: [],
	bio: null,
	image: null,
	source: "openLibrary",
	series: [],
	standalone: [],
	extras: [],
	...change,
});

const targetOf = (
	change: Partial<WatchedAuthorTarget> = {}
): WatchedAuthorTarget => ({
	name: "An author",
	watchedAt: WATCHED_AT,
	knownKeys: [],
	knownTitles: [],
	upcoming: [],
	...change,
});

type Recorded = Pick<RecordAuthorReleases, "additions" | "author" | "promoted">;

const RECORDED = {
	reply: undefined,
	stream: "AuthorWatch",
	version: 1,
	commits: [],
};

const standIns = (
	authors: Readonly<Record<string, WatchedAuthorTarget>> | null,
	pages: ReadonlyArray<AuthorBibliography>
) => {
	const asked: Array<string> = [];
	const recorded: Array<Recorded> = [];

	return {
		asked,
		recorded,
		press: {
			WatchedAuthors: {
				get: () => Effect.succeed(authors === null ? null : { authors }),
			},
			RecordAuthorReleases: (report: Recorded) =>
				Effect.sync(() => {
					recorded.push(report);

					return RECORDED;
				}),
		},
		catalogue: {
			author: (id: AuthorId) =>
				Effect.suspend(() => {
					asked.push(id);

					const page = pages.find((each) => each.id === id);

					return page === undefined
						? Effect.fail(new CatalogueFailed({ reason: "No answer" }))
						: Effect.succeed(page);
				}),
		},
	};
};

const at = (iso: string) => TestClock.setTime(Date.parse(iso));

describe("checking watched authors for new releases", () => {
	it.effect("asks no catalogue when nobody is watched", () =>
		Effect.gen(function* () {
			const unopened = standIns(null, []);
			const empty = standIns({}, []);

			yield* watchAuthors(unopened.press, unopened.catalogue);
			yield* watchAuthors(empty.press, empty.catalogue);

			assert.deepStrictEqual([...unopened.asked, ...empty.asked], []);
		})
	);

	it.effect("tells upcoming books from those out now, without extras", () =>
		Effect.gen(function* () {
			yield* at("2026-06-15T12:00:00Z");

			const { press, catalogue, recorded } = standIns({ [BANKS]: targetOf() }, [
				pageOf(BANKS, {
					series: [
						{
							name: "Culture",
							works: [
								workOf("today", { releaseDate: "2026-06-15", year: 2026 }),
								workOf("tomorrow", { releaseDate: "2026-06-16", year: 2026 }),
							],
						},
					],
					standalone: [
						workOf("this-year", { year: 2026 }),
						workOf("next-year", { year: 2027 }),
						workOf("undated"),
					],
					extras: [workOf("box-set", { kind: "compilation", year: 2026 })],
				}),
			]);

			yield* watchAuthors(press, catalogue);

			assert.deepStrictEqual(
				recorded.map(({ author, additions, promoted }) => [
					author,
					additions.map(({ key, timing }) => [key, timing]),
					promoted,
				]),
				[
					[
						BANKS,
						[
							["today", "outNow"],
							["tomorrow", "upcoming"],
							["this-year", "outNow"],
							["next-year", "upcoming"],
							["undated", "outNow"],
						],
						[],
					],
				]
			);
		})
	);

	it.effect("leaves out known books and older ones listed late", () =>
		Effect.gen(function* () {
			yield* at("2026-06-15T12:00:00Z");

			const { press, catalogue, recorded } = standIns(
				{
					[BANKS]: targetOf({
						knownKeys: ["known"],
						knownTitles: ["the player of games"],
						upcoming: [
							{
								key: "known",
								title: "title known",
								releaseDate: null,
								year: 2027,
							},
						],
					}),
				},
				[
					pageOf(BANKS, {
						standalone: [
							workOf("known", { year: 2027 }),
							workOf("renamed", { title: "The Player of Games!", year: 2026 }),
							workOf("old", { year: 1987 }),
							workOf("narrated-late", {
								year: 1990,
								releaseDate: "2026-06-01",
							}),
						],
					}),
				]
			);

			yield* watchAuthors(press, catalogue);

			assert.deepStrictEqual(recorded, []);
		})
	);

	it.effect("moves an upcoming book to out now once its day comes", () =>
		Effect.gen(function* () {
			const { press, catalogue, recorded } = standIns(
				{
					[BANKS]: targetOf({
						knownKeys: ["sonata"],
						knownTitles: ["title sonata"],
						upcoming: [
							{
								key: "sonata",
								title: "title sonata",
								releaseDate: "2026-06-16",
								year: 2026,
							},
						],
					}),
				},
				[
					pageOf(BANKS, {
						standalone: [workOf("sonata", { releaseDate: "2026-06-16" })],
					}),
				]
			);

			yield* at("2026-06-15T23:00:00Z");
			yield* watchAuthors(press, catalogue);

			assert.deepStrictEqual(recorded, []);

			yield* TestClock.adjust("1 hour");
			yield* watchAuthors(press, catalogue);

			assert.deepStrictEqual(recorded, [
				{ author: BANKS, additions: [], promoted: ["sonata"] },
			]);
		})
	);

	it.effect(
		"keeps an upcoming book upcoming when a later poll drops its date",
		() =>
			Effect.gen(function* () {
				const target = targetOf({
					knownKeys: ["dated", "undated"],
					knownTitles: ["dated book", "undated book"],
					upcoming: [
						{
							key: "dated",
							title: "dated book",
							releaseDate: "2026-06-30",
							year: 2026,
						},
						{
							key: "undated",
							title: "undated book",
							releaseDate: "2026-06-30",
							year: 2026,
						},
					],
				});

				const { press, catalogue, recorded } = standIns({ [BANKS]: target }, [
					pageOf(BANKS, {
						standalone: [
							workOf("dated", {
								title: "Dated Book",
								releaseDate: null,
								year: 2026,
							}),
							workOf("undated", {
								title: "Undated Book",
								releaseDate: null,
								year: null,
							}),
						],
					}),
				]);

				yield* at("2026-06-16T12:00:00Z");
				yield* watchAuthors(press, catalogue);

				assert.deepStrictEqual(recorded, []);

				yield* at("2026-06-30T00:00:00Z");
				yield* watchAuthors(press, catalogue);

				assert.deepStrictEqual(recorded, [
					{ author: BANKS, additions: [], promoted: ["dated", "undated"] },
				]);
			})
	);

	it.effect(
		"promotes an upcoming book even when its catalogue key changes",
		() =>
			Effect.gen(function* () {
				const { press, catalogue, recorded } = standIns(
					{
						[BANKS]: targetOf({
							knownKeys: ["hc-123"],
							knownTitles: ["the hydrogen sonata"],
							upcoming: [
								{
									key: "hc-123",
									title: "the hydrogen sonata",
									releaseDate: "2026-06-16",
									year: 2026,
								},
							],
						}),
					},
					[
						pageOf(BANKS, {
							standalone: [
								workOf("hc-124", {
									title: "The Hydrogen Sonata",
									releaseDate: "2026-06-16",
									year: 2026,
								}),
							],
						}),
					]
				);

				yield* at("2026-06-16T12:00:00Z");
				yield* watchAuthors(press, catalogue);

				assert.deepStrictEqual(recorded, [
					{ author: BANKS, additions: [], promoted: ["hc-123"] },
				]);
			})
	);

	it.effect("waits between authors, and goes on past one that fails", () =>
		Effect.gen(function* () {
			yield* at("2026-06-15T12:00:00Z");

			const { press, catalogue, asked, recorded } = standIns(
				{ [BANKS]: targetOf(), [CLARKE]: targetOf() },
				[pageOf(CLARKE, { standalone: [workOf("new", { year: 2026 })] })]
			);

			const watching = yield* Effect.forkChild(watchAuthors(press, catalogue));

			yield* TestClock.adjust("1 second");

			assert.deepStrictEqual(asked, [BANKS]);

			yield* TestClock.adjust("1 second");
			yield* Fiber.join(watching);

			assert.deepStrictEqual(asked, [BANKS, CLARKE]);
			assert.deepStrictEqual(
				recorded.map(({ author }) => author),
				[CLARKE]
			);
		})
	);

	it("cannot want or grab a book", () => {
		const commands = new Set<string>(PressApi.commands.map(({ tag }) => tag));

		assert.isFalse(commands.has("WantBook"));
		assert.isFalse(commands.has("GrabRelease"));
	});
});
