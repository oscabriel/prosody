import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { createServer } from "node:http";

import { describe, expect, it } from "@effect/vitest";
import { Indexer } from "@prosody/domain/Acquisition/Indexer.external";
import { RuntimeContext } from "alchemy/RuntimeContext";
import {
	Cause,
	ConfigProvider,
	Effect,
	Exit,
	Layer,
	ManagedRuntime,
	Option,
	Schema,
} from "effect";

import type { Found } from "../src/ProwlarrIndexer.ts";
import {
	kindOf,
	languageRankOf,
	NO_INDEXERS,
	noIndexersFor,
	NOT_SET_UP,
	ProwlarrIndexer,
	releasesOf,
	UNCHECKED,
} from "../src/ProwlarrIndexer.ts";

const found = (
	title: string,
	categories: ReadonlyArray<number>,
	seeders: number | null
): Found => ({
	guid: `https://tracker.example/t/${title}`,
	indexerId: 4,
	indexer: "Bookish",
	title,
	size: 1000,
	seeders,
	publishDate: "2021-05-04T00:00:00Z",
	infoUrl: `https://tracker.example/t/${title}`,
	downloadUrl: `http://prowlarr:9696/4/download?apikey=secret&link=${title}&file=${title}`,
	categories: categories.map((id) => ({ id })),
});

describe("Prowlarr's results", () => {
	it("are releases of an edition, known by their categories, the most seeded first", () => {
		const releases = releasesOf([
			found("ebook", [7020, 100_014], 3),
			found("audiobook", [3030, 100_013], 41),
			found("film", [2000], 99),
		]);

		expect(
			releases.map(({ title, kind, seeders }) => [title, kind, seeders])
		).toStrictEqual([
			["audiobook", "audio", 41],
			["ebook", "text", 3],
		]);
	});

	it("are named as Prowlarr grabs them, by indexer and guid", () => {
		const [release] = releasesOf([found("ebook", [7020], 3)]);

		expect(release?.id).toBe("4_https://tracker.example/t/ebook");
	});

	it("are fetched by a link that holds no API key, or not offered", () => {
		const [release] = releasesOf([
			found("ebook", [7020], 3),
			{ ...found("unfetchable", [7020], 9), downloadUrl: null },
			{ ...found("broken", [7020], 10), downloadUrl: "bad link" },
		]);

		expect(release?.link).toBe("/4/download?link=ebook&file=ebook");
	});

	it("count no seeders as none, and offer ten of each kind at most", () => {
		const audiobooks = Array.from({ length: 25 }, (_, n) =>
			found(`audiobook ${n}`, [3030], 100 + n)
		);

		const ebooks = Array.from({ length: 12 }, (_, n) =>
			found(`ebook ${n}`, [7020], n === 0 ? null : n)
		);

		const releases = releasesOf([...audiobooks, ...ebooks]);

		expect(releases.filter(({ kind }) => kind === "audio")).toHaveLength(10);
		expect(releases.filter(({ kind }) => kind === "text")).toHaveLength(10);
		expect(releases.at(0)?.seeders).toBe(124);
		expect(releases.at(-1)?.seeders).toBe(2);
	});
});

describe("the kind of a release", () => {
	it.each([
		["Emma by Jane Austen.m4b", 7020, "audio"],
		["Emma [Audiobook]", 7020, "audio"],
		["Emma - Jane Austen - 64 kbps", 7000, "audio"],
		["Emma [ENG/MP3]", 7020, "audio"],
		["Emma [ENG / OPUS]", 7020, "audio"],
		["Emma by Jane Austen.epub", 3030, "text"],
		["Emma [ENG / AZW3]", 3030, "text"],
		["Emma [Ebook]", 3030, "text"],
	] as const)("is what %s says, though filed under %i", (title, id, kind) => {
		expect(kindOf(found(title, [id], 1))).toBe(kind);
	});

	it.each([
		["Emma [EPUB + M4B]", 3030, "audio"],
		["Emma [EPUB + M4B]", 7020, "text"],
		["Emma (Unabridged) [EPUB]", 7020, "text"],
		["Emma (Unabridged)", 7020, "text"],
		["Emma", 3030, "audio"],
		["Magnum Opus by A Writer", 7020, "text"],
		["Audiobookshelf Cookbook", 7020, "text"],
	] as const)("stays as filed for %s under %i", (title, id, kind) => {
		expect(kindOf(found(title, [id], 1))).toBe(kind);
	});

	it("is nothing for a release filed as neither, whatever its title says", () => {
		expect(kindOf(found("Emma [EPUB]", [2000], 1))).toBeUndefined();
	});

	it("keeps a mislabelled audiobook out of the ebook offers", () => {
		const results = [
			found("Emma.m4b", [7020], 50),
			found("Emma [EPUB]", [7020], 2),
		];

		expect(releasesOf(results, "text").map(({ title }) => title)).toStrictEqual(
			["Emma [EPUB]"]
		);
		expect(
			releasesOf(results, "audio").map(({ title }) => title)
		).toStrictEqual(["Emma.m4b"]);
	});
});

