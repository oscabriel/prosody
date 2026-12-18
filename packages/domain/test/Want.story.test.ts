import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";

import { Downloads } from "../src/Acquisition/Downloads.external.ts";
import {
	GrabRelease,
	ReleaseNotOffered,
} from "../src/Acquisition/GrabRelease.command.ts";
import { Indexer, IndexerFailed } from "../src/Acquisition/Indexer.external.ts";
import { WantNamed } from "../src/Acquisition/NameWant.command.ts";
import {
	OfferReleases,
	ReleasesOffered,
} from "../src/Acquisition/OfferReleases.command.ts";
import {
	RecordSearchFailed,
	SearchFailed,
} from "../src/Acquisition/RecordSearchFailed.command.ts";
import type { Release } from "../src/Acquisition/Release.ts";
import { SearchAgain } from "../src/Acquisition/SearchAgain.command.ts";
import { Want } from "../src/Acquisition/Want.aggregate.ts";
import {
	BookWanted,
	EmptySearch,
	SearchStarted,
	WantBook,
} from "../src/Acquisition/WantBook.command.ts";
import { Wanted } from "../src/Acquisition/Wanted.view.ts";
import {
	NotWanted,
	WantWithdrawn,
	WithdrawWant,
} from "../src/Acquisition/WithdrawWant.command.ts";
import { Actor } from "../src/Actor.context.ts";
import { Importer } from "../src/Import/Importer.external.ts";
import { WorkCatalogued } from "../src/Library/CatalogueWork.command.ts";
import {
	CorrectTitle,
	TitleCorrected,
} from "../src/Library/CorrectTitle.command.ts";
import { Metadata } from "../src/Library/Metadata.external.ts";
import { SHELF, Shelf } from "../src/Library/Shelf.view.ts";
import { Stacks } from "../src/Library/Stacks.external.ts";
import { Work } from "../src/Library/Work.aggregate.ts";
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

const hailMary = Want.ref("w-hailmary");

const book = { title: "Project Hail Mary", author: "Andy Weir" };

const wanted = new BookWanted(book);

const description = {
	year: 2021,
	openLibrary: "OL21745884W",
	recording: {
		asin: "B08G9PRS1K",
		narrators: ["Ray Porter"],
		minutes: 970,
		chapters: [{ title: "Chapter 1", start: 17, end: 2221 }],
	},
};

const described = [
	call(Metadata.describe, book),
	succeed(Metadata.describe, { ...book, description }),
	then(
		Work.ref("w-hailmary"),
		new WorkCatalogued({ ...book, shelfmark: null, description })
	),
] as const;

const audiobook: Release = {
	id: "https://tracker.example/t/1",
	indexer: "Bookish",
	title: "Project Hail Mary - Andy Weir [M4B]",
	kind: "audio",
	bytes: 924_597_510,
	seeders: 41,
	published: "2021-05-04T00:00:00Z",
	page: "https://tracker.example/t/1",
	link: "/1/download?link=b25l&file=Project+Hail+Mary",
};

const NEW_YEAR = Date.UTC(2026, 0, 1);

const fromLaptop = provide(Actor, {
	reader: ReaderId.make("u-keeper"),
	role: "admin",
	device: "laptop",
});

