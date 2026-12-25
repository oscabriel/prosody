import { assert, describe, expect, it } from "@effect/vitest";
import {
	EmptySearch,
	WantBook as WantBookCommand,
} from "@prosody/domain/Acquisition/WantBook.command";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { SignedOut } from "@prosody/domain/Session.middleware";
import { Effect, Option } from "effect";
import { Command, Component, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { hubShared, hubUpdate } from "../src/Hub.ts";
import { HubKey, HubMessage, HubRequest } from "../src/HubContract.ts";
import type { HubModel, HubShared } from "../src/HubContract.ts";
import { DEFAULT_SHELF_UI } from "../src/Model.ts";
import type { ShelfUi } from "../src/Model.ts";
import { failureOf, WantBook, WantBookOutcome } from "../src/Prosody.ts";
import { Nav } from "../src/Route.ts";
import { ShelfPage, ShelfPageMessage } from "../src/Shelf.ts";
import {
	booksOf,
	chipsOf,
	isAvailable,
	keepingLabel,
	listedBooks,
	missingEditionOf,
	nightstandBooks,
	offlineNotice,
	readOf,
	rowStatusOf,
	sortBooks,
	statusOf,
	surnameOf,
} from "../src/ShelfBooks.ts";
import type { ShelfBook, ShelfSift } from "../src/ShelfBooks.ts";
import { FocusShelfSearch, INITIAL_SHELF_PAGE } from "../src/ShelfUpdate.ts";
import type { ShelfPageModel } from "../src/ShelfUpdate.ts";
import {
	SHELF_WANT_NOT_SENT,
	SHELF_WANT_OFFLINE,
	wantedOf,
} from "../src/ShelfWant.ts";
import { HideBrokenCover } from "../src/Ui.ts";
import { hubModelAs, RECEIPT } from "./Fixtures.ts";
import { adminAda, readerBea, signedInAs } from "./Readers.ts";

interface Named {
	readonly name: string;
}

interface Shelved extends HubShared {
	readonly shelfUi: ShelfUi;
}

const entry = (
	title: string,
	author: string,
	editions: ReadonlyArray<"text" | "audio" | "pages">
) => ({
	title,
	author,
	shelfmark: Shelfmark.make(`${author}/${title}`),
	text: editions.includes("text"),
	audio: editions.includes("audio"),
	pages: editions.includes("pages"),
});

const MB = 1_000_000;

const shelvedModel: HubModel = hubModelAs(adminAda, {
	copies: {
		"w-carl": {
			title: "Dungeon Crawler Carl",
			author: "Matt Dinniman",
			bytes: 248 * MB,
		},
		"w-earthsea": {
			title: "A Wizard of Earthsea",
			author: "Ursula K. Le Guin",
			bytes: 100 * MB,
		},
	},
	shelf: Option.some({
		works: {
			"w-carl": entry("Dungeon Crawler Carl", "Matt Dinniman", [
				"text",
				"audio",
			]),
			"w-syncing": entry("The Pragmatic Programmer", "Andy Hunt", [
				"text",
				"audio",
			]),
			"w-unsynced": entry("The Left Hand of Darkness", "Ursula K. Le Guin", [
				"text",
				"audio",
			]),
			"w-unpaired": entry("The Dispossessed", "Ursula K. Le Guin", [
				"text",
				"audio",
			]),
			"w-earthsea": entry("A Wizard of Earthsea", "Ursula K. Le Guin", [
				"text",
			]),
			"w-alice": entry("Alice in Wonderland", "Lewis Carroll", ["audio"]),
			"w-copying": entry("Piranesi", "Susanna Clarke", ["audio"]),
			"w-print": entry("A Broken Print", "Nobody", ["pages"]),
			"w-unmade": entry("Invisible Cities", "Italo Calvino", ["text"]),
			"w-empty": entry("Empty Folder", "Unknown", []),
			"w-mythical": entry("The Mythical Man-Month", "Frederick P. Brooks Jr.", [
				"pages",
			]),
		},
		syncs: {
			"w-carl": { state: "synced", note: "99% of sentences found" },
			"w-syncing": { state: "syncing", note: "aligning" },
			"w-unsynced": { state: "failed", note: "the aligner stopped" },
		},
		copies: {
			"w-earthsea": { state: "made", note: "12 chapters" },
			"w-alice": { state: "made", note: "12 chapters" },
			"w-copying": { state: "copying", note: "copying" },
			"w-print": { state: "failed", note: "pdftoppm exit code 1" },
			"w-mythical": { state: "made", note: "19 chapters" },
		},
	}),
	hasAnswered: true,
	error: Option.none(),
	nightstand: Option.some({
		works: {
			"w-carl": {
				stage: "reading",
				at: 3000,
				device: "studio",
				progress: null,
			},
			"w-alice": {
				stage: "reading",
				at: 5000,
				device: "phone",
				progress: null,
			},
			"w-earthsea": {
				stage: "finished",
				at: 1000,
				device: "phone",
				progress: null,
			},
			"w-mythical": {
				stage: "setAside",
				at: 2000,
				device: "laptop",
				progress: null,
			},
		},
	}),
});

const shelved: Shelved = {
	...hubShared(shelvedModel),
	shelfUi: DEFAULT_SHELF_UI,
};

const withUi = (model: Shelved, change: Partial<ShelfUi>): Shelved => ({
	...model,
	shelfUi: { ...model.shelfUi, ...change },
});

const offline: Shelved = { ...shelved, isOnline: false };

const siftOf = (model: Shelved): ShelfSift => ({
	isOnline: model.isOnline,
	shelfUi: model.shelfUi,
});

const ids = (books: ReadonlyArray<ShelfBook>) => books.map((book) => book.id);

const titles = (books: ReadonlyArray<ShelfBook>) =>
	books.map((book) => book.title);

const named = (model: Shelved, id: string): ShelfBook => {
	const found = booksOf(model).find((book) => book.id === id);

	if (found === undefined) {
		throw new TypeError(`No book ${id} on the shelf`);
	}

	return found;
};

const labelOf = (model: Shelved, id: string) =>
	Option.map(statusOf(named(model, id), model.isOnline), ({ text }) => text);

const toneOf = (id: string) =>
	Option.map(statusOf(named(shelved, id), true), ({ tone }) => tone);

const listed = (change: Partial<ShelfUi>) => {
	const model = withUi(shelved, change);

	return ids(listedBooks(siftOf(model), booksOf(model))).toSorted();
};

const names = (commands: ReadonlyArray<Named>) =>
	commands.map((command) => command.name);

const ALICE = WorkId.make("w-alice");

const shelfStory = (
	model: ShelfPageModel = INITIAL_SHELF_PAGE,
	hub: HubShared = shelved
) =>
	Effect.map(Story.make(ShelfPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]])
	);

