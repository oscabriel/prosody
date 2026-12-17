import { describe, expect, it } from "@effect/vitest";
import type { WantedBook } from "@prosody/domain/Acquisition/Wanted.view";
import type { ShelfEntry } from "@prosody/domain/Library/Shelf.view";
import { shelfmarkOf } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Option } from "effect";

import { CatalogueMatch, matchCatalogueBook } from "../src/CatalogueMatch.ts";
import type { HubShared } from "../src/HubContract.ts";
import type { WantedState } from "../src/Model.ts";
import { hubSharedAs } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const SHELVED = WorkId.make("w-0000000000aa");

const WANTED = "w-0000000000bb";

const TITLE = "Dune Messiah";

const AUTHOR = "Frank Herbert";

const entry = (change: Partial<ShelfEntry> = {}): ShelfEntry => ({
	title: TITLE,
	author: AUTHOR,
	shelfmark: shelfmarkOf(AUTHOR, TITLE),
	text: false,
	audio: false,
	pages: false,
	...change,
});

const want = (change: Partial<WantedBook> = {}): WantedBook => ({
	title: TITLE,
	author: AUTHOR,
	at: 0,
	state: "offered",
	note: "",
	offers: [],
	grabbed: [],
	...change,
});

interface Standing {
	readonly shelf?: ShelfEntry;
	readonly wants?: Readonly<Record<string, WantedBook>>;
	readonly catalogue?: (typeof WantedState.Type)["catalogue"];
}

const hubWith = ({ shelf, wants = {}, catalogue = {} }: Standing): HubShared =>
	hubSharedAs(adminAda, {
		shelf: Option.some({
			works: shelf === undefined ? {} : { [SHELVED]: shelf },
			syncs: {},
			copies: {},
		}),
		wanted: Option.some({ wants, catalogue, grabs: {}, watches: {} }),
	});

const matched = (standing: Standing, title = TITLE, author = AUTHOR) =>
	matchCatalogueBook(hubWith(standing), title, author);

describe("a book the catalogue found", () => {
	it("is available when neither the shelf nor the desk has it", () => {
		expect(matched({})).toStrictEqual(CatalogueMatch.Available({ work: null }));
	});

	it("is available before the shelf and the desk have opened", () => {
		expect(
			matchCatalogueBook(hubSharedAs(adminAda), TITLE, AUTHOR)
		).toStrictEqual(CatalogueMatch.Available({ work: null }));
	});

	it("is on the shelf when both editions are", () => {
		expect(
			matched({ shelf: entry({ text: true, audio: true }) })
		).toStrictEqual(CatalogueMatch.OnShelfBoth({ work: SHELVED }));
	});

	it.each([
		["text", "audio"],
		["audio", "text"],
	] as const)(
		"with only its %s on the shelf lacks the %s",
		(owned, missing) => {
			expect(matched({ shelf: entry({ [owned]: true }) })).toStrictEqual(
				CatalogueMatch.OnShelfOne({ work: SHELVED, owned, missing })
			);
		}
	);

	it.each([
		["case and punctuation", "Dune: messiah!", "FRANK HERBERT"],
		["accents", "Duné Messiah", "Frànk Herbert"],
		["spacing", "  Dune   Messiah ", "Frank  Herbert"],
	])("is found on the shelf despite %s", (_label, title, author) => {
		expect(
			matched({ shelf: entry({ text: true, audio: true }) }, title, author)
		).toStrictEqual(CatalogueMatch.OnShelfBoth({ work: SHELVED }));
	});

	it("is not taken for another book, or for one by another author", () => {
		const shelf = entry({ text: true, audio: true });

		expect(matched({ shelf }, "Dune")).toStrictEqual(
			CatalogueMatch.Available({ work: null })
		);
		expect(matched({ shelf }, TITLE, "Brian Herbert")).toStrictEqual(
			CatalogueMatch.Available({ work: null })
		);
	});

	it("matches nothing when its names hold no letters", () => {
		const shelf = entry({ title: "…", author: "—", text: true });

		expect(matched({ shelf }, "!!!", "???")).toStrictEqual(
			CatalogueMatch.Available({ work: null })
		);
	});

	it("keeps the work it has on the shelf when neither edition is there", () => {
		expect(matched({ shelf: entry({ pages: true }) })).toStrictEqual(
			CatalogueMatch.Available({ work: SHELVED })
		);
	});
});

describe("a book already wanted", () => {
	const alreadyWanted = CatalogueMatch.AlreadyWanted({ work: WANTED });

	it("is matched by the name it was asked for", () => {
		expect(
			matched({ wants: { [WANTED]: want({ title: "dune messiah" }) } })
		).toStrictEqual(alreadyWanted);
	});

	it("is matched by the name it was catalogued under", () => {
		expect(
			matched({
				wants: { [WANTED]: want({ title: "dune 2", author: "herbert" }) },
				catalogue: {
					[WANTED]: {
						title: TITLE,
						author: AUTHOR,
						description: { year: 1969, openLibrary: null, recording: null },
					},
				},
			})
		).toStrictEqual(alreadyWanted);
	});

	it("is not matched when it was asked for by the title alone", () => {
		expect(
			matched({ wants: { [WANTED]: want({ author: "" }) } })
		).toStrictEqual(CatalogueMatch.Available({ work: null }));
	});

	it("is wanted while the edition the shelf lacks is still sought", () => {
		expect(
			matched({
				shelf: entry({ text: true }),
				wants: { [SHELVED]: want({ format: "both" }) },
			})
		).toStrictEqual(CatalogueMatch.AlreadyWanted({ work: SHELVED }));
		expect(
			matched({
				shelf: entry({ text: true }),
				wants: {
					[WANTED]: want({ title: "Dune 2", format: "both", holder: SHELVED }),
				},
			})
		).toStrictEqual(alreadyWanted);
	});

	it("offers the missing edition once the want is fulfilled", () => {
		expect(
			matched({
				shelf: entry({ text: true }),
				wants: { [WANTED]: want({ format: "text", holder: SHELVED }) },
			})
		).toStrictEqual(
			CatalogueMatch.OnShelfOne({
				work: SHELVED,
				owned: "text",
				missing: "audio",
			})
		);
	});

	it("follows a want to the shelf when the two are named differently", () => {
		expect(
			matched({
				shelf: entry({
					title: "Dune 2",
					shelfmark: shelfmarkOf(AUTHOR, "Dune 2"),
					text: true,
					audio: true,
				}),
				wants: { [WANTED]: want({ holder: SHELVED }) },
			})
		).toStrictEqual(CatalogueMatch.OnShelfBoth({ work: SHELVED }));
	});
});