describe("the language of a release", () => {
	it.each([
		"Emma [Spanish]",
		"Emma (French Edition)",
		"Emma [FR]",
		"Emma [SPA / EPUB]",
		"Emma [German, MP3]",
		"Emma {PT-BR}",
		"Emma Español",
		"Emma Čeština",
		"Эмма - Джейн Остин [EPUB]",
		"エマ",
	])("counts against %s", (title) => {
		expect(languageRankOf(title, "Emma Jane Austen")).toBe(1);
	});

	it.each([
		"Emma",
		"Emma [ENG / EPUB]",
		"Emma [English]",
		"Emma [ENG / SPA / EPUB]",
		"Emma [ENG / Español]",
		"Emma [EN / Deutsch]",
		"Emma (UK Edition) [M4B]",
		"Emma [UK]",
		"It",
		"It (Stephen King)",
		"Stephen King (It, 1986)",
		"The French Lieutenant's Woman [EPUB]",
		"The Dutch House",
		"The Italian Girl (Unabridged)",
		"Spanish for Beginners",
	])("says nothing against %s", (title) => {
		expect(languageRankOf(title, "a book")).toBe(0);
	});

	it.each([
		"Преступление и наказание",
		"Don Quijote español",
		"L'Étranger [French]",
	])("is left alone when %s was asked for", (query) => {
		expect(languageRankOf("Emma [FR]", query)).toBe(0);
		expect(languageRankOf("Эмма", query)).toBe(0);
	});

	it("puts foreign releases after the rest, and ties broken by seeders", () => {
		const releases = releasesOf(
			[
				found("Emma [Spanish]", [7020], 900),
				found("Emma [ENG / EPUB]", [7020], 5),
				found("Emma", [7020], 12),
				found("Эмма", [7020], 400),
			],
			"both",
			"Emma Jane Austen"
		);

		expect(releases.map(({ title }) => title)).toStrictEqual([
			"Emma",
			"Emma [ENG / EPUB]",
			"Emma [Spanish]",
			"Эмма",
		]);
	});

	it("never crowds out ten in English, yet still offers a book found in no other", () => {
		const foreign = Array.from({ length: 12 }, (_, n) =>
			found(`Emma ${n} [French]`, [7020], 500 + n)
		);

		const english = Array.from({ length: 10 }, (_, n) =>
			found(`Emma ${n}`, [7020], n)
		);

		expect(
			releasesOf([...foreign, ...english], "text", "Emma").filter(({ title }) =>
				title.endsWith("[French]")
			)
		).toHaveLength(0);
		expect(releasesOf(foreign, "text", "Emma")).toHaveLength(10);
	});

	it("leaves the most seeded first when a foreign book was asked for", () => {
		const releases = releasesOf(
			[
				found("L'Étranger", [7020], 3),
				found("L'Étranger [French]", [7020], 30),
			],
			"text",
			"L'Étranger français"
		);

		expect(releases[0]?.title).toBe("L'Étranger [French]");
	});
});

const Unset = ConfigProvider.layer(ConfigProvider.fromEnvRecord({}));

const refusal = Effect.gen(function* () {
	const indexer = yield* Indexer;

	return yield* Effect.flip(
		indexer.search({ title: "Emma", author: "Jane Austen" })
	);
});

describe("A host with no settings for fetching", () => {
	it("refuses a search, and says why", async () => {
		const refused = await Effect.runPromise(
			refusal.pipe(
				Effect.provide([ProwlarrIndexer, RuntimeContext.phantom, Unset])
			)
		);

		expect(refused.reason).toBe(NOT_SET_UP);
	});
});

