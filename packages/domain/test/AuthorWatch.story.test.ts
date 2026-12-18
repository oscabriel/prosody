import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { AuthorWatch } from "../src/Acquisition/AuthorWatch.aggregate.ts";
import {
	AuthorReleaseDismissed,
	DismissAuthorRelease,
} from "../src/Acquisition/DismissAuthorRelease.command.ts";
import { Downloads } from "../src/Acquisition/Downloads.external.ts";
import { Indexer } from "../src/Acquisition/Indexer.external.ts";
import {
	AuthorReleasesRecorded,
	RecordAuthorReleases,
} from "../src/Acquisition/RecordAuthorReleases.command.ts";
import type { NewRelease } from "../src/Acquisition/RecordAuthorReleases.command.ts";
import {
	AuthorUnwatched,
	NotWatching,
	UnwatchAuthor,
} from "../src/Acquisition/UnwatchAuthor.command.ts";
import { Wanted } from "../src/Acquisition/Wanted.view.ts";
import {
	AuthorWatched,
	EmptyAuthorName,
	WatchAuthor,
} from "../src/Acquisition/WatchAuthor.command.ts";
import { WatchedAuthors } from "../src/Acquisition/WatchedAuthors.view.ts";
import { Actor } from "../src/Actor.context.ts";
import { Importer } from "../src/Import/Importer.external.ts";
import { AuthorId } from "../src/Library/Author.id.ts";
import { Metadata } from "../src/Library/Metadata.external.ts";
import { SHELF } from "../src/Library/Shelf.view.ts";
import { Stacks } from "../src/Library/Stacks.external.ts";
import { Aligner } from "../src/Narration/Aligner.external.ts";
import { PressApi } from "../src/PressApi.api.ts";
import { Prosody, ProsodyHandlers } from "../src/Prosody.model.ts";
import { ReaderId } from "../src/Reader.id.ts";
import { ReaderApi } from "../src/ReaderApi.api.ts";
import { Copier } from "../src/Reading/Copier.external.ts";
import { Forbidden } from "../src/Session.middleware.ts";

const { given, provide, rejected, then, view, when } = Story;

const story = Story.make(Prosody, {
	layer: ProsodyHandlers,
	stub: [Indexer, Downloads, Metadata, Stacks, Aligner, Copier, Importer],
});

const asKeeper = provide(Actor, {
	reader: ReaderId.make("u-keeper"),
	role: "admin",
	device: "laptop",
});

const asReader = provide(Actor, {
	reader: ReaderId.make("u-alice"),
	role: "reader",
	device: "iphone",
});

const author = AuthorId.make("ol-OL32312A");

const watch = AuthorWatch.ref(author);

const NEW_YEAR = Date.UTC(2026, 0, 1);

const asked = {
	name: " Iain M. Banks ",
	aliases: ["Iain Banks"],
	image: null,
	knownKeys: ["ol-1", "ol-2", "ol-1"],
	knownTitles: ["Consider Phlebas", "The Culture: Box Set", "Excession!"],
};

const watched = new AuthorWatched({
	name: "Iain M. Banks",
	aliases: ["Iain Banks"],
	image: null,
	knownKeys: ["ol-1", "ol-2"],
	knownTitles: ["consider phlebas", "the culture box set", "excession"],
});

const releaseOf = (
	key: string,
	title: string,
	change: Partial<NewRelease> = {}
): NewRelease => ({
	key,
	title,
	releaseDate: null,
	year: 2026,
	cover: null,
	series: null,
	timing: "outNow",
	...change,
});

const SURFACE = releaseOf("ol-9", "Surface Detail");

const SONATA = releaseOf("ol-10", "The Hydrogen Sonata", {
	releaseDate: "2026-09-01",
	timing: "upcoming",
});

const recording = (
	additions: ReadonlyArray<NewRelease>,
	promoted: ReadonlyArray<string> = []
) => new RecordAuthorReleases({ author, additions, promoted });

const recorded = (
	additions: ReadonlyArray<NewRelease>,
	promoted: ReadonlyArray<string> = []
) => new AuthorReleasesRecorded({ additions, promoted });

const inWanted = (
	expected: ReadonlyArray<readonly [key: string, timing: string]>
) =>
	view(Wanted, SHELF, ({ watches }) => {
		assert.deepStrictEqual(
			watches[author]?.discovered.map(({ key, timing }) => [key, timing]),
			expected.map(([key, timing]) => [key, timing])
		);
	});

const toPress = (upcoming: ReadonlyArray<string>) =>
	view(WatchedAuthors, SHELF, ({ authors }) => {
		assert.deepStrictEqual(
			authors[author]?.upcoming.map(({ key }) => key),
			upcoming
		);
	});

describe("watching an author", () => {
	it.effect("remembers the books listed now, and who it watches", () =>
		story(
			asKeeper,
			when(new WatchAuthor({ author, ...asked })),
			then(watch, watched),
			view(Wanted, SHELF, {
				watches: {
					[author]: {
						name: "Iain M. Banks",
						aliases: ["Iain Banks"],
						image: null,
						watchedAt: NEW_YEAR,
						discovered: [],
					},
				},
			}),
			view(WatchedAuthors, SHELF, {
				authors: {
					[author]: {
						name: "Iain M. Banks",
						watchedAt: NEW_YEAR,
						knownKeys: ["ol-1", "ol-2"],
						knownTitles: watched.knownTitles,
						upcoming: [],
					},
				},
			})
		)
	);

	it.effect("records nothing the second time", () =>
		story(
			asKeeper,
			given(watch, watched),
			when(new WatchAuthor({ author, ...asked, knownKeys: ["ol-9"] })),
			then(watch)
		)
	);

	it.effect("needs a name", () =>
		story(
			asKeeper,
			when(new WatchAuthor({ author, ...asked, name: "  " })),
			rejected(new EmptyAuthorName())
		)
	);

	it.effect("starts afresh when an author is watched again", () =>
		story(
			asKeeper,
			given(watch, watched, recorded([SURFACE]), new AuthorUnwatched()),
			when(new WatchAuthor({ author, ...asked, knownKeys: ["ol-1", "ol-9"] })),
			then(
				watch,
				new AuthorWatched({
					name: watched.name,
					aliases: watched.aliases,
					image: null,
					knownKeys: ["ol-1", "ol-9"],
					knownTitles: watched.knownTitles,
				})
			),
			inWanted([]),
			when(recording([SURFACE])),
			then(watch)
		)
	);
});

