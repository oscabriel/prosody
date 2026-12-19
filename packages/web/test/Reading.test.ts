import { describe, expect, it } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Effect, Option, Predicate, Schema } from "effect";
import type { Command } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
	Appearance,
	DEFAULT_APPEARANCE,
	effectiveTheme,
	nextToggleTheme,
} from "../src/Appearance.ts";
import { hubShared } from "../src/Hub.ts";
import { HubKey } from "../src/HubContract.ts";
import type { HubModel, HubShared } from "../src/HubContract.ts";
import { isDockTucked, offersBackToAudio } from "../src/Listening.ts";
import { announced, nowPlaying } from "../src/LockScreen.ts";
import { Book, Section } from "../src/Model.ts";
import type { RoomKey } from "../src/Model.ts";
import { landingPage, Paginate } from "../src/Paginate.ts";
import { returnPillOf, RoomPage } from "../src/Room.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import type { Room } from "../src/RoomContract.ts";
import { Flick } from "../src/RoomParts.ts";
import { searchBook, sentencesIn } from "../src/RoomSearch.ts";
import { hubChanged, updateRoom } from "../src/RoomUpdate.ts";
import { isCommand, roomOf } from "../src/Steps.ts";
import type { Commands, RoomCommand, Step } from "../src/Steps.ts";
import { Read } from "../src/Text.ts";
import { forcedIn } from "../src/Theme.ts";
import { ConfirmBackdrop } from "../src/Ui.ts";
import { hubModelAs, routeAt } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const MOBY = WorkId.make("w-moby");

const at = (path: string, span: string) => Sentence.make(`${path}#${span}`);

const sections = [
	{ path: "ch1.xhtml", title: "Chapter 1", sentences: 2 },
	{ path: "ch2.xhtml", title: "Chapter 2", sentences: 2 },
	{ path: "ch3.xhtml", title: "Chapter 3", sentences: 1 },
];

const textContents: Contents = {
	audio: null,
	sections,
	chapters: [],
	cover: null,
	pictures: [],
	headings: [],
	assets: [],
	synced: true,
};

const pairContents: Contents = { ...textContents, audio: "pair.m4b" };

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

const hubOf = (overrides: Partial<HubModel> = {}): HubShared =>
	hubShared(
		hubModelAs(adminAda, { route: routeAt("/read/w-moby"), ...overrides })
	);

const online = hubOf();

const scrolling = hubOf({
	appearance: { ...DEFAULT_APPEARANCE, readingMode: "scroll" },
});

const roomWith = (
	contents: Contents,
	timeline: Timeline,
	room: Partial<Room>
): Room => ({
	...roomOf(MOBY, false, 1),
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
});

const inText = (room: Partial<Room> = {}) => roomWith(textContents, [], room);

const inPair = (room: Partial<Room> = {}) =>
	roomWith(pairContents, pairTimeline, room);

const stepIn = (hub: HubShared, room: Room, message: RoomMessage): Step =>
	announced(nowPlaying(hub, room), hub, updateRoom(hub, room, message));

const update = (room: Room, message: RoomMessage): Step =>
	stepIn(online, room, message);

const namesOf = (orders: Commands): ReadonlyArray<string> =>
	orders.map((order) => (isCommand(order) ? order.name : order._tag));

type Issued = Exclude<RoomCommand, Command.Interrupt>;

const isIssued = (order: Commands[number]): order is Issued =>
	isCommand(order) && Predicate.hasProperty(order, "args");

const turn = (room: Room, by: number): Step =>
	update(room, RoomMessage.TurnedTextPage({ by }));