interface Indexed {
	readonly id: number;
	readonly name: string;
	readonly protocol?: string;
	readonly enable?: boolean;
	readonly categories?: ReadonlyArray<number>;
}

interface Stage {
	readonly indexers: ReadonlyArray<Indexed>;
	readonly paused?: ReadonlyArray<{
		readonly indexerId: number;
		readonly mostRecentFailure: string;
	}>;
	readonly status?: number;
	readonly diagnostics?: number;
	readonly search: (query: string) => {
		readonly results?: ReadonlyArray<Found>;
		readonly failing?: ReadonlyArray<number>;
		readonly refusing?: ReadonlyArray<number>;
		readonly answering?: ReadonlyArray<number>;
		readonly elsewhere?: ReadonlyArray<{
			readonly indexerId: number;
			readonly query: string;
			readonly successful: boolean;
			readonly categories?: string;
		}>;
	};
}

const KEY = "stand-in-key";

const SECRET = "tracker-session-secret";

const EARLIER = "2026-01-01T00:00:00Z";

const secondOf = (date: Date) => date.toISOString().replace(/\.\d+Z$/u, "Z");

const json = (response: ServerResponse, status: number, body: string) => {
	response.writeHead(status, { "content-type": "application/json" });
	response.end(body);
};

interface Desk {
	readonly stage: Stage;
	readonly searches: Array<URLSearchParams>;
	readonly history: Array<object>;
	paused: ReadonlyArray<{
		readonly indexerId: number;
		readonly mostRecentFailure: string;
	}>;
}

const listed = (stage: Stage) =>
	stage.indexers.map((indexer) => ({
		id: indexer.id,
		name: indexer.name,
		enable: indexer.enable ?? true,
		protocol: indexer.protocol ?? "torrent",
		capabilities: {
			categories: [
				{
					id: 3000,
					subCategories: (indexer.categories ?? [3030, 7020]).map((id) => ({
						id,
					})),
				},
			],
		},
		fields: [{ name: "session", value: SECRET }],
	}));

const pause = (desk: Desk, indexerId: number, now: string) => {
	desk.paused = [
		...desk.paused.filter((each) => each.indexerId !== indexerId),
		{ indexerId, mostRecentFailure: now },
	];
};

const searched = (desk: Desk, asked: URLSearchParams): string => {
	const query = asked.get("query") ?? "";
	const categories = asked.getAll("categories").join(",");
	const answer = desk.stage.search(query);
	const now = secondOf(new Date());
	const blocked = new Set(desk.paused.map(({ indexerId }) => indexerId));

	const record = (
		indexerId: number,
		asking: string,
		successful: boolean,
		searchedCategories = categories
	) => {
		desk.history.push({
			indexerId,
			date: now,
			successful,
			eventType: "indexerQuery",
			data: {
				query: asking,
				categories: searchedCategories,
				source: "Prowlarr",
				url: `https://t/?k=${SECRET}`,
			},
		});
	};

	for (const indexerId of answer.refusing ?? []) {
		pause(desk, indexerId, now);
	}

	for (const indexerId of answer.failing ?? []) {
		pause(desk, indexerId, now);
		record(indexerId, query, false);
	}

	for (const indexerId of answer.answering ?? []) {
		if (!blocked.has(indexerId)) {
			record(indexerId, query, true);
		}
	}

	for (const other of answer.elsewhere ?? []) {
		record(
			other.indexerId,
			other.query,
			other.successful,
			other.categories ?? categories
		);

		if (!other.successful) {
			pause(desk, other.indexerId, now);
		}
	}

	return JSON.stringify(answer.results ?? []);
};

const answered = (desk: Desk, asked: URL): [number, string] => {
	if (asked.pathname === "/api/v1/search") {
		desk.searches.push(asked.searchParams);

		return desk.stage.status === undefined
			? [200, searched(desk, asked.searchParams)]
			: [desk.stage.status, JSON.stringify({ message: "Search failed" })];
	}

	if (desk.stage.diagnostics !== undefined) {
		return [desk.stage.diagnostics, "{}"];
	}

	if (asked.pathname === "/api/v1/indexerstatus") {
		return [200, JSON.stringify(desk.paused)];
	}

	if (asked.pathname === "/api/v1/indexer") {
		return [200, JSON.stringify(listed(desk.stage))];
	}

	return asked.pathname === "/api/v1/history"
		? [200, JSON.stringify({ records: desk.history.toReversed() })]
		: [404, "{}"];
};

