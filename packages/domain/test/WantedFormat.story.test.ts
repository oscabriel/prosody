import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";

import { Downloads } from "../src/Acquisition/Downloads.external.ts";
import { Grab } from "../src/Acquisition/Grab.aggregate.ts";
import { GrabId } from "../src/Acquisition/Grab.id.ts";
import {
	GrabRelease,
	ReleaseGrabbed,
	ReleaseNotOffered,
} from "../src/Acquisition/GrabRelease.command.ts";
import { Indexer, IndexerFailed } from "../src/Acquisition/Indexer.external.ts";
import {
	OfferReleases,
	ReleasesOffered,
} from "../src/Acquisition/OfferReleases.command.ts";
import { PayloadArrived } from "../src/Acquisition/RecordPayloadArrived.command.ts";
import { RecordSearchFailed } from "../src/Acquisition/RecordSearchFailed.command.ts";
import {
	PayloadShelved,
	RecordShelved,
} from "../src/Acquisition/RecordShelved.command.ts";
import {
	RecordWantShelved,
	WantShelved,
} from "../src/Acquisition/RecordWantShelved.command.ts";
import type { Release } from "../src/Acquisition/Release.ts";
import { SearchAgain } from "../src/Acquisition/SearchAgain.command.ts";
import { DownloadStarted } from "../src/Acquisition/StartDownload.command.ts";
import { Want } from "../src/Acquisition/Want.aggregate.ts";
import {
	BookWanted,
	FormatChanged,
	SearchStarted,
	WantBook,
} from "../src/Acquisition/WantBook.command.ts";
import { Wanted } from "../src/Acquisition/Wanted.view.ts";
import {
	WantWithdrawn,
	WithdrawWant,
} from "../src/Acquisition/WithdrawWant.command.ts";
import { Actor } from "../src/Actor.context.ts";
import { Importer } from "../src/Import/Importer.external.ts";
import { WorkCatalogued } from "../src/Library/CatalogueWork.command.ts";
import { Metadata } from "../src/Library/Metadata.external.ts";
import { SHELF } from "../src/Library/Shelf.view.ts";
import { Shelfmark } from "../src/Library/Shelfmark.ts";
import {
	EditionShelved,
	ShelveEdition,
} from "../src/Library/ShelveEdition.command.ts";
import { Stacks } from "../src/Library/Stacks.external.ts";
import { Work } from "../src/Library/Work.aggregate.ts";
import { WorkId } from "../src/Library/Work.id.ts";
import { Aligner } from "../src/Narration/Aligner.external.ts";
import { Prosody, ProsodyHandlers } from "../src/Prosody.model.ts";
import { ReaderId } from "../src/Reader.id.ts";
import { Copier } from "../src/Reading/Copier.external.ts";

const { call, fail, given, provide, rejected, succeed, then, view, when } =
	Story;

const story = Story.make(Prosody, {
	layer: ProsodyHandlers,
	stub: [Indexer, Downloads, Metadata, Stacks, Aligner, Copier, Importer],
});

const fromLaptop = provide(Actor, {
	reader: ReaderId.make("u-keeper"),
	role: "admin",
	device: "laptop",
});

const work = WorkId.make("w-piranesi");

const piranesi = Want.ref(work);

const piranesiWork = Work.ref(work);

const book = { title: "Piranesi", author: "Susanna Clarke" };

const shelfmark = Shelfmark.make("Susanna Clarke/Piranesi");

const catalogued = new WorkCatalogued({
	...book,
	shelfmark: null,
	description: null,
});

const onTheShelf = new WorkCatalogued({
	...book,
	shelfmark,
	description: null,
});

const epub = { file: "Piranesi - Susanna Clarke.epub", bytes: 1_204_331 };

const m4b = { file: "Piranesi - Susanna Clarke.m4b", bytes: 401_552_118 };

const pdf = { file: "Piranesi - Susanna Clarke.pdf", bytes: 5_812_004 };

const ebook: Release = {
	id: "1_https://tracker.example/t/2",
	indexer: "Bookish",
	title: "Piranesi - Susanna Clarke [EPUB]",
	kind: "text",
	bytes: epub.bytes,
	seeders: 30,
	published: "2020-09-15T00:00:00Z",
	page: "https://tracker.example/t/2",
	link: "/1/download?link=cGly&file=Piranesi",
};

const audiobook: Release = {
	...ebook,
	id: "1_https://tracker.example/t/3",
	title: "Piranesi - Susanna Clarke [M4B]",
	kind: "audio",
	bytes: m4b.bytes,
	seeders: 12,
};

const searching = (format?: "both" | "text" | "audio") =>
	given(
		piranesi,
		new BookWanted(format === undefined ? book : { ...book, format }),
		new SearchStarted({ search: 1 })
	);