describe("a book you want", () => {
	it.effect("is searched for, and what the Indexer finds is offered", () =>
		story(
			fromLaptop,
			when(new WantBook({ work: hailMary.id, ...book })),
			then(hailMary, wanted, new SearchStarted({ search: 1 })),
			...described,
			call(Indexer.search, book),
			succeed(Indexer.search, { releases: [audiobook] }),
			then(hailMary, new ReleasesOffered({ releases: [audiobook] })),
			view(Wanted, SHELF, {
				wants: {
					"w-hailmary": {
						...book,
						at: NEW_YEAR,
						state: "offered",
						note: "",
						offers: [audiobook],
						grabbed: [],
					},
				},
				catalogue: { "w-hailmary": { ...book, description } },
			})
		)
	);

	it.effect("records why a search failed", () =>
		story(
			fromLaptop,
			when(new WantBook({ work: hailMary.id, ...book })),
			then(hailMary, wanted, new SearchStarted({ search: 1 })),
			...described,
			call(Indexer.search, book),
			fail(
				Indexer.search,
				new IndexerFailed({ reason: "Prowlarr refused the API key" })
			),
			then(
				hailMary,
				new SearchFailed({ reason: "Prowlarr refused the API key" })
			),
			view(Wanted, SHELF, {
				wants: {
					"w-hailmary": {
						...book,
						at: NEW_YEAR,
						state: "failed",
						note: "Prowlarr refused the API key",
						offers: [],
						grabbed: [],
					},
				},
			})
		)
	);

	it.effect(
		"is catalogued as the catalogues outside know it, and not shelved",
		() =>
			story(
				fromLaptop,
				when(
					new WantBook({
						work: hailMary.id,
						title: "project hail mary",
						author: "weir",
					})
				),
				then(
					hailMary,
					new BookWanted({ title: "project hail mary", author: "weir" }),
					new SearchStarted({ search: 1 })
				),
				call(Metadata.describe, { title: "project hail mary", author: "weir" }),
				succeed(Metadata.describe, { ...book, description }),
				then(
					Work.ref("w-hailmary"),
					new WorkCatalogued({ ...book, shelfmark: null, description })
				),
				call(Indexer.search, { title: "project hail mary", author: "weir" }),
				succeed(Indexer.search, { releases: [] }),
				then(hailMary, new ReleasesOffered({ releases: [] })),
				view(Shelf, SHELF, { works: {} })
			)
	);

	it.effect("records nothing when it is wanted again", () =>
		story(
			fromLaptop,
			given(hailMary, wanted, new SearchStarted({ search: 1 })),
			when(new WantBook({ work: hailMary.id, ...book })),
			then(hailMary)
		)
	);

	it.effect("is searched for again when you ask", () =>
		story(
			fromLaptop,
			given(
				hailMary,
				wanted,
				new SearchStarted({ search: 1 }),
				new SearchFailed({ reason: "Prowlarr did not answer" })
			),
			when(new SearchAgain({ work: hailMary.id })),
			then(hailMary, new SearchStarted({ search: 2 })),
			call(Indexer.search, book),
			succeed(Indexer.search, { releases: [] }),
			then(hailMary, new ReleasesOffered({ releases: [] }))
		)
	);

	it.effect("takes no answer to an earlier search", () =>
		story(
			given(
				hailMary,
				wanted,
				new SearchStarted({ search: 1 }),
				new SearchStarted({ search: 2 })
			),
			when(
				new OfferReleases({
					work: hailMary.id,
					search: 1,
					releases: [audiobook],
				})
			),
			then(hailMary)
		)
	);

	it.effect("takes no answer once it is withdrawn", () =>
		story(
			given(
				hailMary,
				wanted,
				new SearchStarted({ search: 1 }),
				new WantWithdrawn()
			),
			when(
				new RecordSearchFailed({
					work: hailMary.id,
					search: 1,
					reason: "Prowlarr did not answer",
				})
			),
			then(hailMary)
		)
	);

	it.effect("is withdrawn", () =>
		story(
			fromLaptop,
			given(hailMary, wanted, new SearchStarted({ search: 1 })),
			when(new WithdrawWant({ work: hailMary.id })),
			then(hailMary, new WantWithdrawn()),
			view(Wanted, SHELF, ({ wants }) => {
				assert.deepStrictEqual(wants, {});
			})
		)
	);

	it.effect("is not withdrawn, or searched for, when it is not wanted", () =>
		story(
			fromLaptop,
			when(new WithdrawWant({ work: hailMary.id })),
			rejected(new NotWanted()),
			when(new SearchAgain({ work: hailMary.id })),
			rejected(new NotWanted())
		)
	);
});

const piranesi = Want.ref("w-piranesi");

const piranesiWork = Work.ref("w-piranesi");