const standIn = async (stage: Stage) => {
	const desk: Desk = {
		stage,
		searches: [],
		history: [],
		paused: stage.paused ?? [],
	};

	const server = createServer((request, response) => {
		const [status, body] =
			request.headers["x-api-key"] === KEY
				? answered(desk, new URL(request.url ?? "/", "http://stand-in"))
				: [401, "{}"];

		json(response, status, body);
	});

	server.listen(0, "127.0.0.1");

	await once(server, "listening");

	const { port } = Schema.decodeUnknownSync(
		Schema.Struct({ port: Schema.Int })
	)(server.address());

	return {
		url: `http://127.0.0.1:${port}`,
		searches: desk.searches,
		close: async () => {
			server.close();
			await once(server, "close");
		},
	};
};

const EMMA = { title: "Emma", author: "Jane Austen" };

const searching = async (
	stage: Stage,
	asked: {
		readonly title: string;
		readonly author: string;
		readonly format?: "both" | "text" | "audio";
	}
) => {
	const stood = await standIn(stage);

	const settings = ConfigProvider.layer(
		ConfigProvider.fromEnvRecord({
			INDEXER_URL: stood.url,
			INDEXER_API_KEY: KEY,
		})
	);

	const runtime = ManagedRuntime.make(
		Layer.merge(
			ProwlarrIndexer.pipe(Layer.provide(settings)),
			RuntimeContext.phantom
		)
	);

	const exit = await runtime.runPromise(
		Effect.gen(function* () {
			const indexer = yield* Indexer;

			return yield* Effect.exit(indexer.search(asked));
		}).pipe(Effect.provide([settings]))
	);

	await runtime.dispose();
	await stood.close();

	return { exit, searches: stood.searches };
};

const reasonOf = (exit: Exit.Exit<unknown, { readonly reason: string }>) =>
	Exit.isFailure(exit)
		? Option.match(Cause.findErrorOption(exit.cause), {
				onNone: () => "no failure",
				onSome: ({ reason }) => reason,
			})
		: "succeeded";

const answerOfExit = <A>(exit: Exit.Exit<A, unknown>) =>
	Exit.isSuccess(exit) ? exit.value : undefined;

const TRACKERS: ReadonlyArray<Indexed> = [
	{ id: 1, name: "Bookish Copy" },
	{ id: 2, name: "Shelfside" },
	{ id: 3, name: "Pagefold" },
];

const audiobook = { ...found("Emma [M4B]", [3030], 12), indexerId: 2 };

