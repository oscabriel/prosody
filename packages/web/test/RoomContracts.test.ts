import { describe, it, vi } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Effect, Option } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { DEFAULT_APPEARANCE, lookOf } from "../src/Appearance.ts";
import type { Appearance } from "../src/Appearance.ts";
import { hubShared } from "../src/Hub.ts";
import { HubKey } from "../src/HubContract.ts";
import type { HubModel, HubShared } from "../src/HubContract.ts";
import { Book, ConfirmAction, Section } from "../src/Model.ts";
import { Leaf } from "../src/Pages.ts";
import { Paginate } from "../src/Paginate.ts";
import { Listen, Scrub } from "../src/Player.ts";
import { RoomPage } from "../src/Room.ts";
import type { Room } from "../src/RoomContract.ts";
import { Flick } from "../src/RoomParts.ts";
import { roomOf } from "../src/Steps.ts";
import { Read } from "../src/Text.ts";
import { ConfirmBackdrop, HideBrokenCover } from "../src/Ui.ts";
import { ALICE, audioContents, CARL, hubModelAs, routeAt } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const EVANS = WorkId.make("w-evans");

const at = (path: string, span: string) => Sentence.make(`${path}#${span}`);

const CH1 =
	'<p><span id="ps-1">One sentence.</span> <span id="ps-2">Another.</span></p>';

const pairContents: Contents = audioContents({
	audio: "carl.m4b",
	sections: [
		{ path: "ch1.xhtml", title: "Chapter 1", sentences: 2 },
		{ path: "ch2.xhtml", title: "Chapter 2", sentences: 2 },
	],
});

const pairTimeline: Timeline = [
	{ sentence: at("ch1.xhtml", "ps-1"), state: "aligned", start: 10, end: 14 },
	{ sentence: at("ch1.xhtml", "ps-2"), state: "aligned", start: 14.5, end: 20 },
	{ sentence: at("ch2.xhtml", "ps-1"), state: "aligned", start: 25, end: 30 },
];

const textContents: Contents = { ...pairContents, audio: null };

const aliceContents: Contents = audioContents({
	audio: "alice.m4b",
	chapters: [
		{ title: "Down the Rabbit-Hole", start: 0, end: 640.6 },
		{ title: "The Pool of Tears", start: 640.6, end: 1376.4 },
	],
});

const pagesContents: Contents = audioContents({
	audio: null,
	pictures: Array.from({ length: 10 }, (_, index) => `page-${index + 1}.jpg`),
	headings: [{ title: "Crunching Knowledge", page: 2 }],
});

const hubOf = (overrides: Partial<HubModel> = {}): HubShared =>
	hubShared(
		hubModelAs(adminAda, { route: routeAt("/read/w-carl"), ...overrides })
	);

const online = hubOf();

const withLook = (appearance: Partial<Appearance>): HubShared =>
	hubOf({ appearance: { ...DEFAULT_APPEARANCE, ...appearance } });

const scrolling = withLook({ readingMode: "scroll" });

const fetched = { "ch1.xhtml": Section.Fetched({ html: CH1 }) };

const inPair = (room: Partial<Room> = {}): Room => ({
	...roomOf(CARL, false, 1),
	book: Book.Open({ contents: pairContents, timeline: pairTimeline }),
	sections: fetched,
	sentence: Option.some(at("ch1.xhtml", "ps-1")),
	time: 10,
	knowsPlace: true,
	...room,
});

const inText = (room: Partial<Room> = {}): Room =>
	inPair({
		book: Book.Open({ contents: textContents, timeline: [] }),
		...room,
	});

const inAlice = (room: Partial<Room> = {}): Room => ({
	...roomOf(ALICE, false, 1),
	book: Book.Open({ contents: aliceContents, timeline: [] }),
	time: 700,
	knowsPlace: true,
	...room,
});

const inEvans = (room: Partial<Room> = {}): Room => ({
	...roomOf(EVANS, false, 1),
	book: Book.Open({ contents: pagesContents, timeline: [] }),
	shown: 4,
	knowsPlace: true,
	...room,
});

const sceneOf = (hub: HubShared, room: Room) =>
	Effect.map(HtmlScene.make(RoomPage, { work: room.work }), (s) =>
		s.given({ room, seen: Option.some(hub) }, undefined, [[HubKey, hub]])
	);

const byId = (id: string) => Locator.attr("id", id);

const both = (first: Locator.Locator, second: Locator.Locator) =>
	Locator.and(first, second);

const pagedPair = (room: Partial<Room> = {}) =>
	Effect.map(sceneOf(online, inPair(room)), (s) =>
		s
			.expectMount(ConfirmBackdrop())
			.expectMount(Listen())
			.expectMount(Paginate({ playsOnTap: true }))
			.expectMount(Read({ html: CH1, paged: true, playsOnTap: true }))
			.expectMount(Scrub())
	);

