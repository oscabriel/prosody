import * as DomainFoldkit from "@alchemy.run/domain/Foldkit";
import { describe, expect, it } from "@effect/vitest";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Option, Schema } from "effect";
import { Scene } from "foldkit";

import {
	Appearance,
	DEFAULT_APPEARANCE,
	effectiveTheme,
	nextToggleTheme,
} from "../src/Appearance.ts";
import { isDockTucked, offersBackToAudio } from "../src/Listening.ts";
import { update, view } from "../src/Main.ts";
import {
	Book,
	DEFAULT_DESK_UI,
	DEFAULT_SHELF_UI,
	Message,
	Model,
	Section,
} from "../src/Model.ts";
import type { Room, RoomKey } from "../src/Model.ts";
import { returnPillOf } from "../src/Room.ts";
import { searchBook, sentencesIn } from "../src/RoomSearch.ts";
import { AppRoute } from "../src/Route.ts";
import { roomOf } from "../src/Steps.ts";
import { forcedIn } from "../src/Theme.ts";
import { adminAda, signedInAs } from "./Readers.ts";

const at = (path: string, span: string) => Sentence.make(`${path}#${span}`);

const sections = [
	{ path: "ch1.xhtml", title: "Chapter 1", sentences: 2 },
	{ path: "ch2.xhtml", title: "Chapter 2", sentences: 2 },
	{ path: "ch3.xhtml", title: "Chapter 3", sentences: 1 },
];

const textContents = {
	audio: null,
	sections,
	chapters: [],
	cover: null,
	pictures: [],
	headings: [],
};

const pairContents = { ...textContents, audio: "pair.m4b" };

const pairTimeline: Timeline = [
	{ sentence: at("ch1.xhtml", "ps-1"), state: "aligned", start: 10, end: 14 },
	{ sentence: at("ch1.xhtml", "ps-2"), state: "aligned", start: 14, end: 20 },
	{ sentence: at("ch2.xhtml", "ps-1"), state: "aligned", start: 25, end: 30 },
	{ sentence: at("ch2.xhtml", "ps-2"), state: "aligned", start: 30, end: 40 },
	{ sentence: at("ch3.xhtml", "ps-1"), state: "aligned", start: 40, end: 45 },
];

const CH1 =
	'<h1>Chapter One</h1><p><span id="ps-1">The <em>Whale</em> rose &amp; fell.</span> <span id="ps-2">Ishmael watched the sea.</span></p>';

const CH2 =
	'<p><span id="ps-1">A <span class="x">quiet</span> morning.</span><span id="ps-2">The whale was gone&#8212;for now.</span></p>';

const CH3 = '<p><span id="ps-1">Call it the end.</span></p>';

const fetched = {
	"ch1.xhtml": Section.Fetched({ html: CH1 }),
	"ch2.xhtml": Section.Fetched({ html: CH2 }),
	"ch3.xhtml": Section.Fetched({ html: CH3 }),
};

const base = Model.make({
	route: AppRoute.Room({ work: "w-moby" }),
	commandIds: DomainFoldkit.CommandIds.make({ session: "s", sent: 0 }),
	isOnline: true,
	places: {},
	copies: {},
	copying: Option.none(),
	shelf: Option.none(),
	hasAnswered: false,
	error: Option.none(),
	nightstand: Option.none(),
	room: Option.none(),
	wanted: Option.none(),
	desk: {
		title: "",
		author: "",
		correcting: Option.none(),
		problem: Option.none(),
	},
	appearance: DEFAULT_APPEARANCE,
	systemDark: false,
	toast: Option.none(),
	confirm: Option.none(),
	announcement: "",
	shelfUi: DEFAULT_SHELF_UI,
	deskUi: DEFAULT_DESK_UI,
	...signedInAs(adminAda),
});

const roomWith = (
	contents: Contents,
	timeline: Timeline,
	room: Partial<Room>
): Model =>
	Model.make({
		...base,
		room: Option.some({
			...roomOf("w-moby", false, 1),
			book: Book.Open({ contents, timeline }),
			sections: fetched,
			sentence: Option.some(at("ch1.xhtml", "ps-1")),
			time: 10,
			knowsPlace: true,
			kept: Option.some({
				sentence: at("ch1.xhtml", "ps-1"),
				time: null,
				page: null,
				progress: null,
				at: 1000,
			}),
			pageCount: 3,
			...room,
		}),
	});

const inText = (room: Partial<Room> = {}) => roomWith(textContents, [], room);