describe("A search on the indexer", () => {
	it("fails, naming the indexer, when one refused on the first search and the others found nothing", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({ refusing: [1], answering: [2, 3] }),
			},
			EMMA
		);

		const reason = reasonOf(exit);

		expect(reason).toBe("No offers found. Bookish Copy failed");
		expect(reason).not.toContain(SECRET);
		expect(reason).not.toContain(KEY);
	});

	it("reports a new pause even if the tracker returned an unusable HTTP 200", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({ refusing: [1], answering: [1, 2, 3] }),
			},
			EMMA
		);

		expect(reasonOf(exit)).toBe("No offers found. Bookish Copy failed");
	});

	it("explains a 400 with no eligible indexer", async () => {
		const { exit } = await searching(
			{ indexers: [], status: 400, search: () => ({}) },
			EMMA
		);

		expect(reasonOf(exit)).toBe(NO_INDEXERS);
	});

	it("fails, naming the indexer, when a retry skipped one paused by an earlier failure", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				paused: [{ indexerId: 1, mostRecentFailure: EARLIER }],
				search: () => ({ answering: [2, 3] }),
			},
			EMMA
		);

		expect(reasonOf(exit)).toBe(
			"No offers found. Bookish Copy was skipped after earlier failures"
		);
	});

	it("keeps the offers it found, with a note, when one indexer failed", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({
					results: [audiobook],
					failing: [3],
					answering: [1, 2],
				}),
			},
			EMMA
		);

		expect(answerOfExit(exit)).toStrictEqual({
			releases: releasesOf([audiobook]),
			note: "Some offers may be missing. Pagefold failed",
		});
	});

	it("offers nothing, without a note, when every indexer searched and found nothing", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({ answering: [1, 2, 3] }),
			},
			EMMA
		);

		expect(answerOfExit(exit)).toStrictEqual({ releases: [] });
	});

	it("warns when an empty answer lacks a matching history record", async () => {
		const { exit } = await searching(
			{ indexers: TRACKERS, search: () => ({ answering: [1, 2] }) },
			EMMA
		);

		expect(answerOfExit(exit)).toStrictEqual({ releases: [], note: UNCHECKED });
	});

	it("does not blame this search for failures of other queries or of indexers it does not use", async () => {
		const { exit } = await searching(
			{
				indexers: [
					...TRACKERS,
					{ id: 4, name: "Newsy", protocol: "usenet" },
					{ id: 5, name: "Filmish", categories: [2000] },
					{ id: 6, name: "Retired", enable: false },
				],
				paused: [
					{ indexerId: 4, mostRecentFailure: EARLIER },
					{ indexerId: 5, mostRecentFailure: EARLIER },
					{ indexerId: 6, mostRecentFailure: EARLIER },
				],
				search: () => ({
					answering: [1, 2, 3],
					elsewhere: [
						{
							indexerId: 2,
							query: "Persuasion Jane Austen",
							successful: false,
						},
					],
				}),
			},
			EMMA
		);

		expect(answerOfExit(exit)).toStrictEqual({ releases: [] });
	});

	it("searches torrent indexers for a title alone or an author alone, trimmed", async () => {
		const titled = await searching(
			{ indexers: TRACKERS, search: () => ({ answering: [1, 2, 3] }) },
			{ title: "  Emma ", author: "   " }
		);

		const authored = await searching(
			{ indexers: TRACKERS, search: () => ({ answering: [1, 2, 3] }) },
			{ title: "", author: " Jane Austen " }
		);

		expect(titled.searches.map((asked) => asked.get("query"))).toStrictEqual([
			"Emma",
		]);
		expect(authored.searches.map((asked) => asked.get("query"))).toStrictEqual([
			"Jane Austen",
		]);
		expect(titled.searches[0]?.getAll("indexerIds")).toStrictEqual(["-2"]);
		expect(answerOfExit(titled.exit)).toStrictEqual({ releases: [] });
	});

	it("refuses to search for nothing, without asking the indexer", async () => {
		const { exit, searches } = await searching(
			{ indexers: TRACKERS, search: () => ({}) },
			{ title: " ", author: "" }
		);

		expect(reasonOf(exit)).toBe("There is nothing to search for");
		expect(searches).toHaveLength(0);
	});

	it("says so when it found nothing and could not check every indexer searched", async () => {
		const empty = await searching(
			{
				indexers: TRACKERS,
				diagnostics: 500,
				search: () => ({}),
			},
			EMMA
		);

		const offered = await searching(
			{
				indexers: TRACKERS,
				diagnostics: 500,
				search: () => ({ results: [audiobook] }),
			},
			EMMA
		);

		expect(answerOfExit(empty.exit)).toStrictEqual({
			releases: [],
			note: UNCHECKED,
		});
		expect(answerOfExit(offered.exit)).toStrictEqual({
			releases: releasesOf([audiobook]),
		});
	});

	it("explains a refused search when every torrent indexer is paused", async () => {
		const { exit } = await searching(
			{
				indexers: [{ id: 1, name: "Bookish Copy" }],
				paused: [{ indexerId: 1, mostRecentFailure: EARLIER }],
				status: 400,
				search: () => ({}),
			},
			EMMA
		);

		expect(reasonOf(exit)).toBe(
			"No indexer could search. Bookish Copy was skipped after earlier failures"
		);
	});

	it("fails when no enabled torrent indexer searches for books", async () => {
		const { exit } = await searching(
			{
				indexers: [{ id: 4, name: "Newsy", protocol: "usenet" }],
				search: () => ({}),
			},
			EMMA
		);

		expect(reasonOf(exit)).toBe(NO_INDEXERS);
	});
});