const pdfContents: Contents = {
	...textContents,
	originals: ["page-1.jpg", "page-2.jpg"],
};

const inPdf = (room: Partial<Room> = {}): Room =>
	inText({
		book: Book.Open({ contents: pdfContents, timeline: [] }),
		openPanel: Option.some("original"),
		...room,
	});

const pdfScene = (room: Partial<Room> = {}) =>
	Effect.map(sceneOf(online, inPdf(room)), (s) =>
		s
			.expectMount(ConfirmBackdrop())
			.expectMount(Paginate({ playsOnTap: false }))
			.expectMount(Read({ html: CH1, paged: true, playsOnTap: false }))
			.expectMount(Flick())
	);

describe("the original pages of a PDF", () => {
	it.effect("shows a page and turns to the next one", () =>
		Effect.gen(function* () {
			const s = yield* pdfScene({ originalPage: 1 });

			s.expect(HtmlLocator.role("img", { name: "Page 1 of the original PDF" }))
				.toExist()
				.expect(HtmlLocator.role("button", { name: "Previous page" }))
				.toBeDisabled()
				.click(HtmlLocator.role("button", { name: "Next page" }))
				.expect(HtmlLocator.role("img", { name: "Page 2 of the original PDF" }))
				.toExist();
		})
	);
});

describe("the paged canvas of a pair", () => {
	it.effect("is the page's main landmark, paginated and with a player", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair();

			s.expect(both(byId("room-main"), Locator.className("reader-canvas")))
				.toExist()
				.expect(both(byId("room-main"), Locator.className("is-paginated")))
				.toExist()
				.expect(both(byId("room-main"), Locator.className("no-player")))
				.toBeAbsent()
				.expect(Locator.className("reader-pages"))
				.toExist();
		})
	);

	it.effect("carries its page, landing, look and voice on the viewport", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair({ isPlaying: true, pageCount: 3 });

			s.expect(Locator.className("reader-pager-viewport"))
				.toHaveAttributes({
					"data-page": "0",
					"data-count": "3",
					"data-land": "marked",
					"data-look": lookOf(DEFAULT_APPEARANCE),
					"data-playing": "true",
					"data-following": "true",
				})
				.expect(Locator.className("reader-pager-viewport"))
				.toHaveStyle({
					"--reader-size": "1.25rem",
					"--reader-leading": "1.6",
					"--reader-measure": "64ch",
					"--reader-font": "var(--font-serif)",
					"--reader-align": "start",
					"--page": "0",
				});
		})
	);

	it.effect("lands at the end of a chapter turned back into", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair({ landAt: "end", pageIndex: 2, pageCount: 3 });

			s.expect(Locator.className("reader-pager-viewport")).toHaveAttributes({
				"data-page": "2",
				"data-land": "end",
			});
		})
	);

	it.effect(
		"marks the article with the sentence, the match and the lookup",
		() =>
			Effect.gen(function* () {
				const s = yield* pagedPair({ isPlaying: true });

				const article = both(
					Locator.tag("article"),
					Locator.className("prose")
				);

				s.expect(both(article, Locator.className("text")))
					.toHaveAttributes({
						"data-sentence": "ps-1",
						"data-found": "",
						"data-lookup": "false",
						"aria-label": "Book text",
						dir: "auto",
					})
					.expect(both(article, Locator.className("is-paginated")))
					.toExist()
					.expect(both(article, Locator.className("is-playing")))
					.toExist()
					.expect(both(article, Locator.className("is-focus-dimming")))
					.toExist();
			})
	);

	it.effect("keeps the player's resume time, rate and floor on the audio", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair({
				rate: 1.25,
				time: 12.75,
				hasListened: true,
			});

			s.expect(byId("prosody-player")).toHaveAttributes({
				preload: "metadata",
				"data-resume-time": "12.75",
				"data-rate": "1.25",
				"data-floor": "12.75",
			});
		})
	);

	it.effect("fills the dock scrubber from where its stretch starts", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair();

			s.expect(both(byId("dock-range"), Locator.className("scrubber")))
				.toHaveAttributes({ type: "range", "data-start": "10" })
				.expect(byId("dock-range"))
				.toHaveStyle({ "--val": "0%" });
		})
	);

	it.effect("has its bar, dock card, peek zone and page line", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair();

			s.expect(Locator.className("room-bar"))
				.toExist()
				.expect(Locator.className("player-dock-card"))
				.toExist()
				.expect(Locator.className("room-peek-zone"))
				.toHaveAttribute("aria-hidden", "true")
				.expect(Locator.className("page-line"))
				.toHaveAttribute("class", "page-line is-hidden");
		})
	);

	it.effect("turns pages with buttons at the edges, and plays on a tap", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair({ pageCount: 3 });

			s.expect(both(byId("room-main"), Locator.className("plays-on-tap")))
				.toExist()
				.expect(HtmlLocator.role("button", { name: "Previous page" }))
				.toExist()
				.click(HtmlLocator.role("button", { name: "Next page" }))
				.expect(Locator.className("reader-pager-viewport"))
				.toHaveAttributes({ "data-page": "1" });
		})
	);

	it.effect("turns nothing when a finger lands on a mouse arrow", () =>
		Effect.gen(function* () {
			yield* Effect.acquireRelease(
				Effect.sync(() =>
					vi.stubGlobal("matchMedia", () => ({ matches: true }))
				),
				() => Effect.sync(() => vi.unstubAllGlobals())
			);

			const s = yield* pagedPair({ pageCount: 3 });
			const next = HtmlLocator.role("button", { name: "Next page" });

			s.fire(next, "click", { pointerType: "touch" })
				.expectIgnored()
				.fire(next, "click", { pointerType: "" })
				.expect(Locator.className("reader-pager-viewport"))
				.toHaveAttributes({ "data-page": "1" });
		})
	);

	it.effect("brings hidden controls back from the page line", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair({ chromeHidden: true });

			s.click(Locator.className("page-line"))
				.expect(Locator.className("page-line"))
				.toHaveAttribute("class", "page-line is-hidden");
		})
	);

	it.effect("names each panel its opener controls", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair();

			s.expect(byId("room-open-toc"))
				.toHaveAttribute("aria-controls", "room-panel-toc")
				.expect(byId("room-open-aa"))
				.toHaveAttribute("aria-controls", "room-panel-aa")
				.expect(byId("room-open-menu"))
				.toHaveAttribute("aria-controls", "room-panel-menu")
				.expect(byId("room-open-search"))
				.toExist()
				.expect(byId("room-open-player"))
				.toHaveAttribute("aria-expanded", "false")
				.expect(byId("room-open-speed"))
				.toExist();
		})
	);

	it.effect(
		"hides the bar and tucks the dock with the chrome while paused",
		() =>
			Effect.gen(function* () {
				const s = yield* pagedPair({ chromeHidden: true });

				s.expect(
					both(Locator.className("room-bar"), Locator.className("is-hidden"))
				)
					.toExist()
					.expect(
						both(
							Locator.className("player-dock"),
							Locator.className("is-hidden")
						)
					)
					.toExist()
					.expect(Locator.className("page-line"))
					.toHaveAttribute("class", "page-line");
			})
	);
});