const translation: Release = {
	...audiobook,
	id: "https://tracker.example/t/2",
	title: "Piranesi - Susanna Clarke [EPUB]",
	kind: "text",
	bytes: 1_204_331,
};

const deskEntry = {
	at: NEW_YEAR,
	note: "",
	offers: [],
	grabbed: [],
	format: "both",
	shelved: [],
} as const;

describe("a book you want by its title or its author alone", () => {
	for (const asked of [
		{ title: "Piranesi", author: "" },
		{ title: "", author: "Susanna Clarke" },
	]) {
		it.effect(
			`is searched for and catalogued as ${asked.title || asked.author} alone, with nothing guessed`,
			() =>
				story(
					fromLaptop,
					when(
						new WantBook({
							work: piranesi.id,
							title: `  ${asked.title} `,
							author: ` ${asked.author}  `,
						})
					),
					then(
						piranesi,
						new BookWanted(asked),
						new SearchStarted({ search: 1 })
					),
					then(
						piranesiWork,
						new WorkCatalogued({ ...asked, shelfmark: null, description: null })
					),
					call(Indexer.search, asked),
					succeed(Indexer.search, { releases: [translation] }),
					then(piranesi, new ReleasesOffered({ releases: [translation] })),
					view(Wanted, SHELF, {
						wants: {
							"w-piranesi": {
								...asked,
								...deskEntry,
								state: "offered",
								offers: [translation],
							},
						},
						catalogue: {},
					}),
					when(new SearchAgain({ work: piranesi.id })),
					then(piranesi, new SearchStarted({ search: 2 })),
					call(Indexer.search, asked),
					succeed(Indexer.search, { releases: [] }),
					then(piranesi, new ReleasesOffered({ releases: [] }))
				)
		);
	}

	it.effect("is not wanted with neither a title nor an author", () =>
		story(
			fromLaptop,
			when(new WantBook({ work: piranesi.id, title: "  ", author: "\t" })),
			rejected(new EmptySearch()),
			then(piranesi),
			view(Wanted, SHELF, Story.none)
		)
	);

	it.effect(
		"is named as corrected, and searched for again by its corrected name",
		() =>
			story(
				fromLaptop,
				given(
					piranesi,
					new BookWanted({ title: "Piranesi", author: "" }),
					new SearchStarted({ search: 1 }),
					new ReleasesOffered({ releases: [translation] })
				),
				given(
					piranesiWork,
					new WorkCatalogued({
						title: "Piranesi",
						author: "",
						shelfmark: null,
						description: null,
					})
				),
				when(
					new CorrectTitle({
						work: piranesi.id,
						title: "Piranesi",
						author: "Susanna Clarke",
					})
				),
				then(
					piranesiWork,
					new TitleCorrected({ title: "Piranesi", author: "Susanna Clarke" })
				),
				then(
					piranesi,
					new WantNamed({ title: "Piranesi", author: "Susanna Clarke" })
				),
				view(Wanted, SHELF, {
					wants: {
						"w-piranesi": {
							...deskEntry,
							title: "Piranesi",
							author: "Susanna Clarke",
							state: "offered",
							offers: [translation],
						},
					},
					catalogue: {},
				}),
				when(
					new CorrectTitle({
						work: piranesi.id,
						title: "Piranesi",
						author: "Susanna Clarke",
					})
				),
				then(
					piranesiWork,
					new TitleCorrected({ title: "Piranesi", author: "Susanna Clarke" })
				),
				then(piranesi),
				when(new SearchAgain({ work: piranesi.id })),
				then(piranesi, new SearchStarted({ search: 2 })),
				call(Indexer.search, { title: "Piranesi", author: "Susanna Clarke" }),
				succeed(Indexer.search, { releases: [translation] }),
				then(piranesi, new ReleasesOffered({ releases: [translation] }))
			)
	);

	it.effect("is not named once it is withdrawn", () =>
		story(
			fromLaptop,
			given(
				piranesi,
				new BookWanted({ title: "Piranesi", author: "" }),
				new SearchStarted({ search: 1 }),
				new WantWithdrawn()
			),
			given(
				piranesiWork,
				new WorkCatalogued({
					title: "Piranesi",
					author: "",
					shelfmark: null,
					description: null,
				})
			),
			when(
				new CorrectTitle({
					work: piranesi.id,
					title: "Piranesi",
					author: "Susanna Clarke",
				})
			),
			then(
				piranesiWork,
				new TitleCorrected({ title: "Piranesi", author: "Susanna Clarke" })
			),
			then(piranesi)
		)
	);
});