describe("Prowlarr's non-torrent results", () => {
	it("are not offered", () => {
		const releases = releasesOf([
			{ ...found("ebook", [7020], 3), protocol: "usenet" },
			{ ...found("audiobook", [3030], 4), protocol: "torrent" },
		]);

		expect(releases.map(({ title }) => title)).toStrictEqual(["audiobook"]);
	});
});

const ebook = { ...found("Emma [EPUB]", [7020], 5), indexerId: 3 };

describe("A search for one format", () => {
	it("offers only releases of the wanted format", () => {
		const results = [found("ebook", [7020], 3), found("audiobook", [3030], 41)];

		expect(releasesOf(results, "text").map(({ title }) => title)).toStrictEqual(
			["ebook"]
		);
		expect(
			releasesOf(results, "audio").map(({ title }) => title)
		).toStrictEqual(["audiobook"]);
		expect(releasesOf(results, "both")).toStrictEqual(releasesOf(results));
	});

	it("asks only for the wanted format's category, and both when none is given", async () => {
		const stage: Stage = {
			indexers: TRACKERS,
			search: () => ({ answering: [1, 2, 3] }),
		};

		const text = await searching(stage, { ...EMMA, format: "text" });
		const audio = await searching(stage, { ...EMMA, format: "audio" });
		const both = await searching(stage, { ...EMMA, format: "both" });
		const unsaid = await searching(stage, EMMA);

		expect(
			[text, audio, both, unsaid].map(({ searches }) =>
				searches[0]?.getAll("categories")
			)
		).toStrictEqual([["7020"], ["3030"], ["3030", "7020"], ["3030", "7020"]]);
		expect(text.searches[0]?.getAll("indexerIds")).toStrictEqual(["-2"]);
		expect(answerOfExit(text.exit)).toStrictEqual({ releases: [] });
	});

	it("drops releases of the other format even when the indexer sends them", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({
					results: [audiobook, ebook],
					answering: [1, 2, 3],
				}),
			},
			{ ...EMMA, format: "text" }
		);

		expect(answerOfExit(exit)).toStrictEqual({
			releases: releasesOf([ebook]),
		});
	});

	it("names no indexer of the wanted format when only others search", async () => {
		const { exit } = await searching(
			{
				indexers: [{ id: 1, name: "Bookish Copy", categories: [7020] }],
				search: () => ({}),
			},
			{ ...EMMA, format: "audio" }
		);

		expect(reasonOf(exit)).toBe(noIndexersFor("audio"));
		expect(noIndexersFor("both")).toBe(NO_INDEXERS);
	});

	it("does not blame an indexer that cannot search the wanted format", async () => {
		const { exit } = await searching(
			{
				indexers: [
					...TRACKERS,
					{ id: 4, name: "Listening Post", categories: [3030] },
				],
				paused: [{ indexerId: 4, mostRecentFailure: EARLIER }],
				search: () => ({ answering: [1, 2, 3] }),
			},
			{ ...EMMA, format: "text" }
		);

		expect(answerOfExit(exit)).toStrictEqual({ releases: [] });
	});

	it("does not blame this search for a failure of the same words in another format", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({
					answering: [1, 2, 3],
					elsewhere: [
						{
							indexerId: 2,
							query: "Emma Jane Austen",
							successful: false,
							categories: "3030",
						},
					],
				}),
			},
			{ ...EMMA, format: "text" }
		);

		expect(answerOfExit(exit)).toStrictEqual({ releases: [] });
	});

	it("keeps a concurrent combined search separate from an ebook search", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({
					answering: [1, 2, 3],
					elsewhere: [
						{
							indexerId: 1,
							query: "Emma Jane Austen",
							successful: false,
							categories: "3030,7020",
						},
					],
				}),
			},
			{ ...EMMA, format: "text" }
		);

		expect(answerOfExit(exit)).toStrictEqual({ releases: [] });
	});

	it("still names an indexer of the wanted format that failed", async () => {
		const { exit } = await searching(
			{
				indexers: TRACKERS,
				search: () => ({
					results: [ebook],
					failing: [1],
					answering: [2, 3],
				}),
			},
			{ ...EMMA, format: "text" }
		);

		expect(answerOfExit(exit)).toStrictEqual({
			releases: releasesOf([ebook], "text"),
			note: "Some offers may be missing. Bookish Copy failed",
		});
	});
});