const press = (room: Room, key: RoomKey, hub: HubShared = online): Step =>
	stepIn(hub, room, RoomMessage.PressedRoomKey({ key }));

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
		const [room, orders] = turn(inText(), 1);

		expect(room.pageIndex).toBe(1);
		expect(room.shown).toBe(0);
		expect(orders).toStrictEqual([]);
	});

	it("turns from the last page onto the first page of the next chapter", () => {
		const [room] = turn(inText({ pageIndex: 2 }), 1);

		expect(room.shown).toBe(1);
		expect(room.pageIndex).toBe(0);
		expect(room.landAt).toBe("start");
	});

	it("restores the marked page but enters the same chapter at its start when turning or choosing it", () => {
		const sentence = Option.some(at("ch2.xhtml", "ps-2"));
		const restored = inText({ shown: 1, sentence });
		expect(landingPage(restored.landAt, 7, 5)).toBe(5);

		const [forward] = turn(
			inText({ sentence, pageIndex: 2, returnChapter: Option.some(1) }),
			1
		);

		expect(forward.sentence).toStrictEqual(sentence);
		expect(landingPage(forward.landAt, 7, 5)).toBe(0);
		const [picked] = update(restored, RoomMessage.ClickedChapter({ index: 1 }));
		expect(landingPage(picked.landAt, 7, 5)).toBe(0);

		const [, commands] = update(
			forward,
			RoomMessage.FetchedSection({ work: MOBY, path: "ch2.xhtml", html: CH2 })
		);

		expect(namesOf(commands)).not.toContain("Show");
	});

	it("turns back from the first page onto the last page of the chapter before", () => {
		const [back] = turn(inText({ shown: 1, pageIndex: 0, pageCount: 4 }), -1);

		const [room] = update(
			back,
			RoomMessage.MeasuredPages({ count: 7, page: 6 })
		);

		expect(back.shown).toBe(0);
		expect([back.landAt, landingPage(back.landAt, 7, 2)]).toStrictEqual([
			"end",
			6,
		]);
		expect(room.pageIndex).toBe(6);
		expect(room.pageCount).toBe(7);
		expect(room.landAt).toBe("marked");
	});

	it("goes no further than the first page or the last", () => {
		const first = inText();
		const last = inText({ shown: 2, pageIndex: 2 });

		expect(turn(first, -1)[0]).toStrictEqual(first);
		expect(turn(last, 1)[0]).toStrictEqual(last);
	});

	it("keeps the page it is on when the chapter is measured with fewer pages", () => {
		const [room] = update(
			inText({ pageIndex: 2 }),
			RoomMessage.CountedPages({ count: 2 })
		);

		expect(room.pageIndex).toBe(1);
		expect(room.pageCount).toBe(2);
	});

	it("returns to the sentence reached after opening a chapter in scroll mode", () => {
		const [opened] = stepIn(
			scrolling,
			inText(),
			RoomMessage.ClickedChapter({ index: 0 })
		);

		const [read] = stepIn(
			scrolling,
			opened,
			RoomMessage.ReadTo({ id: "ps-2", at: 2000 })
		);

		const [paged, orders] = hubChanged(scrolling, online, read);
		expect(opened.landAt).toBe("start");
		expect(paged.sentence).toStrictEqual(Option.some(at("ch1.xhtml", "ps-2")));
		expect(landingPage(paged.landAt, 3, 2)).toBe(2);
		expect(namesOf(orders)).toContain("Show");
	});

	it("turns with the arrow and page keys, but not while scrolling", () => {
		expect(press(inText(), "ArrowRight")[0].pageIndex).toBe(1);
		expect(press(inText(), "PageDown")[0].pageIndex).toBe(1);
		expect(press(inText({ pageIndex: 1 }), "ArrowLeft")[0].pageIndex).toBe(0);
		expect(press(inText(), "ArrowRight", scrolling)[0].pageIndex).toBe(0);
	});

	it("turns with the page keys in a pair, where the arrows skip the audio", () => {
		const [skipped] = press(inPair({ time: 20 }), "ArrowLeft");

		expect(press(inPair(), "PageDown")[0].pageIndex).toBe(1);
		expect(skipped.time).toBe(5);
		expect(skipped.pageIndex).toBe(0);
	});
});

const playing = (room: Partial<Room> = {}) =>
	inPair({ isPlaying: true, isFollowing: true, ...room });

describe("following the voice from page to page", () => {
	it("lets go when you turn the page while it plays", () => {
		const [room] = turn(playing(), 1);

		expect(room.isFollowing).toBeFalsy();
		expect(room.pageIndex).toBe(1);
	});

	it("takes up following again when the voice is on the page you see", () => {
		const [turned] = turn(playing(), 1);
		const [room] = update(turned, RoomMessage.ResumedFollow());

		expect(room.isFollowing).toBeTruthy();
	});

	it("stops offering the way back once the paused sentence is on the page you see", () => {
		const [room] = update(
			inPair({ hasListened: true, isFollowing: false }),
			RoomMessage.ResumedFollow()
		);

		expect(room.isFollowing).toBeTruthy();
		expect(offersBackToAudio(room)).toBeFalsy();
	});

	it("offers the way back in the dock while the voice is elsewhere", () => {
		const [away] = turn(playing(), 1);

		expect(offersBackToAudio(away)).toBeTruthy();
		expect(offersBackToAudio(playing())).toBeFalsy();
		expect(offersBackToAudio(inPair({ isFollowing: false }))).toBeFalsy();
		expect(
			offersBackToAudio(turn(inPair({ hasListened: true }), 1)[0])
		).toBeTruthy();
	});

	it("floats no pill over the page while it plays", () => {
		expect(
			returnPillOf(playing({ returnChapter: Option.some(0) }))
		).toStrictEqual(Option.none());
		expect(
			returnPillOf(inPair({ returnChapter: Option.some(0) }))
		).toStrictEqual(Option.some(0));
	});

	it("goes back to the voice from the dock or with F", () => {
		const [away] = turn(playing(), 1);

		expect(
			update(away, RoomMessage.ClickedBackToPlaying())[0].isFollowing
		).toBeTruthy();
		expect(press(away, "F")[0].isFollowing).toBeTruthy();
	});
});