const inPair = (room: Partial<Room> = {}) =>
	roomWith(pairContents, pairTimeline, room);

const roomIn = (model: Model): Room => Option.getOrThrow(model.room);

const names = (commands: ReadonlyArray<{ readonly name: string }>) =>
	commands.map((command) => command.name);

const turn = (model: Model, by: number) =>
	update(model, Message.TurnedTextPage({ by }));

const press = (model: Model, key: RoomKey) =>
	update(model, Message.PressedRoomKey({ key }));

const scrolling = (model: Model): Model =>
	Model.make({
		...model,
		appearance: { ...model.appearance, readingMode: "scroll" },
	});

describe("an appearance saved before pages and sepia", () => {
	const AppearanceJson = Schema.fromJsonString(Appearance);

	it("keeps what was saved and takes the new settings at their defaults", () => {
		const saved = JSON.stringify({
			theme: "dark",
			size: 110,
			leading: "1.8",
			measure: "52ch",
			focusDim: false,
			pageFit: "width",
			pageTone: "original",
		});

		expect(Schema.decodeSync(AppearanceJson)(saved)).toStrictEqual({
			theme: "dark",
			size: 110,
			leading: "1.8",
			measure: "52ch",
			focusDim: false,
			pageFit: "width",
			pageTone: "original",
			readingMode: "pages",
			font: "serif",
			align: "left",
		});
	});

	it("reads pages, a serif face and a ragged edge by default", () => {
		expect(DEFAULT_APPEARANCE.readingMode).toBe("pages");
		expect(DEFAULT_APPEARANCE.font).toBe("serif");
		expect(DEFAULT_APPEARANCE.align).toBe("left");
	});

	it("keeps a sepia theme, painted before the app starts", () => {
		const sepia: Appearance = { ...DEFAULT_APPEARANCE, theme: "sepia" };
		const encoded = Schema.encodeSync(AppearanceJson)(sepia);

		expect(Schema.decodeSync(AppearanceJson)(encoded)).toStrictEqual(sepia);
		expect(forcedIn(encoded)).toBe("sepia");
		expect(effectiveTheme("sepia", true)).toBe("sepia");
		expect(nextToggleTheme("sepia", false)).toBe("dark");
		expect(nextToggleTheme("dark", false)).toBe("light");
	});
});

describe("turning the pages of a text", () => {
	it("turns within a chapter without fetching anything", () => {
		const { model, commands } = turn(inText(), 1);

		expect(roomIn(model).pageIndex).toBe(1);
		expect(roomIn(model).shown).toBe(0);
		expect(commands ?? []).toStrictEqual([]);
	});

	it("turns from the last page onto the first page of the next chapter", () => {
		const { model } = turn(inText({ pageIndex: 2 }), 1);

		expect(roomIn(model).shown).toBe(1);
		expect(roomIn(model).pageIndex).toBe(0);
		expect(roomIn(model).landAt).toBe("start");
	});

	it("turns back from the first page onto the last page of the chapter before", () => {
		const back = turn(inText({ shown: 1, pageIndex: 0, pageCount: 4 }), -1);

		expect(roomIn(back.model).shown).toBe(0);
		expect(roomIn(back.model).landAt).toBe("end");

		const { model } = update(
			back.model,
			Message.MeasuredPages({ count: 7, page: 6 })
		);

		expect(roomIn(model).pageIndex).toBe(6);
		expect(roomIn(model).pageCount).toBe(7);
		expect(roomIn(model).landAt).toBe("start");
	});

	it("goes no further than the first page or the last", () => {
		const first = inText();
		const last = inText({ shown: 2, pageIndex: 2 });

		expect(turn(first, -1).model).toStrictEqual(first);
		expect(turn(last, 1).model).toStrictEqual(last);
	});

	it("keeps the page it is on when the chapter is measured with fewer pages", () => {
		const { model } = update(
			inText({ pageIndex: 2 }),
			Message.CountedPages({ count: 2 })
		);

		expect(roomIn(model).pageIndex).toBe(1);
		expect(roomIn(model).pageCount).toBe(2);
	});

	it("turns with the arrow and page keys, but not while scrolling", () => {
		expect(roomIn(press(inText(), "ArrowRight").model).pageIndex).toBe(1);
		expect(roomIn(press(inText(), "PageDown").model).pageIndex).toBe(1);
		expect(
			roomIn(press(inText({ pageIndex: 1 }), "ArrowLeft").model).pageIndex
		).toBe(0);
		expect(
			roomIn(press(scrolling(inText()), "ArrowRight").model).pageIndex
		).toBe(0);
	});

	it("turns with the page keys in a pair, where the arrows skip the audio", () => {
		expect(roomIn(press(inPair(), "PageDown").model).pageIndex).toBe(1);

		const skipped = roomIn(press(inPair({ time: 20 }), "ArrowLeft").model);

		expect(skipped.time).toBe(5);
		expect(skipped.pageIndex).toBe(0);
	});
});