describe("the confirm dialog of a room", () => {
	it.effect("keeps its ids and is shut until a question is asked", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair();

			s.expect(
				both(byId("confirm-dialog"), Locator.className("confirm-dialog"))
			)
				.toHaveAttributes({
					"aria-labelledby": "confirm-title",
					"aria-describedby": "confirm-body",
				})
				.expect(byId("confirm-cancel"))
				.toHaveText("Cancel")
				.expect(byId("confirm-ok"))
				.toExist()
				.expect(HtmlLocator.role("dialog"))
				.toBeAbsent();
		})
	);

	it.effect("opens as a modal over the room when a question is asked", () =>
		Effect.gen(function* () {
			const s = yield* pagedPair({
				confirm: Option.some(
					ConfirmAction.Realign({ work: CARL, title: "Carl" })
				),
			});

			s.expect(HtmlLocator.role("dialog", { name: "Align Carl again?" }))
				.toExist()
				.expect(byId("confirm-ok"))
				.toHaveText("Align again");
		})
	);
});

describe("the player sheet", () => {
	it.effect("has its own scrubber, openers and a flickable top", () =>
		Effect.sync(() => {
			const room = inPair({ openPanel: Option.some("player") });

			HtmlScene.start(RoomPage, { work: room.work })
				.given({ room, seen: Option.some(online) }, undefined, [
					[HubKey, online],
				])
				.expectMount(Flick())
				.expect(byId("room-panel-player"))
				.toExist()
				.expect(both(byId("sheet-range"), Locator.className("scrubber")))
				.toHaveAttribute("data-start", "10")
				.expect(byId("sheet-open-speed"))
				.toExist()
				.expect(byId("sheet-open-sleep"))
				.toExist()
				.expect(byId("sheet-open-toc"))
				.toExist()
				.expect(byId("sheet-open-menu"))
				.toExist()
				.expect(Locator.className("sheet-top"))
				.toExist()
				.expect(Locator.className("sheet-backdrop"))
				.toExist();
		})
	);
});