describe("a book's first search", () => {
	it.effect(
		"is for the book as you asked for it, however it is catalogued",
		() =>
			story(
				fromLaptop,
				given(
					Work.ref("w-hailmary"),
					new WorkCatalogued({ ...book, shelfmark: null, description })
				),
				when(
					new WantBook({
						work: hailMary.id,
						title: "hail mary",
						author: "weir",
					})
				),
				then(
					hailMary,
					new BookWanted({ title: "hail mary", author: "weir" }),
					new SearchStarted({ search: 1 })
				),
				call(Metadata.describe, { title: "hail mary", author: "weir" }),
				succeed(Metadata.describe, { ...book, description }),
				then(Work.ref("w-hailmary")),
				call(Indexer.search, { title: "hail mary", author: "weir" }),
				succeed(Indexer.search, { releases: [] }),
				then(hailMary, new ReleasesOffered({ releases: [] }))
			)
	);
});

describe("repeating a search", () => {
	it.effect(
		"does not reuse a previous correction when a withdrawn id is wanted again",
		() =>
			story(
				fromLaptop,
				given(
					hailMary,
					wanted,
					new SearchStarted({ search: 1 }),
					new WantWithdrawn()
				),
				given(
					Work.ref("w-hailmary"),
					new WorkCatalogued({ ...book, shelfmark: null, description }),
					new TitleCorrected(book)
				),
				when(new WantBook({ work: hailMary.id, title: "", author: "Weir" })),
				then(
					hailMary,
					new BookWanted({ title: "", author: "Weir" }),
					new SearchStarted({ search: 2 })
				),
				then(Work.ref("w-hailmary")),
				call(Indexer.search, { title: "", author: "Weir" }),
				succeed(Indexer.search, { releases: [] }),
				then(hailMary, new ReleasesOffered({ releases: [] })),
				when(new SearchAgain({ work: hailMary.id })),
				then(hailMary, new SearchStarted({ search: 3 })),
				call(Indexer.search, { title: "", author: "Weir" }),
				succeed(Indexer.search, { releases: [] }),
				then(hailMary, new ReleasesOffered({ releases: [] }))
			)
	);

	it.effect(
		"keeps the typed words when only the catalogue completed them",
		() =>
			story(
				fromLaptop,
				given(
					hailMary,
					new BookWanted({ title: "hail mary", author: "weir" }),
					new SearchStarted({ search: 1 })
				),
				given(
					Work.ref("w-hailmary"),
					new WorkCatalogued({ ...book, shelfmark: null, description })
				),
				when(new SearchAgain({ work: hailMary.id })),
				then(hailMary, new SearchStarted({ search: 2 })),
				call(Indexer.search, { title: "hail mary", author: "weir" }),
				succeed(Indexer.search, { releases: [] }),
				then(hailMary, new ReleasesOffered({ releases: [] }))
			)
	);
});

