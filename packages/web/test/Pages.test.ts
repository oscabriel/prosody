import { describe, expect, it } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents } from "@prosody/domain/Reading/Copy";
import { Option } from "effect";

import { hubShared } from "../src/Hub.ts";
import { HubRequest } from "../src/HubContract.ts";
import type { HubShared } from "../src/HubContract.ts";
import { announced, nowPlaying } from "../src/LockScreen.ts";
import { Book } from "../src/Model.ts";
import { sideOf, touchTurnOf, turnOf } from "../src/Pages.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import type { Room } from "../src/RoomContract.ts";
import { updateRoom } from "../src/RoomUpdate.ts";
import { isCommand, requestsIn, roomOf } from "../src/Steps.ts";
import type { Commands, Step } from "../src/Steps.ts";
import { audioContents, hubModelAs, routeAt } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const EVANS = WorkId.make("w-evans");

const contents: Contents = audioContents({
	audio: null,
	cover: "cover.jpg",
	pictures: Array.from(
		{ length: 324 },
		(_, index) => `page-${String(index + 1).padStart(3, "0")}.jpg`
	),
	headings: [
		{ title: "Crunching Knowledge", page: 2 },
		{ title: "Communication and the Use of Language", page: 12 },
		{ title: "Binding Model and Implementation", page: 25 },
	],
});

const hub: HubShared = hubShared(
	hubModelAs(adminAda, { route: routeAt("/read/w-evans") })
);

const inEvans = (room: Partial<Room> = {}): Room => ({
	...roomOf(EVANS, false, 1),
	book: Book.Open({ contents, timeline: [] }),
	...room,
});

const stepIn = (room: Room, message: RoomMessage): Step =>
	announced(nowPlaying(hub, room), hub, updateRoom(hub, room, message));

const namesOf = (orders: Commands): ReadonlyArray<string> =>
	orders.map((order) => (isCommand(order) ? order.name : order._tag));

const keptIn = (orders: Commands) =>
	requestsIn(orders)
		.filter(HubRequest.guards.KeptPlace)
		.map(({ place }) => place);

const atPage = (page: number, at: number) => ({
	sentence: null,
	time: null,
	page,
	progress: null,
	at,
	device: "iphone",
});

const press = (
	room: Room,
	key: "ArrowRight" | "ArrowLeft" | "PageUp" | "PageDown" | "G" | "BracketRight"
) => stepIn(room, RoomMessage.PressedRoomKey({ key }));

describe("a book of pages", () => {
	it("opens at the page you were at", () => {
		const [room] = stepIn(
			inEvans(),
			RoomMessage.ReceivedPlace({
				work: EVANS,
				state: Option.some({ place: atPage(40, 1000) }),
				cursor: 1,
			})
		);

		expect(room.shown).toBe(39);
	});

	it("keeps nothing for the page it opens at", () => {
		const opened = inEvans({ shown: 39, kept: Option.some(atPage(40, 1000)) });

		const [, orders] = stepIn(
			opened,
			RoomMessage.ShowedPage({ index: 39, at: 2000 })
		);

		expect(orders).toStrictEqual([]);
	});

	it("keeps the page you turn to once it is on show", () => {
		const [turned, turning] = stepIn(
			inEvans({ knowsPlace: true }),
			RoomMessage.TurnedPage({ index: 1 })
		);

		const [, orders] = stepIn(
			turned,
			RoomMessage.ShowedPage({ index: 1, at: 2000 })
		);

		expect(turned.shown).toBe(1);
		expect(turning).toStrictEqual([]);
		expect(keptIn(orders)).toStrictEqual([
			{ sentence: null, time: null, page: 2, progress: 0.0062, at: 2000 },
		]);
		expect(namesOf(orders)).toStrictEqual(["KeptPlace"]);
	});

	it("keeps nothing before your place is known", () => {
		const [turned] = stepIn(inEvans(), RoomMessage.TurnedPage({ index: 1 }));

		const [, orders] = stepIn(
			turned,
			RoomMessage.ShowedPage({ index: 1, at: 2000 })
		);

		expect(orders).toStrictEqual([]);
	});

	it("turns to no page before the first or after the last", () => {
		expect(
			stepIn(inEvans(), RoomMessage.TurnedPage({ index: -1 }))[0].shown
		).toBe(0);
		expect(
			stepIn(inEvans({ shown: 323 }), RoomMessage.TurnedPage({ index: 324 }))[0]
				.shown
		).toBe(323);
	});

	it("turns to the page a chapter begins on, and brings it into view", () => {
		const [room, orders] = stepIn(
			inEvans(),
			RoomMessage.ClickedChapter({ index: 1 })
		);

		expect(room.shown).toBe(11);
		expect(namesOf(orders)).toStrictEqual(["Show", "RequestedAnnouncement"]);
	});
});