describe("the books on the shelf", () => {
	it("stand in each of the nine states a work can be in", () => {
		const states = Object.fromEntries(
			booksOf(shelved).map(({ id, kind, state, opens }) => [
				id,
				`${kind} ${state} ${opens ? "opens" : "inert"}`,
			])
		);

		expect(states).toStrictEqual({
			"w-carl": "synced ready opens",
			"w-syncing": "synced syncing opens",
			"w-unsynced": "synced failed opens",
			"w-unpaired": "synced unpaired inert",
			"w-earthsea": "text ready opens",
			"w-alice": "audio ready opens",
			"w-copying": "audio copying inert",
			"w-print": "pages failed opens",
			"w-unmade": "text unmade inert",
			"w-empty": "none none inert",
			"w-mythical": "pages ready opens",
		});
	});

	it("say one thing about a book when there is something to say", () => {
		const said = Object.fromEntries(
			booksOf(shelved).map((book) => [
				book.id,
				Option.getOrElse(labelOf(shelved, book.id), () => ""),
			])
		);

		expect(said).toStrictEqual({
			"w-carl": "Kept",
			"w-syncing": "Syncing…",
			"w-unsynced": "Not synced",
			"w-unpaired": "Not paired",
			"w-earthsea": "Finished · Kept",
			"w-alice": "",
			"w-copying": "Copying…",
			"w-print": "Not copied",
			"w-unmade": "One edition",
			"w-empty": "No editions",
			"w-mythical": "",
		});
	});

	it("show a failure in the danger tone and a kept copy in the ok tone", () => {
		expect(toneOf("w-print")).toStrictEqual(Option.some("danger"));
		expect(toneOf("w-carl")).toStrictEqual(Option.some("ok"));
		expect(toneOf("w-syncing")).toStrictEqual(Option.some("muted"));
	});

	it("name a row by its kind unless its state says more", () => {
		expect(rowStatusOf(named(shelved, "w-carl"), true)).toStrictEqual({
			text: "Synced",
			tone: "muted",
		});
		expect(rowStatusOf(named(shelved, "w-earthsea"), true)).toStrictEqual({
			text: "Finished",
			tone: "ok",
		});
		expect(rowStatusOf(named(shelved, "w-print"), true)).toStrictEqual({
			text: "Not copied",
			tone: "danger",
		});
	});
});