describe("a book you wanted before wants took corrections", () => {
	it.effect(
		"keeps the original words when an older work has no stored names",
		() =>
			story(
				fromLaptop,
				given(hailMary, wanted, new SearchStarted({ search: 1 })),
				given(
					Work.ref("w-hailmary"),
					new WorkCatalogued({
						title: "",
						author: "",
						shelfmark: null,
						description: null,
					})
				),
				when(new SearchAgain({ work: hailMary.id })),
				then(hailMary, new SearchStarted({ search: 2 })),
				call(Indexer.search, book),
				succeed(Indexer.search, { releases: [] }),
				then(hailMary, new ReleasesOffered({ releases: [] }))
			)
	);

	it.effect("is searched for again by the title it was corrected to", () =>
		story(
			fromLaptop,
			given(
				hailMary,
				new BookWanted({ title: "hail mary", author: "weir" }),
				new SearchStarted({ search: 1 }),
				new ReleasesOffered({ releases: [] })
			),
			given(
				Work.ref("w-hailmary"),
				new WorkCatalogued({
					title: "Hail Mary",
					author: "weir",
					shelfmark: null,
					description: null,
				}),
				new TitleCorrected(book)
			),
			when(new SearchAgain({ work: hailMary.id })),
			then(hailMary, new SearchStarted({ search: 2 })),
			call(Indexer.search, book),
			succeed(Indexer.search, { releases: [audiobook] }),
			then(hailMary, new ReleasesOffered({ releases: [audiobook] }))
		)
	);
});

describe("an answer from the Indexer", () => {
	const partly = "Bookish did not answer. Showing what the rest found.";

	it.effect("retires the previous offers even if a retry fails", () =>
		story(
			fromLaptop,
			given(
				hailMary,
				wanted,
				new SearchStarted({ search: 1 }),
				new ReleasesOffered({ releases: [audiobook] })
			),
			when(new SearchAgain({ work: hailMary.id })),
			then(hailMary, new SearchStarted({ search: 2 })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.deepStrictEqual(wants["w-hailmary"]?.offers, []);
			}),
			call(Indexer.search, book),
			fail(Indexer.search, new IndexerFailed({ reason: "No answer" })),
			then(hailMary, new SearchFailed({ reason: "No answer" })),
			when(new GrabRelease({ work: hailMary.id, release: audiobook.id })),
			rejected(new ReleaseNotOffered())
		)
	);

	it.effect("keeps the note it came with, beside what it found", () =>
		story(
			fromLaptop,
			when(new WantBook({ work: hailMary.id, ...book })),
			then(hailMary, wanted, new SearchStarted({ search: 1 })),
			...described,
			call(Indexer.search, book),
			succeed(Indexer.search, { releases: [audiobook], note: partly }),
			then(
				hailMary,
				new ReleasesOffered({ releases: [audiobook], note: partly })
			),
			view(Wanted, SHELF, ({ wants }) => {
				assert.deepStrictEqual(wants["w-hailmary"], {
					...book,
					...deskEntry,
					state: "offered",
					note: partly,
					offers: [audiobook],
				});
			}),
			when(new SearchAgain({ work: hailMary.id })),
			then(hailMary, new SearchStarted({ search: 2 })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.strictEqual(wants["w-hailmary"]?.state, "searching");
				assert.strictEqual(wants["w-hailmary"]?.note, "");
			}),
			call(Indexer.search, book),
			succeed(Indexer.search, { releases: [audiobook], note: "" }),
			then(hailMary, new ReleasesOffered({ releases: [audiobook] })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.strictEqual(wants["w-hailmary"]?.note, "");
			})
		)
	);

	it.effect("to an earlier search is not taken, nor its note", () =>
		story(
			fromLaptop,
			given(
				hailMary,
				wanted,
				new SearchStarted({ search: 1 }),
				new ReleasesOffered({ releases: [] })
			),
			when(new SearchAgain({ work: hailMary.id })),
			then(hailMary, new SearchStarted({ search: 2 })),
			call(Indexer.search, book),
			when(new SearchAgain({ work: hailMary.id })),
			then(hailMary, new SearchStarted({ search: 3 })),
			succeed(Indexer.search, { releases: [audiobook], note: partly }),
			then(hailMary),
			call(Indexer.search, book),
			succeed(Indexer.search, { releases: [] }),
			then(hailMary, new ReleasesOffered({ releases: [] })),
			view(Wanted, SHELF, ({ wants }) => {
				assert.deepStrictEqual(wants["w-hailmary"], {
					...book,
					...deskEntry,
					state: "offered",
				});
			})
		)
	);
});