describe("new releases", () => {
	it.effect("are never books already listed, by key or by title", () =>
		story(
			given(watch, watched),
			when(
				recording([
					releaseOf("ol-1", "Phlebas, Considered"),
					releaseOf("ol-77", "EXCESSION"),
					releaseOf("ol-78", "The Culture Box Set"),
				])
			),
			then(watch),
			inWanted([])
		)
	);

	it.effect("reach the desk and the press, each once", () =>
		story(
			given(watch, watched),
			when(
				recording([
					SURFACE,
					SONATA,
					releaseOf("ol-99", "Surface detail"),
					releaseOf("ol-1", "Consider Phlebas"),
				])
			),
			then(watch, recorded([SURFACE, SONATA])),
			view(Wanted, SHELF, ({ watches }) => {
				assert.deepStrictEqual(watches[author]?.discovered, [
					{ ...SURFACE, seenAt: NEW_YEAR },
					{ ...SONATA, seenAt: NEW_YEAR },
				]);
			}),
			view(WatchedAuthors, SHELF, ({ authors }) => {
				assert.deepStrictEqual(authors[author]?.knownKeys, [
					"ol-1",
					"ol-2",
					"ol-9",
					"ol-10",
				]);
			}),
			toPress(["ol-10"])
		)
	);

	it.effect("record nothing when nothing has changed", () =>
		story(
			given(watch, watched, recorded([SURFACE, SONATA])),
			when(recording([])),
			then(watch),
			when(recording([SURFACE, SONATA], ["ol-9", "ol-404"])),
			then(watch)
		)
	);

	it.effect("are out now once an upcoming one arrives", () =>
		story(
			given(watch, watched, recorded([SURFACE, SONATA])),
			when(recording([], ["ol-10"])),
			then(watch, recorded([], ["ol-10"])),
			inWanted([
				["ol-9", "outNow"],
				["ol-10", "outNow"],
			]),
			toPress([]),
			when(recording([], ["ol-10"])),
			then(watch)
		)
	);

	it.effect("stay away once dismissed", () =>
		story(
			asKeeper,
			given(watch, watched, recorded([SURFACE, SONATA])),
			when(new DismissAuthorRelease({ author, key: "ol-10" })),
			then(watch, new AuthorReleaseDismissed({ key: "ol-10" })),
			inWanted([["ol-9", "outNow"]]),
			toPress([]),
			when(
				recording(
					[SONATA, releaseOf("ol-11", "The hydrogen sonata")],
					["ol-10"]
				)
			),
			then(watch),
			when(new DismissAuthorRelease({ author, key: "ol-10" })),
			then(watch)
		)
	);

	it.effect("are not recorded for an author nobody watches", () =>
		story(when(recording([SURFACE])), then(watch))
	);
});

describe("stopping a watch", () => {
	it.effect("takes the author off the desk and the press's list", () =>
		story(
			asKeeper,
			given(watch, watched, recorded([SURFACE])),
			when(new UnwatchAuthor({ author })),
			then(watch, new AuthorUnwatched()),
			view(Wanted, SHELF, ({ watches }) => {
				assert.deepStrictEqual(watches, {});
			}),
			view(WatchedAuthors, SHELF, ({ authors }) => {
				assert.deepStrictEqual(authors, {});
			}),
			when(recording([SONATA])),
			then(watch),
			when(new UnwatchAuthor({ author })),
			rejected(new NotWatching()),
			when(new DismissAuthorRelease({ author, key: "ol-9" })),
			rejected(new NotWatching())
		)
	);
});

describe("who may watch an author", () => {
	it.effect("only an admin", () =>
		story(
			asReader,
			when(new WatchAuthor({ author, ...asked })),
			rejected(new Forbidden()),
			when(new UnwatchAuthor({ author })),
			rejected(new Forbidden()),
			when(new DismissAuthorRelease({ author, key: "ol-9" })),
			rejected(new Forbidden())
		)
	);

	it("keeps the press's list and reports off the reader's API", () => {
		const reader = new Set<string>(ReaderApi.commands.map(({ tag }) => tag));
		const press = new Set<string>(PressApi.commands.map(({ tag }) => tag));

		assert.isFalse(reader.has("RecordAuthorReleases"));
		assert.isTrue(press.has("RecordAuthorReleases"));
		assert.isFalse(press.has("WatchAuthor"));
		assert.notProperty(WatchedAuthors.definition, "middleware");
	});
});

describe("a desk kept before authors were watched", () => {
	it.effect("reads as watching nobody", () =>
		Effect.gen(function* () {
			const state = yield* Effect.fromNullishOr(Wanted.definition.state);

			const stored = yield* Schema.decodeEffect(Schema.fromJsonString(state))(
				'{"wants":{},"catalogue":{},"grabs":{}}'
			);

			assert.deepStrictEqual(stored, {
				wants: {},
				catalogue: {},
				grabs: {},
				watches: {},
			});
			assert.notProperty(Wanted.definition, "version");
		})
	);
});