const playing = (room: Partial<Room> = {}) =>
	inPair({ isPlaying: true, isFollowing: true, ...room });

describe("following the voice from page to page", () => {
	it("lets go when you turn the page while it plays", () => {
		const { model } = turn(playing(), 1);

		expect(roomIn(model).isFollowing).toBeFalsy();
		expect(roomIn(model).pageIndex).toBe(1);
	});

	it("takes up following again when the voice is on the page you see", () => {
		const turned = turn(playing(), 1);
		const { model } = update(turned.model, Message.ResumedFollow());

		expect(roomIn(model).isFollowing).toBeTruthy();
	});

	it("does not follow a voice that is paused", () => {
		const { model } = update(
			inPair({ isFollowing: false }),
			Message.ResumedFollow()
		);

		expect(roomIn(model).isFollowing).toBeFalsy();
	});

	it("offers the way back in the dock while the voice is elsewhere", () => {
		const away = roomIn(turn(playing(), 1).model);

		expect(offersBackToAudio(away)).toBeTruthy();
		expect(offersBackToAudio(roomIn(playing()))).toBeFalsy();
		expect(
			offersBackToAudio(roomIn(inPair({ isFollowing: false })))
		).toBeFalsy();
	});

	it("floats no pill over the page while it plays", () => {
		expect(
			returnPillOf(roomIn(playing({ returnChapter: Option.some(0) })))
		).toStrictEqual(Option.none());
		expect(
			returnPillOf(roomIn(inPair({ returnChapter: Option.some(0) })))
		).toStrictEqual(Option.some(0));
	});

	it("goes back to the voice from the dock or with F", () => {
		const away = turn(playing(), 1).model;

		expect(
			roomIn(update(away, Message.ClickedBackToPlaying()).model).isFollowing
		).toBeTruthy();
		expect(roomIn(press(away, "F").model).isFollowing).toBeTruthy();
	});
});

describe("the dock while reading in silence", () => {
	it("tucks away with the chrome while paused", () => {
		const { model } = update(inPair(), Message.ToggledChrome());

		expect(isDockTucked(roomIn(model))).toBeTruthy();
		expect(isDockTucked(roomIn(inPair()))).toBeFalsy();
	});

	it("stays while the audio plays, so pause is a tap away", () => {
		expect(
			isDockTucked(roomIn(inPair({ isPlaying: true, chromeHidden: true })))
		).toBeFalsy();
	});
});