describe("the dock while reading in silence", () => {
	it("tucks away with the chrome while paused", () => {
		const [room] = update(inPair(), RoomMessage.ToggledChrome());

		expect(isDockTucked(room)).toBeTruthy();
		expect(isDockTucked(inPair())).toBeFalsy();
	});

	it("stays while the audio plays, so pause is a tap away", () => {
		expect(
			isDockTucked(inPair({ isPlaying: true, chromeHidden: true }))
		).toBeFalsy();
	});
});

const open = RoomMessage.OpenedPanel({
	panel: "search",
	fromPlayerSheet: false,
});

const partly = (): Step =>
	update(
		inText({ sections: { "ch1.xhtml": Section.Fetched({ html: CH1 }) } }),
		open
	);

const jumped = (): Step => {
	const [opened] = update(inText(), open);
	const [typed] = update(opened, RoomMessage.ChangedSearch({ query: "whale" }));

	return update(
		typed,
		RoomMessage.ClickedSearchResult({ sentence: at("ch2.xhtml", "ps-2") })
	);
};

const offlineSearch = Effect.gen(function* () {
	const [typed] = update(
		partly()[0],
		RoomMessage.ChangedSearch({ query: "zebra" })
	);

	const hub = hubOf({ isOnline: false });
	const s = yield* HtmlScene.make(RoomPage, { work: MOBY });

	return s
		.given({ room: typed, seen: Option.some(hub) }, undefined, [[HubKey, hub]])
		.expectMount(ConfirmBackdrop())
		.expectMount(Paginate({ playsOnTap: false }))
		.expectMount(Read({ html: CH1, paged: true, playsOnTap: false }))
		.expectMount(Flick());
});

describe("searching a book", () => {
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

	it("fetches the chapters not yet read when it opens", () => {
		const [room, orders] = partly();

		expect(room.openPanel).toStrictEqual(Option.some("search"));
		expect(room.isSearching).toBeTruthy();
		expect(namesOf(orders)).toStrictEqual(["EnterPanel", "FetchBook"]);
	});

	it("searches what it has, then the chapters as they arrive", () => {
		const [typed] = update(
			partly()[0],
			RoomMessage.ChangedSearch({ query: "whale" })
		);

		const [arrived] = update(
			typed,
			RoomMessage.FetchedSections({
				work: MOBY,
				sections: { "ch2.xhtml": CH2, "ch3.xhtml": CH3 },
			})
		);

		expect(typed.searchHits).toHaveLength(1);
		expect(arrived.isSearching).toBeFalsy();
		expect(arrived.searchHits).toHaveLength(2);
	});

	it("opens with the slash key, and fetches nothing it already has", () => {
		const [room, orders] = press(inText(), "Slash");

		expect(room.openPanel).toStrictEqual(Option.some("search"));
		expect(namesOf(orders)).toStrictEqual(["EnterPanel"]);
	});

	it("jumps to a match in another chapter, and offers the way back", () => {
		const [room, orders] = jumped();

		expect(room.shown).toBe(1);
		expect(room.openPanel).toStrictEqual(Option.none());
		expect(room.returnChapter).toStrictEqual(Option.some(0));
		expect(
			orders.filter(isIssued).find((command) => command.name === "Show")?.args
		).toStrictEqual({ id: "ps-2", block: "center" });
	});

	it("marks the match, and leaves your place where it was", () => {
		const [room] = jumped();

		expect(room.found).toStrictEqual(Option.some(at("ch2.xhtml", "ps-2")));
		expect(room.sentence).toStrictEqual(Option.some(at("ch1.xhtml", "ps-1")));
	});

	it("finds a word typed with a plain apostrophe or quote", () => {
		const curly = {
			"ch1.xhtml": Section.Fetched({
				html: '<p><span id="ps-1">I don&#8217;t know.</span> <span id="ps-2">She said “never”.</span></p>',
			}),
		};

		const apostrophe = searchBook(textContents, curly, "don't");
		const quoted = searchBook(textContents, curly, '"never"');

		expect(apostrophe.map((hit) => hit.match)).toStrictEqual(["don’t"]);
		expect(quoted.map((hit) => hit.match)).toStrictEqual(["“never”"]);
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
		const [closed] = update(partly()[0], open);
		const [room, orders] = update(closed, open);

		expect(room.isSearching).toBeTruthy();
		expect(namesOf(orders)).not.toContain("FetchBook");
	});

	it.effect("says it searches only the chapters it has while offline", () =>
		Effect.gen(function* () {
			const s = yield* offlineSearch;

			s.expect(
				Locator.text("No matches in the chapters already loaded (offline)")
			).toExist();
		})
	);

	it("gives focus back to the page after a jump", () => {
		const [, orders] = jumped();

		expect(namesOf(orders)).toContain("FocusPageIfLost");
	});

	it("offers no way back for a match in the chapter you are reading", () => {
		const [opened] = update(inText(), open);

		const [room] = update(
			opened,
			RoomMessage.ClickedSearchResult({ sentence: at("ch1.xhtml", "ps-2") })
		);

		expect(room.returnChapter).toStrictEqual(Option.none());
		expect(room.found).toStrictEqual(Option.some(at("ch1.xhtml", "ps-2")));
	});
});