describe("the speed and search panels", () => {
	it.effect("fills the speed range by the rate", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(
				online,
				inPair({ openPanel: Option.some("speed") })
			);

			s.expectMount(ConfirmBackdrop())
				.expectMount(Listen())
				.expectMount(Paginate({ playsOnTap: true }))
				.expectMount(Read({ html: CH1, paged: true, playsOnTap: true }))
				.expectMount(Scrub())
				.expect(byId("room-panel-speed"))
				.toExist()
				.expect(byId("speed-range"))
				.toHaveStyle({ "--val": "14.285714285714285%" });
		})
	);

	it.effect("names the search field", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(
				online,
				inPair({ openPanel: Option.some("search") })
			);

			s.expectMount(ConfirmBackdrop())
				.expectMount(Listen())
				.expectMount(Paginate({ playsOnTap: true }))
				.expectMount(Read({ html: CH1, paged: true, playsOnTap: true }))
				.expectMount(Scrub())
				.expectMount(Flick())
				.expect(byId("room-panel-search"))
				.toExist()
				.expect(byId("room-search"))
				.toExist();
		})
	);
});

describe("the book menu", () => {
	it.effect("offers to keep the book with the keep button", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(
				online,
				inPair({ openPanel: Option.some("menu") })
			);

			s.expectMount(ConfirmBackdrop())
				.expectMount(Listen())
				.expectMount(Paginate({ playsOnTap: true }))
				.expectMount(Read({ html: CH1, paged: true, playsOnTap: true }))
				.expectMount(Scrub())
				.expectMount(HideBrokenCover())
				.expect(byId("room-panel-menu"))
				.toExist()
				.expect(both(Locator.tag("button"), Locator.className("keep-button")))
				.toHaveText("Keep on this device");
		})
	);
});

describe("an audio stage", () => {
	it.effect("has its own scrubber, keep button and main landmark", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(online, inAlice());

			s.expectMount(ConfirmBackdrop())
				.expectMount(Listen())
				.expectMount(Scrub())
				.expect(both(byId("room-main"), Locator.className("audio-stage")))
				.toExist()
				.expect(both(byId("audio-range"), Locator.className("scrubber")))
				.toHaveAttribute("data-start", "640.6")
				.expect(byId("room-keep"))
				.toExist()
				.expect(byId("prosody-player"))
				.toHaveAttribute("data-floor", "640.6");
		})
	);
});

describe("a text read by scrolling", () => {
	it.effect("has no player and no pages", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(
				scrolling,
				inText({
					found: Option.some(at("ch1.xhtml", "ps-2")),
					returnChapter: Option.some(1),
				})
			);

			s.expectMount(ConfirmBackdrop())
				.expectMount(Read({ html: CH1, paged: false, playsOnTap: false }))
				.expect(both(byId("room-main"), Locator.className("no-player")))
				.toExist()
				.expect(both(byId("room-main"), Locator.className("is-paginated")))
				.toBeAbsent()
				.expect(Locator.tag("article"))
				.toHaveAttributes({
					class: "text prose",
					"data-found": "ps-2",
					"data-lookup": "true",
				})
				.expect(Locator.className("text-footer-bar"))
				.toExist()
				.expect(byId("prosody-player"))
				.toBeAbsent();
		})
	);
});

describe("a book of pages", () => {
	const inked = withLook({
		theme: "dark",
		pageTone: "dimmed",
		pageFit: "width",
	});

	it.effect("shows the printed page with its fit and tone", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(inked, inEvans());

			s.expectMount(ConfirmBackdrop())
				.expectMount(Leaf({ index: 4 }))
				.expect(byId("printed"))
				.toHaveAttribute("class", "pages-figure is-fit-width is-dimmed")
				.expect(byId("page-range"))
				.toHaveStyle({ "--val": "44.44444444444444%" })
				.expect(byId("room-open-jump"))
				.toExist();
		})
	);

	it.effect("hides the page bar with the chrome", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(online, inEvans({ chromeHidden: true }));

			s.expectMount(ConfirmBackdrop())
				.expectMount(Leaf({ index: 4 }))
				.expect(
					both(Locator.className("pages-bar"), Locator.className("is-hidden"))
				)
				.toExist();
		})
	);

	it.effect("asks for a page number in the jump panel", () =>
		Effect.gen(function* () {
			const s = yield* sceneOf(
				online,
				inEvans({ openPanel: Option.some("jump") })
			);

			s.expectMount(ConfirmBackdrop())
				.expectMount(Leaf({ index: 4 }))
				.expect(byId("room-panel-jump"))
				.toExist()
				.expect(byId("goto-input"))
				.toHaveAttributes({ name: "page", type: "number", value: "5" });
		})
	);
});