describe("searching a book", () => {
	const open = Message.OpenedPanel({ panel: "search", fromPlayerSheet: false });

	it("reads the sentences out of a section, nested markup and all", () => {
		expect(sentencesIn(CH1)).toStrictEqual([
			{ id: "ps-1", text: "The Whale rose & fell." },
			{ id: "ps-2", text: "Ishmael watched the sea." },
		]);
		expect(sentencesIn(CH2)).toStrictEqual([
			{ id: "ps-1", text: "A quiet morning." },
			{ id: "ps-2", text: "The whale was gone—for now." },
		]);
	});

	it("finds a word in every chapter, whatever its case", () => {
		const hits = searchBook(textContents, fetched, "WHALE");

		expect(hits.map((hit) => hit.sentence)).toStrictEqual([
			at("ch1.xhtml", "ps-1"),
			at("ch2.xhtml", "ps-2"),
		]);
		expect(hits[0]).toMatchObject({
			section: 0,
			before: "The ",
			match: "Whale",
			after: " rose & fell.",
		});
		expect(searchBook(textContents, fetched, "w")).toStrictEqual([]);
	});

	const partly = () =>
		update(
			inText({ sections: { "ch1.xhtml": Section.Fetched({ html: CH1 }) } }),
			open
		);

	it("fetches the chapters not yet read when it opens", () => {
		const { model, commands } = partly();

		expect(roomIn(model).openPanel).toStrictEqual(Option.some("search"));
		expect(roomIn(model).isSearching).toBeTruthy();
		expect(names(commands ?? [])).toStrictEqual(["EnterPanel", "FetchBook"]);
	});

	it("searches what it has, then the chapters as they arrive", () => {
		const typed = update(
			partly().model,
			Message.ChangedSearch({ query: "whale" })
		);

		expect(roomIn(typed.model).searchHits).toHaveLength(1);

		const arrived = update(
			typed.model,
			Message.FetchedSections({
				work: "w-moby",
				sections: { "ch2.xhtml": CH2, "ch3.xhtml": CH3 },
			})
		);

		expect(roomIn(arrived.model).isSearching).toBeFalsy();
		expect(roomIn(arrived.model).searchHits).toHaveLength(2);
	});

	it("opens with the slash key, and fetches nothing it already has", () => {
		const { model, commands } = press(inText(), "Slash");

		expect(roomIn(model).openPanel).toStrictEqual(Option.some("search"));
		expect(names(commands ?? [])).toStrictEqual(["EnterPanel"]);
	});

	const jumped = () =>
		update(
			update(
				update(inText(), open).model,
				Message.ChangedSearch({ query: "whale" })
			).model,
			Message.ClickedSearchResult({ sentence: at("ch2.xhtml", "ps-2") })
		);

	it("jumps to a match in another chapter, and offers the way back", () => {
		const { model, commands } = jumped();
		const room = roomIn(model);

		expect(room.shown).toBe(1);
		expect(room.openPanel).toStrictEqual(Option.none());
		expect(room.returnChapter).toStrictEqual(Option.some(0));
		expect(
			commands?.find((command) => command.name === "Show")?.args
		).toStrictEqual({ id: "ps-2", block: "center" });
	});

	it("marks the match, and leaves your place where it was", () => {
		const room = roomIn(jumped().model);

		expect(room.found).toStrictEqual(Option.some(at("ch2.xhtml", "ps-2")));
		expect(room.sentence).toStrictEqual(Option.some(at("ch1.xhtml", "ps-1")));
	});

	it("finds a word typed with a plain apostrophe or quote", () => {
		const curly = {
			"ch1.xhtml": Section.Fetched({
				html: '<p><span id="ps-1">I don&#8217;t know.</span> <span id="ps-2">She said \u201Cnever\u201D.</span></p>',
			}),
		};

		const apostrophe = searchBook(textContents, curly, "don't");
		const quoted = searchBook(textContents, curly, '"never"');

		expect(apostrophe.map((hit) => hit.match)).toStrictEqual(["don\u2019t"]);
		expect(quoted.map((hit) => hit.match)).toStrictEqual(["\u201Cnever\u201D"]);
		expect(searchBook(textContents, curly, "don't   know")).toHaveLength(1);
	});

	it("keeps an entity it cannot read rather than failing", () => {
		expect(
			sentencesIn(
				'<p><span id="ps-1">Odd &#99999999; and &#x110000; here.</span></p>'
			)
		).toStrictEqual([
			{ id: "ps-1", text: "Odd &#99999999; and &#x110000; here." },
		]);
	});

	it("asks for the missing chapters only once while they are on their way", () => {
		const closed = update(partly().model, open);
		const { model, commands } = update(closed.model, open);

		expect(roomIn(model).isSearching).toBeTruthy();
		expect(names(commands ?? [])).not.toContain("FetchBook");
	});

	it("says it searches only the chapters it has while offline", () => {
		const offline = Model.make({
			...update(partly().model, Message.ChangedSearch({ query: "zebra" }))
				.model,
			isOnline: false,
		});

		expect(() => {
			Scene.scene(
				{ update, view },
				Scene.given(offline),
				Scene.Mount.resolve({ name: "Paginate" }, Message.CompletedPlayer()),
				Scene.expect(
					Scene.text("No matches in the chapters already loaded (offline)")
				).toExist(),
				Scene.Mount.resolve({ name: "Read" }, Message.CompletedPlayer()),
				Scene.Mount.resolve({ name: "Flick" }, Message.CompletedPlayer())
			);
		}).not.toThrow();
	});

	it("gives focus back to the page after a jump", () => {
		const { commands } = jumped();

		expect(names(commands ?? [])).toContain("FocusPageIfLost");
	});

	it("offers no way back for a match in the chapter you are reading", () => {
		const { model } = update(
			update(inText(), open).model,
			Message.ClickedSearchResult({ sentence: at("ch1.xhtml", "ps-2") })
		);

		expect(roomIn(model).returnChapter).toStrictEqual(Option.none());
		expect(roomIn(model).found).toStrictEqual(
			Option.some(at("ch1.xhtml", "ps-2"))
		);
	});
});