describe("a book you want as an ebook or an audiobook", () => {
	it.effect("is searched for, and offered, only in the kind you chose", () =>
		story(
			fromLaptop,
			when(new WantBook({ work, ...book, format: "text" })),
			then(
				piranesi,
				new BookWanted({ ...book, format: "text" }),
				new SearchStarted({ search: 1 })
			),
			call(Metadata.describe, book),
			succeed(Metadata.describe, {
				...book,
				description: { year: 2020, openLibrary: null, recording: null },
			}),
			then(
				piranesiWork,
				new WorkCatalogued({
					...book,
					shelfmark: null,
					description: { year: 2020, openLibrary: null, recording: null },
				})
			),
			call(Indexer.search, { ...book, format: "text" }),
			succeed(Indexer.search, { releases: [audiobook, ebook] }),
			then(piranesi, new ReleasesOffered({ releases: [ebook] })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.strictEqual(wants[work]?.format, "text");
				assert.deepStrictEqual(wants[work]?.shelved, []);
				assert.deepStrictEqual(wants[work]?.offers, [ebook]);
			})
		)
	);

	it.effect("is wanted as both when no kind is chosen", () =>
		story(
			fromLaptop,
			when(new WantBook({ work, title: "Piranesi", author: "" })),
			then(
				piranesi,
				new BookWanted({ title: "Piranesi", author: "" }),
				new SearchStarted({ search: 1 })
			),
			then(
				piranesiWork,
				new WorkCatalogued({
					title: "Piranesi",
					author: "",
					shelfmark: null,
					description: null,
				})
			),
			call(Indexer.search, { title: "Piranesi", author: "" }),
			succeed(Indexer.search, { releases: [audiobook, ebook] }),
			then(piranesi, new ReleasesOffered({ releases: [audiobook, ebook] })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.strictEqual(wants[work]?.format, "both");
			})
		)
	);

	it.effect(
		"keeps its choice until you change it, and each change searches again",
		() =>
			story(
				fromLaptop,
				searching("text"),
				given(piranesiWork, catalogued),
				when(new WantBook({ work, ...book })),
				then(piranesi),
				when(new WantBook({ work, ...book, format: "text" })),
				then(piranesi),
				when(new SearchAgain({ work, format: "audio" })),
				then(
					piranesi,
					new FormatChanged({ format: "audio" }),
					new SearchStarted({ search: 2 })
				),
				call(Indexer.search, { ...book, format: "audio" }),
				succeed(Indexer.search, { releases: [audiobook] }),
				then(piranesi, new ReleasesOffered({ releases: [audiobook] })),
				when(new SearchAgain({ work })),
				then(piranesi, new SearchStarted({ search: 3 })),
				call(Indexer.search, { ...book, format: "audio" }),
				succeed(Indexer.search, { releases: [audiobook] }),
				then(piranesi, new ReleasesOffered({ releases: [audiobook] })),
				when(new SearchAgain({ work, format: "both" })),
				then(
					piranesi,
					new FormatChanged({ format: "both" }),
					new SearchStarted({ search: 4 })
				),
				call(Indexer.search, book),
				succeed(Indexer.search, { releases: [audiobook, ebook] }),
				then(piranesi, new ReleasesOffered({ releases: [audiobook, ebook] })),
				when(new SearchAgain({ work, format: "both" })),
				then(piranesi, new SearchStarted({ search: 5 })),
				call(Indexer.search, book),
				succeed(Indexer.search, { releases: [] }),
				then(piranesi, new ReleasesOffered({ releases: [] })),
				view(Wanted, SHELF, ({ wants }) => {
					assert.strictEqual(wants[work]?.format, "both");
				})
			)
	);

	it.effect("wanted before formats existed, is wanted as both", () =>
		story(
			fromLaptop,
			searching(),
			given(piranesi, new ReleasesOffered({ releases: [audiobook, ebook] })),
			when(new WantBook({ work, ...book, format: "both" })),
			then(piranesi),
			when(new WantBook({ work, ...book, format: "audio" })),
			then(piranesi),
			when(new GrabRelease({ work, release: ebook.id })),
			then(
				piranesi,
				new ReleaseGrabbed({
					grab: GrabId.make("w-piranesi.1"),
					release: ebook,
				})
			),
			then(
				Grab.ref(GrabId.make("w-piranesi.1")),
				new DownloadStarted({ work, release: ebook })
			),
			call(Downloads.download, {
				grab: GrabId.make("w-piranesi.1"),
				release: ebook,
			}),
			succeed(Downloads.download, undefined)
		)
	);
});