describe("keeping a book on this device", () => {
	it("shows no percentage until the total is known", () => {
		expect(keepingLabel({ done: 0, of: 0 })).toBe("Keeping…");
		expect(keepingLabel({ done: 500, of: 0 })).toBe("Keeping…");
	});

	it("shows how far it has come once the total is known", () => {
		expect(keepingLabel({ done: 62, of: 100 })).toBe("Keeping · 62%");
		expect(keepingLabel({ done: 300, of: 100 })).toBe("Keeping · 100%");
	});

	it("is the one thing said about the book while it is being kept", () => {
		const keeping: Shelved = {
			...shelved,
			copying: Option.some({
				work: ALICE,
				title: "Alice in Wonderland",
				author: "Lewis Carroll",
				done: 0,
				of: 0,
				drops: 0,
				problem: null,
			}),
		};

		expect(labelOf(keeping, "w-alice")).toStrictEqual(Option.some("Keeping…"));
	});

	it("says nothing once keeping has failed", () => {
		const failed: Shelved = {
			...shelved,
			copying: Option.some({
				work: ALICE,
				title: "Alice in Wonderland",
				author: "Lewis Carroll",
				done: 10,
				of: 100,
				drops: 0,
				problem: "The connection failed",
			}),
		};

		expect(labelOf(failed, "w-alice")).toStrictEqual(Option.none());
	});
});

describe("sorting the shelf", () => {
	it("finds a surname at the end of a name, past a generation", () => {
		expect(surnameOf("Ursula K. Le Guin")).toBe("Guin");
		expect(surnameOf("Frederick P. Brooks Jr.")).toBe("Brooks");
		expect(surnameOf("James S. A. Corey")).toBe("Corey");
		expect(surnameOf("  Homer ")).toBe("Homer");
		expect(surnameOf("")).toBe("");
	});

	it("orders by surname, then the whole name, then the title", () => {
		expect(titles(sortBooks(booksOf(shelved), "author"))).toStrictEqual([
			"The Mythical Man-Month",
			"Invisible Cities",
			"Alice in Wonderland",
			"Piranesi",
			"Dungeon Crawler Carl",
			"A Wizard of Earthsea",
			"The Dispossessed",
			"The Left Hand of Darkness",
			"The Pragmatic Programmer",
			"A Broken Print",
			"Empty Folder",
		]);
	});

	it("orders by title", () => {
		expect(
			titles(sortBooks(booksOf(shelved), "title")).slice(0, 3)
		).toStrictEqual([
			"A Broken Print",
			"A Wizard of Earthsea",
			"Alice in Wonderland",
		]);
	});

	it("puts the most recently read first, then the rest by title", () => {
		expect(
			titles(sortBooks(booksOf(shelved), "recent")).slice(0, 5)
		).toStrictEqual([
			"Alice in Wonderland",
			"Dungeon Crawler Carl",
			"The Mythical Man-Month",
			"A Wizard of Earthsea",
			"A Broken Print",
		]);
	});
});