describe("a touch on a page", () => {
	const page = { left: 100, width: 300 };

	it("turns on when it taps the right quarter, and back on the left quarter", () => {
		expect(turnOf({ x: 380, y: 50 }, { x: 382, y: 52 }, page)).toBe("next");
		expect(turnOf({ x: 150, y: 50 }, { x: 150, y: 50 }, page)).toBe("prev");
	});

	it("shows or hides the controls when it taps the middle half", () => {
		expect(turnOf({ x: 250, y: 50 }, { x: 250, y: 50 }, page)).toBe("toggle");
		expect(turnOf({ x: 180, y: 50 }, { x: 180, y: 50 }, page)).toBe("toggle");
		expect(turnOf({ x: 320, y: 50 }, { x: 320, y: 50 }, page)).toBe("toggle");
	});

	it("turns on when it swipes to the left, and back to the right", () => {
		expect(turnOf({ x: 300, y: 50 }, { x: 200, y: 70 }, page)).toBe("next");
		expect(turnOf({ x: 200, y: 50 }, { x: 300, y: 30 }, page)).toBe("prev");
	});

	it("turns nothing when it scrolls or drags a little", () => {
		expect(turnOf({ x: 200, y: 300 }, { x: 230, y: 100 }, page)).toBe("none");
		expect(turnOf({ x: 200, y: 300 }, { x: 230, y: 300 }, page)).toBe("none");
	});
});

describe("a touch on a page of text", () => {
	it("turns only when it swipes sideways", () => {
		expect(touchTurnOf({ x: 300, y: 50 }, { x: 200, y: 70 })).toBe("next");
		expect(touchTurnOf({ x: 200, y: 50 }, { x: 300, y: 30 })).toBe("prev");
		expect(touchTurnOf({ x: 200, y: 300 }, { x: 230, y: 100 })).toBe("none");
	});

	it("shows or hides the controls wherever it taps, even at an edge", () => {
		expect(touchTurnOf({ x: 2, y: 50 }, { x: 2, y: 50 })).toBe("toggle");
		expect(touchTurnOf({ x: 398, y: 50 }, { x: 397, y: 51 })).toBe("toggle");
	});
});

describe("a pointer over a page", () => {
	const page = { left: 100, width: 300 };

	it("points back over the left quarter and on over the right quarter", () => {
		expect(sideOf(150, page)).toBe("prev");
		expect(sideOf(380, page)).toBe("next");
	});

	it("points at the middle half, where a click shows or hides the controls", () => {
		expect(sideOf(180, page)).toBe("middle");
		expect(sideOf(320, page)).toBe("middle");
	});
});

const openJump = RoomMessage.OpenedPanel({
	panel: "jump",
	fromPlayerSheet: false,
});

describe("the page bar", () => {
	it("shows the page the scrubber is held at, and turns to it when let go", () => {
		const [held] = stepIn(inEvans(), RoomMessage.ScrubbedAudio({ time: 120 }));
		const [letGo] = stepIn(held, RoomMessage.TurnedPage({ index: 119 }));

		expect(held.scrubbingTime).toStrictEqual(Option.some(120));
		expect(held.shown).toBe(0);
		expect(letGo.shown).toBe(119);
		expect(letGo.scrubbingTime).toStrictEqual(Option.none());
	});

	it("goes to the page asked for, and closes the question", () => {
		const [asked] = stepIn(inEvans(), openJump);

		const [room, orders] = stepIn(
			asked,
			RoomMessage.JumpedToPage({ page: 200 })
		);

		expect(room.shown).toBe(199);
		expect(room.openPanel).toStrictEqual(Option.none());
		expect(namesOf(orders)).toStrictEqual(["FocusOn"]);
	});

	it.for([0, 325, -3])("goes to no page the book does not have: %s", (page) => {
		const [asked] = stepIn(inEvans({ shown: 10 }), openJump);
		const [room] = stepIn(asked, RoomMessage.JumpedToPage({ page }));

		expect(room.shown).toBe(10);
		expect(room.openPanel).toStrictEqual(Option.some("jump"));
	});
});

describe("the keys of a book of pages", () => {
	it("turn the page on the arrows and the page keys", () => {
		const [on] = press(inEvans(), "ArrowRight");
		const [further] = press(on, "PageDown");
		const [back] = press(further, "PageUp");

		expect(on.shown).toBe(1);
		expect(further.shown).toBe(2);
		expect(back.shown).toBe(1);
		expect(press(inEvans(), "ArrowLeft")[0].shown).toBe(0);
	});

	it("ask for a page on G, and move by heading on the brackets", () => {
		expect(press(inEvans(), "G")[0].openPanel).toStrictEqual(
			Option.some("jump")
		);
		expect(press(inEvans({ shown: 1 }), "BracketRight")[0].shown).toBe(11);
	});

	it("show and hide the controls from a tap on the page", () => {
		expect(
			stepIn(inEvans(), RoomMessage.ToggledChrome())[0].chromeHidden
		).toBeTruthy();
	});
});