describe("a book already on the shelf", () => {
	it.effect(
		"is wanted by its own id, without a lookup, for the edition it lacks",
		() =>
			story(
				fromLaptop,
				given(
					piranesiWork,
					onTheShelf,
					new EditionShelved({ kind: "text", ...epub })
				),
				when(new WantBook({ work, ...book })),
				then(piranesi, new BookWanted(book), new SearchStarted({ search: 1 })),
				then(piranesi, new WantShelved({ kinds: ["text"], holder: null })),
				call(Indexer.search, { ...book, format: "audio" }),
				succeed(Indexer.search, { releases: [audiobook, ebook] }),
				then(piranesi, new ReleasesOffered({ releases: [audiobook] })),
				then(piranesiWork),
				view(Wanted, SHELF, ({ wants }) => {
					assert.deepStrictEqual(wants[work]?.shelved, ["text"]);
					assert.deepStrictEqual(wants[work]?.offers, [audiobook]);
				})
			)
	);

	it.effect(
		"is fulfilled at once, with no search, when nothing is missing",
		() =>
			story(
				fromLaptop,
				given(
					piranesiWork,
					onTheShelf,
					new EditionShelved({ kind: "text", ...epub }),
					new EditionShelved({ kind: "audio", ...m4b })
				),
				when(new WantBook({ work, ...book })),
				then(piranesi, new BookWanted(book), new SearchStarted({ search: 1 })),
				then(
					piranesi,
					new WantShelved({ kinds: ["text", "audio"], holder: null }),
					new ReleasesOffered({ releases: [] })
				),
				view(Wanted, SHELF, ({ wants }) => {
					assert.deepStrictEqual(wants[work], {
						...book,
						at: Date.UTC(2026, 0, 1),
						state: "offered",
						note: "",
						offers: [],
						grabbed: [],
						format: "both",
						shelved: ["text", "audio"],
					});
				})
			)
	);

	it.effect("is not counted as an ebook for its pages", () =>
		story(
			fromLaptop,
			given(
				piranesiWork,
				onTheShelf,
				new EditionShelved({ kind: "pages", ...pdf })
			),
			when(new WantBook({ work, ...book, format: "text" })),
			then(
				piranesi,
				new BookWanted({ ...book, format: "text" }),
				new SearchStarted({ search: 1 })
			),
			call(Indexer.search, { ...book, format: "text" }),
			succeed(Indexer.search, { releases: [ebook] }),
			then(piranesi, new ReleasesOffered({ releases: [ebook] }))
		)
	);

	it.effect(
		"asked for in another kind while wanted, searches only for what is missing",
		() =>
			story(
				fromLaptop,
				given(
					piranesiWork,
					onTheShelf,
					new EditionShelved({ kind: "text", ...epub })
				),
				searching("text"),
				given(
					piranesi,
					new WantShelved({ kinds: ["text"], holder: null }),
					new ReleasesOffered({ releases: [] })
				),
				when(new WantBook({ work, ...book, format: "audio" })),
				then(
					piranesi,
					new FormatChanged({ format: "both" }),
					new SearchStarted({ search: 2 })
				),
				call(Indexer.search, { ...book, format: "audio" }),
				succeed(Indexer.search, { releases: [ebook, audiobook] }),
				then(piranesi, new ReleasesOffered({ releases: [audiobook] }))
			)
	);
});