describe("filtering the shelf", () => {
	it("lists every work when nothing is asked", () => {
		expect(listed({})).toHaveLength(11);
	});

	it("keeps the books of one kind", () => {
		expect(listed({ filter: "synced" })).toStrictEqual([
			"w-carl",
			"w-syncing",
			"w-unpaired",
			"w-unsynced",
		]);
		expect(listed({ filter: "text" })).toStrictEqual([
			"w-earthsea",
			"w-unmade",
		]);
		expect(listed({ filter: "audio" })).toStrictEqual(["w-alice", "w-copying"]);
		expect(listed({ filter: "pages" })).toStrictEqual([
			"w-mythical",
			"w-print",
		]);
	});

	it("keeps the books kept on this device, finished, or needing attention", () => {
		expect(listed({ filter: "kept" })).toStrictEqual(["w-carl", "w-earthsea"]);
		expect(listed({ filter: "finished" })).toStrictEqual(["w-earthsea"]);
		expect(listed({ filter: "attention" })).toStrictEqual([
			"w-copying",
			"w-print",
			"w-syncing",
			"w-unsynced",
		]);
	});

	it("searches titles and authors without minding case", () => {
		expect(listed({ query: "  le guin " })).toStrictEqual([
			"w-earthsea",
			"w-unpaired",
			"w-unsynced",
		]);
		expect(listed({ query: "WONDER" })).toStrictEqual(["w-alice"]);
		expect(listed({ query: "le guin", filter: "text" })).toStrictEqual([
			"w-earthsea",
		]);
		expect(listed({ query: "no such book" })).toStrictEqual([]);
	});

	it("puts the kept total on its chip, and offers attention only when needed", () => {
		const chips = chipsOf(booksOf(shelved), "all").map(({ label }) => label);

		expect(chips).toStrictEqual([
			"All",
			"Synced",
			"Text",
			"Audio",
			"Pages",
			"On this device · 2 (348 MB)",
			"Finished",
			"Needs attention · 4",
		]);

		const calm = booksOf({ ...shelved, copies: {} }).filter(
			(book) => book.state === "ready"
		);

		expect(chipsOf(calm, "all").map(({ label }) => label)).toStrictEqual([
			"All",
			"Synced",
			"Text",
			"Audio",
			"Pages",
			"On this device",
			"Finished",
		]);
	});
});

describe("the nightstand", () => {
	it("holds the books being read, the latest first", () => {
		expect(
			ids(nightstandBooks(siftOf(shelved), booksOf(shelved)))
		).toStrictEqual(["w-alice", "w-carl"]);
	});

	const reading: Shelved = {
		...shelved,
		nightstand: Option.some({
			works: {
				"w-carl": {
					stage: "reading",
					at: 3000,
					device: "studio",
					progress: 0.418,
				},
				"w-alice": {
					stage: "reading",
					at: 5000,
					device: "phone",
					progress: 0.002,
				},
				"w-earthsea": {
					stage: "finished",
					at: 1000,
					device: "phone",
					progress: 0.97,
				},
			},
		}),
	};

	it("knows how far through a book being read its last place was", () => {
		expect(readOf(named(reading, "w-carl"))).toStrictEqual(Option.some(42));
		expect(readOf(named(reading, "w-alice"))).toStrictEqual(Option.some(1));
		expect(readOf(named(reading, "w-earthsea"))).toStrictEqual(Option.none());
		expect(readOf(named(shelved, "w-carl"))).toStrictEqual(Option.none());
	});

	it("says how far on a kept book's row, where the kept mark stands apart", () => {
		expect(rowStatusOf(named(reading, "w-carl"), true)).toStrictEqual({
			text: "42% read",
			tone: "muted",
		});
		expect(rowStatusOf(named(reading, "w-alice"), true)).toStrictEqual({
			text: "1% read",
			tone: "muted",
		});
	});

	it("says how far beside whether the book is kept", () => {
		expect(labelOf(reading, "w-carl")).toStrictEqual(
			Option.some("42% read · Kept")
		);
		expect(labelOf(reading, "w-alice")).toStrictEqual(Option.some("1% read"));
		expect(labelOf(reading, "w-earthsea")).toStrictEqual(
			Option.some("Finished · Kept")
		);
	});

	it("steps aside for a search or a filter", () => {
		const searching = withUi(shelved, { query: "carl" });
		const filtering = withUi(shelved, { filter: "audio" });

		expect(
			nightstandBooks(siftOf(searching), booksOf(searching))
		).toStrictEqual([]);
		expect(
			nightstandBooks(siftOf(filtering), booksOf(filtering))
		).toStrictEqual([]);
	});
});