describe("a want's editions arriving", () => {
	const grab = GrabId.make("w-piranesi.1");

	it.effect("narrow its offers to what is still missing, then fulfil it", () =>
		story(
			fromLaptop,
			searching(),
			given(piranesi, new ReleasesOffered({ releases: [audiobook, ebook] })),
			given(piranesiWork, onTheShelf),
			when(new ShelveEdition({ work, kind: "text", ...epub })),
			then(piranesiWork, new EditionShelved({ kind: "text", ...epub })),
			then(piranesi, new WantShelved({ kinds: ["text"], holder: null })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.deepStrictEqual(wants[work]?.offers, [audiobook]);
				assert.deepStrictEqual(wants[work]?.shelved, ["text"]);
			}),
			when(new GrabRelease({ work, release: ebook.id })),
			rejected(new ReleaseNotOffered()),
			when(new ShelveEdition({ work, kind: "pages", ...pdf })),
			then(piranesiWork, new EditionShelved({ kind: "pages", ...pdf })),
			then(piranesi),
			when(new ShelveEdition({ work, kind: "audio", ...m4b })),
			then(piranesiWork, new EditionShelved({ kind: "audio", ...m4b })),
			then(
				piranesi,
				new WantShelved({ kinds: ["text", "audio"], holder: null })
			),
			view(Wanted, SHELF, ({ wants }) => {
				assert.strictEqual(wants[work]?.state, "offered");
				assert.deepStrictEqual(wants[work]?.offers, []);
				assert.deepStrictEqual(wants[work]?.shelved, ["text", "audio"]);
			}),
			when(new GrabRelease({ work, release: audiobook.id })),
			rejected(new ReleaseNotOffered()),
			when(new SearchAgain({ work })),
			then(piranesi, new SearchStarted({ search: 2 })),
			then(piranesi, new ReleasesOffered({ releases: [] }))
		)
	);

	it.effect(
		"through a grab shelved under another work, are remembered after the grab and when wanted again",
		() =>
			story(
				fromLaptop,
				searching("both"),
				given(piranesi, new ReleasesOffered({ releases: [audiobook] })),
				given(piranesi, new ReleaseGrabbed({ grab, release: audiobook })),
				given(
					Grab.ref(grab),
					new DownloadStarted({ work, release: audiobook }),
					new PayloadArrived({ payload: "Piranesi [M4B]" })
				),
				given(piranesiWork, catalogued),
				given(
					Work.ref("w-found"),
					onTheShelf,
					new EditionShelved({ kind: "text", ...epub })
				),
				when(
					new RecordShelved({
						grab,
						work: WorkId.make("w-found"),
						shelfmark,
					})
				),
				then(
					Grab.ref(grab),
					new PayloadShelved({ work: WorkId.make("w-found"), shelfmark })
				),
				then(
					piranesi,
					new WantShelved({
						kinds: ["text", "audio"],
						holder: WorkId.make("w-found"),
					})
				),
				view(Wanted, SHELF, ({ wants }) => {
					assert.strictEqual(wants[work]?.holder, "w-found");
					assert.deepStrictEqual(wants[work]?.shelved, ["text", "audio"]);
					assert.deepStrictEqual(wants[work]?.offers, []);
				}),
				when(new WithdrawWant({ work })),
				then(piranesi, new WantWithdrawn()),
				when(new WantBook({ work, ...book, format: "text" })),
				then(
					piranesi,
					new BookWanted({ ...book, format: "text" }),
					new SearchStarted({ search: 2 })
				),
				call(Metadata.describe, book),
				succeed(Metadata.describe, {
					...book,
					description: { year: 2020, openLibrary: null, recording: null },
				}),
				then(piranesiWork),
				then(
					piranesi,
					new WantShelved({
						kinds: ["text"],
						holder: WorkId.make("w-found"),
					}),
					new ReleasesOffered({ releases: [] })
				),
				view(Wanted, SHELF, ({ wants }) => {
					assert.deepStrictEqual(wants[work]?.shelved, ["text"]);
				})
			)
	);

	it.effect("are not recorded for a book no longer wanted", () =>
		story(
			searching(),
			given(piranesi, new WantWithdrawn()),
			when(new RecordWantShelved({ work, kinds: ["text"], holder: null })),
			then(piranesi)
		)
	);
});

describe("an answer to a search", () => {
	it.effect(
		"once every edition is shelved, offers nothing, keeps no note, and records no failure",
		() =>
			story(
				searching(),
				given(
					piranesi,
					new WantShelved({ kinds: ["text", "audio"], holder: null })
				),
				when(
					new RecordSearchFailed({
						work,
						search: 1,
						reason: "Prowlarr did not answer",
					})
				),
				then(piranesi),
				when(
					new OfferReleases({
						work,
						search: 1,
						releases: [audiobook, ebook],
						note: "Bookish did not answer.",
					})
				),
				then(piranesi, new ReleasesOffered({ releases: [] }))
			)
	);

	it.effect("in flight when the want is fulfilled, settles to nothing", () =>
		story(
			fromLaptop,
			given(piranesiWork, catalogued),
			searching("text"),
			given(piranesi, new ReleasesOffered({ releases: [ebook] })),
			when(new SearchAgain({ work })),
			then(piranesi, new SearchStarted({ search: 2 })),
			call(Indexer.search, { ...book, format: "text" }),
			when(new ShelveEdition({ work, kind: "text", ...epub })),
			then(piranesiWork, new EditionShelved({ kind: "text", ...epub })),
			then(piranesi, new WantShelved({ kinds: ["text"], holder: null })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.strictEqual(wants[work]?.state, "offered");
				assert.deepStrictEqual(wants[work]?.offers, []);
			}),
			fail(Indexer.search, new IndexerFailed({ reason: "No answer" })),
			then(piranesi),
			view(Wanted, SHELF, ({ wants }) => {
				assert.strictEqual(wants[work]?.state, "offered");
				assert.strictEqual(wants[work]?.note, "");
			})
		)
	);
});