describe("the shelf offline", () => {
	it("lists only the books kept on this device", () => {
		expect(
			ids(listedBooks(siftOf(offline), booksOf(offline))).toSorted()
		).toStrictEqual(["w-carl", "w-earthsea"]);
		expect(
			ids(nightstandBooks(siftOf(offline), booksOf(offline)))
		).toStrictEqual(["w-carl"]);
	});

	it("lists every title when asked, the others out of reach", () => {
		const all = withUi(offline, { showAllOffline: true });

		expect(listedBooks(siftOf(all), booksOf(all))).toHaveLength(11);
		expect(labelOf(all, "w-alice")).toStrictEqual(
			Option.some("Not on this device")
		);
		expect(isAvailable(named(all, "w-alice"), false)).toBeFalsy();
		expect(isAvailable(named(all, "w-carl"), false)).toBeTruthy();
		expect(isAvailable(named(all, "w-alice"), true)).toBeTruthy();
	});

	it("falls back on the kept copies when the shelf was never fetched", () => {
		const unreached: Shelved = { ...offline, shelf: Option.none() };
		const books = booksOf(unreached);

		expect(ids(books).toSorted()).toStrictEqual(["w-carl", "w-earthsea"]);
		expect(books.every((book) => book.opens)).toBeTruthy();
		expect(named(unreached, "w-carl").stage).toBe("reading");
	});

	it("stops saying it shows only the kept books once it shows them all", () => {
		expect(offlineNotice(booksOf(offline), true)).toBe(
			"Offline — 2 books kept on this device (348 MB). Your place is kept locally and sent when you are back."
		);
	});

	it("says how many books are kept and how much room they take", () => {
		expect(offlineNotice(booksOf(offline), false)).toBe(
			"Offline — showing 2 books kept on this device (348 MB). Your place is kept locally and sent when you are back."
		);
		expect(offlineNotice(booksOf({ ...offline, copies: {} }), false)).toBe(
			"Offline — no books are kept on this device. Your place is kept locally and sent when you are back."
		);
	});
});

describe("the shelf's controls", () => {
	it.effect("search as you type, and clear back to the search field", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory();

			s.send(
				ShelfPageMessage.ChangedShelfQuery({ value: "carl" })
			).expectNone();

			assert.strictEqual(s.model.query, "carl");

			s.send(ShelfPageMessage.ClearedShelfQuery()).expectExact(
				FocusShelfSearch
			);

			assert.strictEqual(s.model.query, "");

			s.resolve(FocusShelfSearch, Component.noop);
		})
	);

	it.effect("go to the search field on its shortcut", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory();

			s.send(ShelfPageMessage.PressedSearchShortcut())
				.expectExact(FocusShelfSearch)
				.resolve(FocusShelfSearch, Component.noop);
		})
	);

	it.effect("clear the search and the filter together", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory({
				...INITIAL_SHELF_PAGE,
				query: "carl",
				filter: "audio",
				sort: "title",
			});

			s.send(ShelfPageMessage.ClearedShelfFilters())
				.expectExact(FocusShelfSearch)
				.resolve(FocusShelfSearch, Component.noop);

			assert.deepStrictEqual(s.model, { ...INITIAL_SHELF_PAGE, sort: "title" });
		})
	);

	it.effect("sort and filter", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory();

			s.send(ShelfPageMessage.ChangedShelfSort({ sort: "author" })).send(
				ShelfPageMessage.SelectedShelfFilter({ filter: "kept" })
			);

			assert.strictEqual(s.model.sort, "author");
			assert.strictEqual(s.model.filter, "kept");
		})
	);

	it.effect("remember the grid or the list on this device", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory();

			s.send(ShelfPageMessage.SelectedShelfLayout({ layout: "list" })).sent(
				HubKey,
				HubRequest.ChangedShelfLayout({ layout: "list" })
			);

			const { model, commands } = hubUpdate(
				shelvedModel,
				HubMessage.ChangedShelfLayout({ layout: "list" }),
				[]
			);

			assert.strictEqual(model.shelfLayout, "list");
			assert.deepStrictEqual(names(commands), ["SaveShelfLayout"]);
		})
	);

	it.effect("show every title offline, and only the kept ones again", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(INITIAL_SHELF_PAGE, offline);

			s.send(ShelfPageMessage.ToggledOfflineAll());

			assert.isTrue(s.model.showAllOffline);

			s.send(ShelfPageMessage.ToggledOfflineAll());

			assert.isFalse(s.model.showAllOffline);
		})
	);

	it.effect("show the kept ones first again after the connection returns", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(INITIAL_SHELF_PAGE, offline);

			s.send(ShelfPageMessage.ToggledOfflineAll()).shared(HubKey, shelved);

			assert.isFalse(s.model.showAllOffline);

			const back = hubUpdate(
				{ ...shelvedModel, isOnline: false },
				HubMessage.WentOnline(),
				[]
			);

			assert.isTrue(back.model.isOnline);
			assert.deepStrictEqual(names(back.commands), ["FetchMe"]);
		})
	);
});

const EARTHSEA = WorkId.make("w-earthsea");

const toast = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

const wantEarthsea = ShelfPageMessage.ClickedWantMissing({
	work: EARTHSEA,
	edition: "audio",
});

const earthseaWant = WantBook.make({
	input: {
		work: EARTHSEA,
		title: "A Wizard of Earthsea",
		author: "Ursula K. Le Guin",
		format: "audio",
	},
});

const succeeded = WantBookOutcome.Succeeded({
	commandId: "s:1",
	reply: undefined,
	receipt: RECEIPT,
});

const answered = (outcome: typeof WantBookOutcome.Type) =>
	ShelfPageMessage.AnsweredShelfWant({
		work: EARTHSEA,
		edition: "audio",
		title: "A Wizard of Earthsea",
		outcome,
	});

const wantingEarthsea: ShelfPageModel = {
	...INITIAL_SHELF_PAGE,
	wanting: Option.some(EARTHSEA),
};

describe("the edition a shelved work is missing", () => {
	it("is the audio beside text alone, and the text beside audio alone", () => {
		expect(missingEditionOf({ text: true, audio: false })).toStrictEqual(
			Option.some("audio")
		);
		expect(missingEditionOf({ text: false, audio: true })).toStrictEqual(
			Option.some("text")
		);
	});

	it("is nothing for a pair, or for a work with neither", () => {
		expect(missingEditionOf({ text: true, audio: true })).toStrictEqual(
			Option.none()
		);
		expect(missingEditionOf({ text: false, audio: false })).toStrictEqual(
			Option.none()
		);
	});

	it("does not count the pages as the text", () => {
		expect(
			missingEditionOf(entry("The Odyssey", "Homer", ["pages", "audio"]))
		).toStrictEqual(Option.some("text"));
		expect(
			missingEditionOf(entry("The Odyssey", "Homer", ["pages"]))
		).toStrictEqual(Option.none());
	});

	it("stands on each book on the shelf", () => {
		const missing = Object.fromEntries(
			booksOf(shelved).map((book) => [
				book.id,
				Option.getOrElse(book.missing, () => "-"),
			])
		);

		expect(missing).toStrictEqual({
			"w-carl": "-",
			"w-syncing": "-",
			"w-unsynced": "-",
			"w-unpaired": "-",
			"w-earthsea": "audio",
			"w-alice": "text",
			"w-copying": "text",
			"w-print": "-",
			"w-unmade": "audio",
			"w-empty": "-",
			"w-mythical": "-",
		});
	});

	it("is unknown while only the kept copies stand in for the shelf", () => {
		const unreached: Shelved = { ...offline, shelf: Option.none() };

		expect(
			booksOf(unreached).every((book) => Option.isNone(book.missing))
		).toBeTruthy();
	});
});

describe("wanting the missing edition from the shelf", () => {
	it.effect(
		"wants the work by its own id and names, then goes to the desk",
		() =>
			Effect.gen(function* () {
				const s = yield* shelfStory();

				s.send(wantEarthsea).expectExact(earthseaWant);

				assert.deepStrictEqual(s.model.wanting, Option.some(EARTHSEA));

				s.resolve(WantBook, succeeded)
					.expectExact(Nav.Desk.push().pipe(Command.asNoop))
					.sent(
						HubKey,
						toast(
							"The audiobook of “A Wizard of Earthsea” is on your Wants list"
						)
					)
					.resolve(Router.Push, "navigated");

				assert.deepStrictEqual(s.model.wanting, Option.none());
			})
	);

	it.effect("asks for the text of a work that has only its audio", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory();

			s.send(
				ShelfPageMessage.ClickedWantMissing({ work: ALICE, edition: "text" })
			).expectExact(
				WantBook.make({
					input: {
						work: ALICE,
						title: "Alice in Wonderland",
						author: "Lewis Carroll",
						format: "text",
					},
				})
			);

			s.resolve(WantBook, succeeded)
				.expectExact(Nav.Desk.push().pipe(Command.asNoop))
				.sent(HubKey, toast(wantedOf("text", "Alice in Wonderland")))
				.resolve(Router.Push, "navigated");
		})
	);

	it.effect("sends nothing while offline, and says so", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(INITIAL_SHELF_PAGE, offline);

			s.send(wantEarthsea).expectNone().sent(HubKey, toast(SHELF_WANT_OFFLINE));

			assert.deepStrictEqual(s.model.wanting, Option.none());
		})
	);

	it.effect("sends nothing for a reader who is not an admin", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(
				INITIAL_SHELF_PAGE,
				hubShared(hubModelAs(readerBea, { shelf: shelvedModel.shelf }))
			);

			s.send(wantEarthsea).expectNone();

			assert.deepStrictEqual(s.model, INITIAL_SHELF_PAGE);
		})
	);

	it.effect("sends one want at a time", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(wantingEarthsea);

			s.send(wantEarthsea)
				.expectNone()
				.send(
					ShelfPageMessage.ClickedWantMissing({ work: ALICE, edition: "text" })
				)
				.expectNone();
		})
	);

	it.effect("sends nothing once the edition has reached the shelf", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory();

			s.send(
				ShelfPageMessage.ClickedWantMissing({
					work: WorkId.make("w-carl"),
					edition: "audio",
				})
			).expectNone();
			s.send(
				ShelfPageMessage.ClickedWantMissing({
					work: EARTHSEA,
					edition: "text",
				})
			).expectNone();
		})
	);

	it.effect("stays on the shelf and says why when the desk refuses", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(wantingEarthsea);

			s.send(
				answered(
					WantBookOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WantBookCommand).Rejected({
							rejection: new EmptySearch(),
						}),
					})
				)
			)
				.expectNone()
				.sent(
					HubKey,
					toast("Not sent: the book has no title or author to search by.")
				);

			assert.deepStrictEqual(s.model.wanting, Option.none());
		})
	);

	it.effect("asks who is signed in when the session is gone", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(wantingEarthsea);

			s.send(
				answered(
					WantBookOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WantBookCommand).Denied({
							error: new SignedOut(),
						}),
					})
				)
			)
				.expectNone()
				.sent(HubKey, toast(SHELF_WANT_NOT_SENT))
				.sent(HubKey, HubRequest.RequestedRecheck());
		})
	);

	it.effect("reports a lost connection when the model cannot be reached", () =>
		Effect.gen(function* () {
			const s = yield* shelfStory(wantingEarthsea);

			s.send(
				answered(
					WantBookOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WantBookCommand).Unknown(),
					})
				)
			)
				.expectNone()
				.sent(HubKey, toast(SHELF_WANT_NOT_SENT))
				.sent(HubKey, HubRequest.LostConnection());

			assert.deepStrictEqual(s.model.wanting, Option.none());
		})
	);
});

const wantButton = (name: string) =>
	HtmlLocator.role("button", { name: `Want ${name}` });

const coverless = (change: Partial<HubModel> = {}): HubShared =>
	hubShared(
		hubModelAs(adminAda, {
			hasAnswered: true,
			shelf: Option.some({
				works: {
					"w-earthsea": entry("A Wizard of Earthsea", "Ursula K. Le Guin", [
						"text",
					]),
					"w-alice": entry("Alice in Wonderland", "Lewis Carroll", ["audio"]),
					"w-unpaired": entry("The Dispossessed", "Ursula K. Le Guin", [
						"text",
						"audio",
					]),
					"w-odyssey": entry("The Odyssey", "Homer", ["pages"]),
				},
				syncs: {},
				copies: {},
			}),
			...change,
		})
	);

const shelfScene = (hub: HubShared, model = INITIAL_SHELF_PAGE) =>
	Effect.map(HtmlScene.make(ShelfPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]])
	);

describe("the want buttons on the shelf", () => {
	it.effect("offer an admin the missing edition of each card", () =>
		Effect.gen(function* () {
			const s = yield* shelfScene(coverless());

			s.expect(wantButton("audiobook for A Wizard of Earthsea"))
				.toHaveAttributes({ type: "button", class: "book-want" })
				.expect(wantButton("ebook for Alice in Wonderland"))
				.toExist()
				.expect(Locator.className("book-want"))
				.toHaveCount(2);
		})
	);

	it.effect("stand beside each row in the list layout", () =>
		Effect.gen(function* () {
			const s = yield* shelfScene(coverless({ shelfLayout: "list" }));

			s.expect(Locator.className("book-list"))
				.toExist()
				.expect(wantButton("audiobook for A Wizard of Earthsea"))
				.toExist()
				.expect(wantButton("ebook for Alice in Wonderland"))
				.toExist()
				.expect(Locator.className("book-want"))
				.toHaveCount(2);
		})
	);

	it.effect("send the want for the book they stand on", () =>
		Effect.gen(function* () {
			const s = yield* shelfScene(coverless());

			s.click(wantButton("audiobook for A Wizard of Earthsea")).expectExact(
				earthseaWant
			);

			s.resolve(WantBook, succeeded)
				.expectExact(Nav.Desk.push().pipe(Command.asNoop))
				.sent(HubKey, toast(wantedOf("audio", "A Wizard of Earthsea")))
				.resolve(Router.Push, "navigated");
		})
	);

	it.effect("show which want is on its way", () =>
		Effect.gen(function* () {
			const s = yield* shelfScene(coverless(), wantingEarthsea);

			s.expect(wantButton("audiobook for A Wizard of Earthsea"))
				.toBeAbsent()
				.expect(
					HtmlLocator.role("button", {
						name: "Wanting audiobook… for A Wizard of Earthsea",
					})
				)
				.toHaveAttributes({ "aria-busy": "true" })
				.expect(
					HtmlLocator.role("button", {
						name: "Wanting audiobook… for A Wizard of Earthsea",
					})
				)
				.toHaveAttribute("disabled")
				.expect(wantButton("ebook for Alice in Wonderland"))
				.toHaveAttribute("disabled");
		})
	);

	it.effect("are not offered to a reader who is not an admin", () =>
		Effect.gen(function* () {
			const { shelf } = coverless();

			const s = yield* shelfScene(
				hubShared(hubModelAs(readerBea, { shelf, hasAnswered: true }))
			);

			s.expect(Locator.className("book-want")).toBeAbsent();
		})
	);

	it.effect("are not offered offline", () =>
		Effect.gen(function* () {
			const s = yield* shelfScene(coverless({ isOnline: false }), {
				...INITIAL_SHELF_PAGE,
				showAllOffline: true,
			});

			s.expect(Locator.className("book-want")).toBeAbsent();
		})
	);
});

const readable = (change: Partial<HubModel> = {}): HubShared =>
	coverless({
		shelf: Option.some({
			works: {
				"w-alice": entry("Alice in Wonderland", "Lewis Carroll", ["audio"]),
			},
			syncs: {},
			copies: { "w-alice": { state: "made", note: "12 chapters" } },
		}),
		...change,
	});

const opens = (name: string) =>
	Locator.and(Locator.className(name), Locator.attr("href", "/read/w-alice"));

describe("the authors on the shelf", () => {
	const author = HtmlLocator.role("link", { name: "Lewis Carroll" });

	const href = "/desk/author?name=Lewis+Carroll";

	it.effect("link an admin to their page, beside the link to the book", () =>
		Effect.gen(function* () {
			const s = yield* shelfScene(readable());

			s.expectMount(HideBrokenCover())
				.expect(author)
				.toHaveAttributes({ href })
				.expect(opens("book-card-link"))
				.toExist()
				.expect(Locator.inside(opens("book-card-link"), author))
				.toBeAbsent();
		})
	);

	it.effect("link from a row without standing inside its link", () =>
		Effect.gen(function* () {
			const s = yield* shelfScene(readable({ shelfLayout: "list" }));

			s.expectMount(HideBrokenCover())
				.expect(author)
				.toHaveAttributes({ href })
				.expect(opens("book-row-open"))
				.toExist()
				.expect(Locator.inside(opens("book-row-open"), author))
				.toBeAbsent()
				.expect(Locator.className("book-row-link"))
				.toBeAbsent();
		})
	);

	it.effect.each([
		["an admin offline", readable({ isOnline: false })],
		["a reader", readable(signedInAs(readerBea))],
	] as const)("stay words for %s", ([, hub]) =>
		Effect.gen(function* () {
			const s = yield* shelfScene(hub, {
				...INITIAL_SHELF_PAGE,
				showAllOffline: true,
			});

			s.expectMount(HideBrokenCover())
				.expect(author)
				.toBeAbsent()
				.expect(Locator.text("Lewis Carroll"))
				.toExist();
		})
	);
});
