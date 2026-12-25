import { assert, describe, expect, it } from "@effect/vitest";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { readingOf } from "@prosody/domain/Reading/Reading.id";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Effect, Option, Predicate } from "effect";
import { Component } from "effect/ui";
import type { Command } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { DEFAULT_APPEARANCE, nextToggleTheme } from "../src/Appearance.ts";
import type { Appearance } from "../src/Appearance.ts";
import { OpenCopy } from "../src/Copy.ts";
import { FocusPage } from "../src/Dom.ts";
import { hubShared, hubUpdate, toastOverOf } from "../src/Hub.ts";
import { HubKey, HubMessage, HubRequest } from "../src/HubContract.ts";
import type { HubModel, HubShared } from "../src/HubContract.ts";
import { offersBackToAudio } from "../src/Listening.ts";
import { announced, nowPlaying } from "../src/LockScreen.ts";
import { AuthState, Book, ConfirmAction, Section } from "../src/Model.ts";
import type { RoomKey } from "../src/Model.ts";
import { Paginate } from "../src/Paginate.ts";
import { Listen, rewindOf, Scrub, Seek } from "../src/Player.ts";
import { placeAwaited, RoomPage } from "../src/Room.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import type { Room } from "../src/RoomContract.ts";
import {
	copyFailureOf,
	opening,
	RememberRoom,
	SeatRoom,
} from "../src/Rooms.ts";
import {
	chromeAfter,
	roomSubscriptions,
	travelled,
} from "../src/RoomSubscriptions.ts";
import { hubChanged, seat, updateRoom } from "../src/RoomUpdate.ts";
import { AppRoute } from "../src/Route.ts";
import { isCommand, requestsIn, roomOf } from "../src/Steps.ts";
import type { Commands, RoomCommand, Step } from "../src/Steps.ts";
import { Show } from "../src/Text.ts";
import {
	beneathToast,
	ConfirmBackdrop,
	firstLetterOf,
	panelBesideToast,
	showToast,
} from "../src/Ui.ts";
import { ALICE, audioContents, CARL, hubModelAs, routeAt } from "./Fixtures.ts";
import { ADA, adminAda } from "./Readers.ts";

const hubAt = (overrides: Partial<HubModel> = {}): HubShared =>
	hubShared(
		hubModelAs(adminAda, { route: routeAt("/read/w-carl"), ...overrides })
	);

const online = hubAt();

const offline = hubAt({ isOnline: false });

const stepIn = (hub: HubShared, room: Room, message: RoomMessage): Step =>
	announced(nowPlaying(hub, room), hub, updateRoom(hub, room, message));

const hubStep = (was: HubShared, hub: HubShared, room: Room): Step =>
	announced(nowPlaying(was, room), hub, hubChanged(was, hub, room));

const through = (
	hub: HubShared,
	room: Room,
	messages: ReadonlyArray<RoomMessage>
): Step => {
	let step: Step = [room, []];

	for (const message of messages) {
		step = stepIn(hub, step[0], message);
	}

	return step;
};

const ordersOf = (
	hub: HubShared,
	room: Room,
	messages: ReadonlyArray<RoomMessage>
): Commands => {
	const all: Array<Commands[number]> = [];
	let current = room;

	for (const message of messages) {
		const [next, orders] = stepIn(hub, current, message);

		current = next;
		all.push(...orders);
	}

	return all;
};

const namesOf = (orders: Commands): ReadonlyArray<string> =>
	orders.map((order) => (isCommand(order) ? order.name : order._tag));

type Issued = Exclude<RoomCommand, Command.Interrupt>;

const isIssued = (order: Commands[number]): order is Issued =>
	isCommand(order) && Predicate.hasProperty(order, "args");

const commandNamed = (orders: Commands, name: string): Issued | undefined =>
	orders.filter(isIssued).find((command) => command.name === name);

const keptIn = (orders: Commands) =>
	requestsIn(orders)
		.filter(HubRequest.guards.KeptPlace)
		.map(({ place }) => place);

const toastsIn = (orders: Commands) =>
	requestsIn(orders)
		.filter(HubRequest.guards.RequestedToast)
		.map(({ message }) => message);

const phaseOf = (room: Room): string =>
	Book.match(room.book, {
		Unmade: ({ phase }) => phase,
		Opening: () => "opening",
		Open: () => "open",
		Failed: () => "failed",
	});

const inCarl: Room = {
	...roomOf(CARL, false, 1),
	book: Book.Open({ contents: audioContents(), timeline: [] }),
};

const stampedOpen = RoomMessage.Stamped({ work: CARL, move: "open", at: 1000 });

describe("the open room, back online", () => {
	it("opens the book again when the model has not answered its open", () => {
		const [, orders] = hubStep(offline, online, inCarl);

		expect(namesOf(orders)).toStrictEqual(["Stamp"]);
	});

	it("asks the hub to open the book, and counts it opened only once answered", () => {
		const [asked, orders] = stepIn(online, inCarl, stampedOpen);

		expect(asked.hasOpened).toBeFalsy();
		expect(requestsIn(orders)).toStrictEqual([
			HubRequest.RequestedOpenBook({
				target: readingOf(ADA, CARL),
				at: 1000,
			}),
		]);

		const opened = hubAt({
			roomAnswer: Option.some({ work: CARL, kind: "opened", seq: 1 }),
		});

		const [answered] = hubStep(online, opened, asked);

		expect(answered.hasOpened).toBeTruthy();
		expect(
			namesOf(hubStep({ ...opened, isOnline: false }, opened, answered)[1])
		).toStrictEqual([]);
	});

	it("opens the book again once back when its open was never answered", () => {
		const [asked] = stepIn(online, inCarl, stampedOpen);

		expect(namesOf(hubStep(offline, online, asked)[1])).toStrictEqual([
			"Stamp",
		]);
	});

	it("takes no answer meant for another book, nor one already seen", () => {
		const answer = Option.some({
			work: ALICE,
			kind: "opened" as const,
			seq: 1,
		});

		const [other] = hubStep(online, hubAt({ roomAnswer: answer }), inCarl);

		expect(other.hasOpened).toBeFalsy();

		const seen = hubAt({
			roomAnswer: Option.some({ work: CARL, kind: "opened", seq: 2 }),
		});

		const [again] = hubStep(seen, { ...seen, isOnline: true }, inCarl);

		expect(again.hasOpened).toBeFalsy();
	});

	it("waits to open the book while offline, and opens it once back", () => {
		const [waited, orders] = stepIn(offline, inCarl, stampedOpen);

		expect(waited.hasOpened).toBeFalsy();
		expect(orders).toStrictEqual([]);
		expect(namesOf(hubStep(offline, online, waited)[1])).toStrictEqual([
			"Stamp",
		]);
	});
});

describe("finishing or setting aside a book", () => {
	it.each([
		["finish", "Dungeon Crawler Carl marked finished."],
		["setAside", "Dungeon Crawler Carl set aside."],
	] as const)(
		"asks the hub to %s it and closes the room at once",
		(move, notice) => {
			const [, orders] = stepIn(
				hubAt({ shelf: shelfWith("made", "synced") }),
				inCarl,
				RoomMessage.Stamped({ work: CARL, move, at: 1000 })
			);

			const target = readingOf(ADA, CARL);

			expect(namesOf(orders)).toStrictEqual([
				move === "finish" ? "RequestedFinishBook" : "RequestedSetAside",
				"RequestedToast",
				"ForgetRoom",
				"effect/ui/Router/Replace",
				"ScrollToTop",
			]);
			expect(requestsIn(orders)[0]).toStrictEqual(
				move === "finish"
					? HubRequest.RequestedFinishBook({ target, at: 1000 })
					: HubRequest.RequestedSetAside({ target, at: 1000 })
			);
			expect(toastsIn(orders)).toStrictEqual([notice]);
		}
	);
});

const aliceContents: Contents = audioContents({
	audio: "alice.m4b",
	chapters: [
		{ title: "Down the Rabbit-Hole", start: 0, end: 640.6 },
		{ title: "The Pool of Tears", start: 640.6, end: 1376.4 },
	],
});

const inAlice: Room = {
	...roomOf(ALICE, false, 1),
	time: 100,
	knowsPlace: true,
	kept: Option.some({
		sentence: null,
		time: 100,
		page: null,
		progress: null,
		at: 1000,
	}),
	book: Book.Open({ contents: aliceContents, timeline: [] }),
};

describe("a room with its audio alone", () => {
	it("plays a chapter from its start, and names it on the lock screen", () => {
		const [room, orders] = stepIn(
			online,
			inAlice,
			RoomMessage.ClickedChapter({ index: 1 })
		);

		expect(namesOf(orders)).toStrictEqual([
			"Seek",
			"RequestedAnnouncement",
			"Announce",
		]);
		expect(room.time).toBe(640.6);
	});

	it("keeps the place at once when you move the audio while it is paused", () => {
		const [, orders] = stepIn(
			online,
			inAlice,
			RoomMessage.Ticked({ time: 640.6, at: 2000 })
		);

		expect(keptIn(orders)).toStrictEqual([
			{ sentence: null, time: 640.6, page: null, progress: 0.4654, at: 2000 },
		]);
		expect(namesOf(orders)).toStrictEqual(["KeptPlace", "Announce"]);
	});

	it("keeps nothing while the audio comes in before your place is known", () => {
		const [, orders] = stepIn(
			online,
			{ ...inAlice, knowsPlace: false },
			RoomMessage.Ticked({ time: 0, at: 2000 })
		);

		expect(keptIn(orders)).toStrictEqual([]);
	});

	it("keeps nothing when the audio is where your place already is", () => {
		const [, orders] = stepIn(
			online,
			inAlice,
			RoomMessage.Ticked({ time: 100.2, at: 2000 })
		);

		expect(orders).toStrictEqual([]);
	});
});

const shelfWith = (
	alice: "copying" | "made" | "failed",
	carl: "syncing" | "synced" | "failed",
	note = ""
): HubShared["shelf"] =>
	Option.some({
		works: {
			[ALICE]: {
				title: "Alice in Wonderland",
				author: "Lewis Carroll",
				shelfmark: Shelfmark.make("Lewis Carroll/Alice in Wonderland"),
				text: false,
				audio: true,
				pages: false,
			},
			[CARL]: {
				title: "Dungeon Crawler Carl",
				author: "Matt Dinniman",
				shelfmark: Shelfmark.make("Matt Dinniman/Dungeon Crawler Carl"),
				text: true,
				audio: true,
				pages: false,
			},
		},
		syncs: { [CARL]: { state: carl, note } },
		copies: {
			[ALICE]: { state: alice, note: "" },
			[CARL]: { state: "copying", note: "" },
		},
	});

const shelvedAs = (
	alice: "copying" | "made" | "failed",
	carl: "syncing" | "synced" | "failed",
	note = ""
): HubShared => hubAt({ shelf: shelfWith(alice, carl, note) });

const waiting = (work: WorkId, phase: "idle" | "asked"): Room => ({
	...roomOf(work, false, 1),
	book: Book.Unmade({ phase }),
});

describe("a room waiting on its copy", () => {
	it("waits with the press when it found no copy before the shelf came", () => {
		const copying = shelvedAs("copying", "synced");
		const [busy] = hubStep(online, copying, waiting(ALICE, "idle"));

		expect(phaseOf(busy)).toBe("aligning");

		const [done, orders] = hubStep(copying, shelvedAs("made", "synced"), busy);

		expect(phaseOf(done)).toBe("opening");
		expect(namesOf(orders)).toStrictEqual(["OpenCopy"]);
	});

	it("opens once the press is done, though the shelf never showed it at work", () => {
		const [, orders] = hubStep(
			shelvedAs("failed", "synced"),
			shelvedAs("made", "synced"),
			waiting(ALICE, "asked")
		);

		expect(namesOf(orders)).toStrictEqual(["OpenCopy"]);
	});

	it("keeps waiting when the shelf changes but its copy has not", () => {
		const [room, orders] = hubStep(
			shelvedAs("failed", "synced"),
			shelvedAs("failed", "failed"),
			waiting(ALICE, "asked")
		);

		expect(phaseOf(room)).toBe("asked");
		expect(orders).toStrictEqual([]);
	});

	it("takes no lone copy left copying for a pair as the press at work", () => {
		const [room] = hubStep(
			online,
			shelvedAs("made", "synced"),
			waiting(CARL, "idle")
		);

		expect(phaseOf(room)).toBe("idle");
	});
});

describe("a pair aligned again", () => {
	it("closes the open book, and asks the press for it", () => {
		const shelved = hubAt({
			isOnline: false,
			shelf: shelfWith("made", "synced"),
		});

		const [asked, orders] = stepIn(
			shelved,
			inCarl,
			RoomMessage.ClickedRealign()
		);

		expect(phaseOf(asked)).toBe("asked");
		expect(requestsIn(orders)).toStrictEqual([
			HubRequest.RequestedRealignNarration({ target: CARL }),
		]);
	});

	it("frees the button again when the press refuses or fails it", () => {
		const shelved = hubAt({ shelf: shelfWith("made", "synced") });
		const [asked] = stepIn(shelved, inCarl, RoomMessage.ClickedRealign());

		const refused = {
			...shelved,
			roomAnswer: Option.some({
				work: CARL,
				kind: "remakeFailed" as const,
				seq: 1,
			}),
		};

		const [freed, orders] = hubStep(shelved, refused, asked);

		expect(phaseOf(freed)).toBe("idle");
		expect(orders).toStrictEqual([]);
	});

	it("waits with the press once it takes the remake", () => {
		const shelved = hubAt({ shelf: shelfWith("made", "synced") });
		const [asked] = stepIn(shelved, inCarl, RoomMessage.ClickedRealign());

		const taken = {
			...shelved,
			roomAnswer: Option.some({
				work: CARL,
				kind: "remakeOk" as const,
				seq: 1,
			}),
		};

		expect(phaseOf(hubStep(shelved, taken, asked)[0])).toBe("aligning");
	});

	it("says why the press could not sync it", () => {
		const hub = shelvedAs("made", "failed", "its audio is cut short");

		expect(copyFailureOf(hub, CARL)).toStrictEqual(
			Option.some("its audio is cut short")
		);
		expect(copyFailureOf(hub, ALICE)).toStrictEqual(Option.none());
	});
});

describe("a room's address", () => {
	it("names a work by its id", () => {
		const route = Option.getOrThrow(AppRoute.parse("/read/w-1c7eeddd853b"));

		expect(AppRoute.guards.Room(route)).toBeTruthy();
		expect(route).toStrictEqual(
			AppRoute.Room({ params: { work: WorkId.make("w-1c7eeddd853b") } })
		);
	});

	it("is not found when it names something else", () => {
		const route = Option.getOrThrow(AppRoute.parse("/read/Dune"));

		expect(AppRoute.guards.NotFound(route)).toBeTruthy();
	});
});

const realign = RoomMessage.RequestedConfirm({
	action: ConfirmAction.Realign({ work: CARL, title: "Dungeon Crawler Carl" }),
});

describe("shared shell primitives", () => {
	const shelved = hubAt({
		isOnline: false,
		shelf: shelfWith("made", "synced"),
	});

	it("opens and cancels the confirm dialog cleanly", () => {
		const [requested, asked] = stepIn(shelved, inCarl, realign);

		expect(Option.isSome(requested.confirm)).toBeTruthy();
		expect(asked).toStrictEqual([]);

		const [cancelled, orders] = stepIn(
			shelved,
			requested,
			RoomMessage.CancelledConfirm()
		);

		expect(Option.isNone(cancelled.confirm)).toBeTruthy();
		expect(orders).toStrictEqual([]);
	});

	it("executes the confirmed action and announces a toast", () => {
		const [confirmed, orders] = through(shelved, inCarl, [
			realign,
			RoomMessage.ConfirmedAction(),
		]);

		expect(Option.isNone(confirmed.confirm)).toBeTruthy();
		expect(namesOf(orders)).toStrictEqual([
			"RequestedRealignNarration",
			"FocusPage",
			"RequestedToast",
		]);
		expect(toastsIn(orders)).toStrictEqual([
			"Asked the press to align it again",
		]);
	});

	it("makes an edition alone's reading copy again once confirmed", () => {
		const [, orders] = through(
			hubAt({ shelf: shelfWith("made", "synced") }),
			inAlice,
			[
				RoomMessage.RequestedConfirm({
					action: ConfirmAction.Remake({
						work: ALICE,
						title: "Alice in Wonderland",
					}),
				}),
				RoomMessage.ConfirmedAction(),
			]
		);

		expect(namesOf(orders)).toStrictEqual([
			"RequestedRemakeCopy",
			"FocusPage",
			"RequestedToast",
		]);
		expect(toastsIn(orders)).toStrictEqual([
			"Asked the press to make it again",
		]);
	});

	it("updates and resets appearance and toggles theme", () => {
		const appearance: Appearance = {
			...DEFAULT_APPEARANCE,
			theme: "dark",
			size: 120,
		};

		const [, changed] = stepIn(
			online,
			inCarl,
			RoomMessage.ChangedAppearance({ appearance })
		);

		expect(changed).toStrictEqual([
			HubRequest.ChangedAppearance({ appearance }),
		]);
		expect(
			stepIn(online, inCarl, RoomMessage.ResetAppearance())[1]
		).toStrictEqual([HubRequest.ResetAppearance()]);
		expect(nextToggleTheme("auto", false)).toBe("dark");
		expect(nextToggleTheme("auto", true)).toBe("light");
	});

	it("pauses, resumes, and dismisses toasts", () => {
		const shown = showToast(hubModelAs(adminAda), "Kept on this device");
		const paused = hubUpdate(shown, HubMessage.PausedToast(), []).model;
		const resumed = hubUpdate(paused, HubMessage.ResumedToast(), []).model;

		expect(Option.map(shown.toast, (toast) => toast.paused)).toStrictEqual(
			Option.some(false)
		);
		expect(Option.map(paused.toast, (toast) => toast.paused)).toStrictEqual(
			Option.some(true)
		);
		expect(Option.map(resumed.toast, (toast) => toast.paused)).toStrictEqual(
			Option.some(false)
		);
		expect(
			Option.isNone(
				hubUpdate(resumed, HubMessage.DismissedToast(), []).model.toast
			)
		).toBeTruthy();
	});

	it("extracts cover monograms skipping leading punctuation", () => {
		expect(firstLetterOf("«Truyện Kiều»")).toBe("T");
		expect(firstLetterOf('"The Odyssey"')).toBe("T");
		expect(firstLetterOf("   ")).toBe("·");
	});
});

const inSection = (path: string, span: string) =>
	Sentence.make(`${path}#${span}`);

const pairContents: Contents = audioContents({
	audio: "carl.m4b",
	sections: [
		{ path: "ch1.xhtml", title: "Chapter 1", sentences: 0 },
		{ path: "ch2.xhtml", title: "Chapter 2", sentences: 0 },
		{ path: "notes.xhtml", title: "Notes", sentences: 0 },
	],
});

const pairTimeline: Timeline = [
	{
		sentence: inSection("ch1.xhtml", "ps-1"),
		state: "aligned",
		start: 10,
		end: 14,
	},
	{
		sentence: inSection("ch1.xhtml", "ps-2"),
		state: "aligned",
		start: 14.5,
		end: 20,
	},
	{
		sentence: inSection("ch2.xhtml", "ps-1"),
		state: "aligned",
		start: 25,
		end: 30,
	},
	{
		sentence: inSection("ch2.xhtml", "ps-2"),
		state: "aligned",
		start: 30,
		end: 40,
	},
	{ sentence: inSection("notes.xhtml", "ps-1"), state: "unaligned" },
];

const inPair = (room: Partial<Room> = {}): Room => ({
	...roomOf(CARL, false, 1),
	book: Book.Open({ contents: pairContents, timeline: pairTimeline }),
	sentence: Option.some(inSection("ch1.xhtml", "ps-1")),
	time: 10,
	knowsPlace: true,
	kept: Option.some({
		sentence: inSection("ch1.xhtml", "ps-1"),
		time: null,
		page: null,
		progress: null,
		at: 1000,
	}),
	...room,
});

describe("skipping in a pair", () => {
	it("stops at the end of what was read aloud", () => {
		const [room, orders] = stepIn(
			online,
			inPair({ time: 35 }),
			RoomMessage.ClickedSkip({ seconds: 30 })
		);

		expect(room.time).toBe(40);
		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch2.xhtml", "ps-2"))
		);
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 40,
			play: false,
		});
	});

	it("plays on from where a paused skip landed, and keeps it", () => {
		const [room, orders] = through(online, inPair(), [
			RoomMessage.ClickedSkip({ seconds: 21 }),
			RoomMessage.Ticked({ time: 31, at: 2000 }),
			RoomMessage.ClickedPlay(),
		]);

		expect(room.time).toBe(31);
		expect(namesOf(orders)).toStrictEqual(["Play"]);
		expect(room.kept).toMatchObject(
			Option.some({ sentence: inSection("ch2.xhtml", "ps-2"), time: 31 })
		);
	});

	it("stops at the beginning", () => {
		const [room] = stepIn(
			online,
			inPair({ time: 5 }),
			RoomMessage.ClickedSkip({ seconds: -15 })
		);

		expect(room.time).toBe(0);
	});

	it("moves by the seconds asked within the book", () => {
		const [room] = stepIn(
			online,
			inPair({ time: 20 }),
			RoomMessage.ClickedSkip({ seconds: -15 })
		);

		expect(room.time).toBe(5);
	});
});

describe("the scrubber", () => {
	it("shows where it is held without moving the audio or the place", () => {
		const [room, orders] = stepIn(
			online,
			inPair(),
			RoomMessage.ScrubbedAudio({ time: 32 })
		);

		expect(room.scrubbingTime).toStrictEqual(Option.some(32));
		expect(room.time).toBe(10);
		expect(orders).toStrictEqual([]);
	});

	it("moves the audio and keeps the place once when let go", () => {
		const [room, orders] = through(online, inPair(), [
			RoomMessage.ScrubbedAudio({ time: 31 }),
			RoomMessage.ScrubbedAudio({ time: 32 }),
			RoomMessage.CommittedScrub({ time: 32, at: 5000 }),
		]);

		expect(room.scrubbingTime).toStrictEqual(Option.none());
		expect(room.time).toBe(32);
		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch2.xhtml", "ps-2"))
		);
		expect(namesOf(orders)).toStrictEqual([
			"Seek",
			"FetchSection",
			"FetchSection",
			"Show",
			"KeptPlace",
			"Announce",
		]);
		expect(keptIn(orders)).toStrictEqual([
			{
				sentence: inSection("ch2.xhtml", "ps-2"),
				time: 32,
				page: null,
				progress: 0.8,
				at: 5000,
			},
		]);
	});

	it.each([
		RoomMessage.CommittedScrub({ time: 32, at: 5000 }),
		RoomMessage.ClickedSkip({ seconds: 30 }),
		RoomMessage.ClickedPlay(),
	])("waits for the saved place before acting on $_tag", (action) => {
		const cold = inPair({ knowsPlace: false, sentence: Option.none() });

		expect(stepIn(online, cold, action)).toStrictEqual([cold, []]);
	});

	it("goes no further than the book", () => {
		const [room] = stepIn(
			online,
			inPair(),
			RoomMessage.CommittedScrub({ time: 900, at: 5000 })
		);

		expect(room.time).toBe(40);
	});
});

describe("the speed", () => {
	it("is set within its bounds", () => {
		const [fast, orders] = stepIn(
			online,
			inPair(),
			RoomMessage.SetSpeed({ rate: 9 })
		);

		expect(fast.rate).toBe(2.5);
		expect(namesOf(orders)).toStrictEqual([
			"SetRate",
			"SaveRate",
			"ChangedRate",
			"RequestedAnnouncement",
		]);
		expect(
			stepIn(online, inPair(), RoomMessage.SetSpeed({ rate: 0.2 }))[0].rate
		).toBe(0.75);
	});

	it("is remembered for the next book opened", () => {
		const [, orders] = stepIn(
			online,
			inPair(),
			RoomMessage.SetSpeed({ rate: 1.5 })
		);

		const rate = requestsIn(orders).find(HubRequest.guards.ChangedRate);
		const hub = hubModelAs(adminAda);

		const sped = hubUpdate(
			hub,
			HubMessage.ChangedRate({ rate: rate?.rate ?? 1 }),
			[]
		).model;

		const [next] = seat(hubShared(sped), roomOf(ALICE, false, 1));

		expect(sped.rate).toBe(1.5);
		expect(next.work).toBe(ALICE);
		expect(next.rate).toBe(1.5);
	});

	it("is given to the player whenever it starts", () => {
		const [, orders] = stepIn(
			online,
			inPair({ rate: 1.25 }),
			RoomMessage.Played({ at: 5000 })
		);

		const first = orders.find(isIssued);

		expect(first?.name).toBe("SetRate");
		expect(first?.args).toStrictEqual({ rate: 1.25 });
	});
});

const asleepIn = (room: Room, minutes: number): Room =>
	stepIn(
		online,
		room,
		RoomMessage.SetSleepTimer({
			minutes: Option.some(minutes),
			endOfChapter: false,
		})
	)[0];

const endOfChapter = RoomMessage.SetSleepTimer({
	minutes: Option.none(),
	endOfChapter: true,
});

describe("the sleep timer", () => {
	it("starts counting from the first reading of the clock", () => {
		const chosen = asleepIn(inPair({ isPlaying: true }), 15);

		const [started] = stepIn(
			online,
			chosen,
			RoomMessage.SleepTimerTicked({ now: 1000 })
		);

		expect(chosen.sleepMinutes).toStrictEqual(Option.some(15));
		expect(chosen.sleepEndsAt).toStrictEqual(Option.none());
		expect(started.sleepEndsAt).toStrictEqual(Option.some(901_000));
		expect(started.sleepLeft).toStrictEqual(Option.some(15));
	});

	it("counts the minutes left down", () => {
		const [later, orders] = through(
			online,
			asleepIn(inPair({ isPlaying: true }), 15),
			[
				RoomMessage.SleepTimerTicked({ now: 1000 }),
				RoomMessage.SleepTimerTicked({ now: 601_000 }),
			]
		);

		expect(later.sleepLeft).toStrictEqual(Option.some(5));
		expect(orders).toStrictEqual([]);
	});

	it("pauses the audio when its time is up", () => {
		const [ended, orders] = through(
			online,
			asleepIn(inPair({ isPlaying: true }), 15),
			[
				RoomMessage.SleepTimerTicked({ now: 1000 }),
				RoomMessage.SleepTimerFired(),
			]
		);

		expect(namesOf(orders)).toStrictEqual(["RequestedToast", "Pause"]);
		expect(ended.sleepMinutes).toStrictEqual(Option.none());
		expect(ended.sleepEndsAt).toStrictEqual(Option.none());
		expect(ended.sleepLeft).toStrictEqual(Option.none());
	});

	it("pauses from the audio's own clock when no timer could fire", () => {
		const [early, soon] = through(
			online,
			asleepIn(inPair({ isPlaying: true }), 15),
			[
				RoomMessage.SleepTimerTicked({ now: 1000 }),
				RoomMessage.Ticked({ time: 10.5, at: 900_000 }),
			]
		);

		const [due, orders] = stepIn(
			online,
			early,
			RoomMessage.Ticked({ time: 11, at: 901_000 })
		);

		expect(namesOf(soon)).not.toContain("Pause");
		expect(namesOf(orders)).toContain("Pause");
		expect(due.sleepMinutes).toStrictEqual(Option.none());
	});

	it("pauses nothing that is not playing", () => {
		const [ended, orders] = stepIn(
			online,
			asleepIn(inPair(), 15),
			RoomMessage.SleepTimerFired()
		);

		expect(orders).toStrictEqual([]);
		expect(ended.sleepMinutes).toStrictEqual(Option.none());
	});

	it("is turned off", () => {
		const [off] = stepIn(
			online,
			asleepIn(inPair(), 30),
			RoomMessage.SetSleepTimer({ minutes: Option.none(), endOfChapter: false })
		);

		expect(off.sleepMinutes).toStrictEqual(Option.none());
		expect(off.sleepEndOfChapter).toBeFalsy();
	});

	it("pauses when the chapter being spoken ends", () => {
		const [armed] = stepIn(
			online,
			inPair({
				isPlaying: true,
				time: 24.9,
				sentence: Option.some(inSection("ch1.xhtml", "ps-2")),
			}),
			endOfChapter
		);

		const [within, before] = stepIn(
			online,
			armed,
			RoomMessage.Ticked({ time: 24.95, at: 2000 })
		);

		const [over, orders] = stepIn(
			online,
			within,
			RoomMessage.Ticked({ time: 25.1, at: 2100 })
		);

		expect(armed.sleepEndOfChapter).toBeTruthy();
		expect(namesOf(before)).not.toContain("Pause");
		expect(namesOf(orders)).toContain("Pause");
		expect(over.sleepEndOfChapter).toBeFalsy();
	});

	it("does not pause when you move to another chapter yourself", () => {
		const [moved, orders] = through(
			online,
			inPair({ isPlaying: true, time: 12 }),
			[endOfChapter, RoomMessage.Ticked({ time: 31, at: 2000 })]
		);

		expect(namesOf(orders)).not.toContain("Pause");
		expect(moved.sleepEndOfChapter).toBeTruthy();
	});
});

const playing = (): Room =>
	inPair({
		isPlaying: true,
		time: 19,
		sentence: Option.some(inSection("ch1.xhtml", "ps-2")),
		kept: Option.some({
			sentence: inSection("ch1.xhtml", "ps-2"),
			time: null,
			page: null,
			progress: null,
			at: 1000,
		}),
	});

describe("following the spoken sentence", () => {
	it("turns to the section being spoken and brings the sentence into view", () => {
		const [room, orders] = stepIn(
			online,
			playing(),
			RoomMessage.Ticked({ time: 25.1, at: 2000 })
		);

		expect(room.shown).toBe(1);
		expect(namesOf(orders)).toStrictEqual([
			"FetchSection",
			"FetchSection",
			"Follow",
			"Announce",
		]);
	});

	it("yields when you scroll away, and leaves the page you are on", () => {
		const [yielded] = stepIn(online, playing(), RoomMessage.YieldedFollow());

		const [room, orders] = stepIn(
			online,
			yielded,
			RoomMessage.Ticked({ time: 25.1, at: 2000 })
		);

		expect(yielded.isFollowing).toBeFalsy();
		expect(room.shown).toBe(0);
		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch2.xhtml", "ps-1"))
		);
		expect(namesOf(orders)).toStrictEqual(["Announce"]);
	});

	it("resumes from the pill, back at the section being spoken", () => {
		const [room, orders] = through(online, playing(), [
			RoomMessage.YieldedFollow(),
			RoomMessage.Ticked({ time: 25.1, at: 2000 }),
			RoomMessage.ClickedBackToPlaying(),
		]);

		expect(room.isFollowing).toBeTruthy();
		expect(room.shown).toBe(1);
		expect(namesOf(orders)).toStrictEqual([
			"FetchSection",
			"FetchSection",
			"Follow",
		]);
	});

	it("resumes when the audio is played again", () => {
		const [room] = through(online, playing(), [
			RoomMessage.YieldedFollow(),
			RoomMessage.Played({ at: 5000 }),
		]);

		expect(room.isFollowing).toBeTruthy();
		expect(room.isPlaying).toBeTruthy();
	});

	it("yields when you choose another chapter while it plays", () => {
		const [room] = through(online, playing(), [
			RoomMessage.OpenedPanel({ panel: "toc", fromPlayerSheet: false }),
			RoomMessage.ClickedChapter({ index: 2 }),
		]);

		expect(room.shown).toBe(2);
		expect(room.isFollowing).toBeFalsy();
		expect(room.returnChapter).toStrictEqual(Option.none());
		expect(room.openPanel).toStrictEqual(Option.none());
	});

	it("plays from the sentence you press, and follows again", () => {
		const [room, orders] = through(online, playing(), [
			RoomMessage.YieldedFollow(),
			RoomMessage.PressedSentence({ id: "ps-1", at: 3000 }),
		]);

		expect(room.isFollowing).toBeTruthy();
		expect(room.time).toBe(10);
		expect(namesOf(orders)).toStrictEqual([
			"KeptPlace",
			"FetchSection",
			"FetchSection",
			"Seek",
			"Show",
		]);
	});
});

const openToc = RoomMessage.OpenedPanel({
	panel: "toc",
	fromPlayerSheet: false,
});

const openMenu = RoomMessage.OpenedPanel({
	panel: "menu",
	fromPlayerSheet: false,
});

describe("the panels of a room", () => {
	it("open with the chrome showing, and take the focus", () => {
		const [opened, orders] = stepIn(
			online,
			inPair({ chromeHidden: true }),
			openToc
		);

		expect(opened.openPanel).toStrictEqual(Option.some("toc"));
		expect(opened.chromeHidden).toBeFalsy();
		expect(namesOf(orders)).toStrictEqual(["EnterPanel"]);
	});

	it("measures the audio once, when the menu offers to keep it", () => {
		const [menu, orders] = stepIn(online, inPair(), openMenu);

		expect(namesOf(orders)).toStrictEqual(["EnterPanel", "MeasureCopy"]);

		const [measured] = stepIn(
			online,
			menu,
			RoomMessage.MeasuredCopy({ work: menu.work, bytes: 620_000_000 })
		);

		expect(measured.keepBytes).toStrictEqual(Option.some(620_000_000));

		const [, again] = through(online, measured, [openMenu, openMenu]);

		const [, away] = stepIn({ ...online, isOnline: false }, inPair(), openMenu);

		expect(namesOf(again)).not.toContain("MeasureCopy");
		expect(namesOf(away)).not.toContain("MeasureCopy");
	});

	it("give way to the next one opened, which closes when asked for again", () => {
		const [menu] = through(online, inPair(), [openToc, openMenu]);
		const [again, orders] = stepIn(online, menu, openMenu);

		expect(menu.openPanel).toStrictEqual(Option.some("menu"));
		expect(again.openPanel).toStrictEqual(Option.none());
		expect(namesOf(orders)).toStrictEqual(["FocusOn"]);
	});

	it("return to the player sheet they were opened from", () => {
		const [speed] = through(online, inPair(), [
			RoomMessage.OpenedPanel({ panel: "player", fromPlayerSheet: false }),
			RoomMessage.OpenedPanel({ panel: "speed", fromPlayerSheet: true }),
		]);

		const [closed] = stepIn(online, speed, RoomMessage.ClosedPanels());
		const [collapsed] = stepIn(online, closed, RoomMessage.ClosedPanels());

		expect(speed.openPanel).toStrictEqual(Option.some("speed"));
		expect(closed.openPanel).toStrictEqual(Option.some("player"));
		expect(collapsed.openPanel).toStrictEqual(Option.none());
	});

	it("close on Escape, which otherwise brings the chrome back", () => {
		const escape = RoomMessage.PressedRoomKey({ key: "Escape" });
		const [escaped] = through(online, inPair(), [openToc, escape]);
		const [shown] = stepIn(online, inPair({ chromeHidden: true }), escape);

		expect(escaped.openPanel).toStrictEqual(Option.none());
		expect(shown.chromeHidden).toBeFalsy();
	});

	it("keep the chrome while one is open", () => {
		const [room] = through(online, inPair(), [
			openToc,
			RoomMessage.SetChromeHidden({ hidden: true }),
		]);

		expect(room.chromeHidden).toBeFalsy();
	});
});

const lookedUp = (): Step =>
	through(online, inPair(), [
		openToc,
		RoomMessage.ClickedChapter({ index: 1 }),
	]);

describe("choosing a chapter from the contents", () => {
	it("closes the contents, shows the chapter and offers the way back", () => {
		const [room, orders] = lookedUp();

		expect(room.shown).toBe(1);
		expect(room.openPanel).toStrictEqual(Option.none());
		expect(room.returnChapter).toStrictEqual(Option.some(0));
		expect(namesOf(orders)).toStrictEqual([
			"FetchSection",
			"FetchSection",
			"ToTop",
			"FocusOn",
			"RequestedAnnouncement",
		]);
	});

	it("leaves your place where it was", () => {
		const [room, orders] = lookedUp();

		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch1.xhtml", "ps-1"))
		);
		expect(keptIn(orders)).toStrictEqual([]);
	});

	it("goes back to the sentence your place is at", () => {
		const [room, orders] = stepIn(
			online,
			lookedUp()[0],
			RoomMessage.ClickedReturnChapter()
		);

		expect(room.shown).toBe(0);
		expect(room.returnChapter).toStrictEqual(Option.none());
		expect(namesOf(orders)).toStrictEqual(["FetchSection", "Show"]);
	});

	it("keeps your place while you only look at the other chapter", () => {
		const [room, orders] = stepIn(
			online,
			lookedUp()[0],
			RoomMessage.ReadTo({ id: "ps-2", at: 4000 })
		);

		expect(room.returnChapter).toStrictEqual(Option.some(0));
		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch1.xhtml", "ps-1"))
		);
		expect(orders).toStrictEqual([]);
	});

	it("takes the new chapter as your place once you press a sentence in it", () => {
		const [room, orders] = through(online, lookedUp()[0], [
			RoomMessage.PressedSentence({ id: "ps-2", at: 4000 }),
			RoomMessage.Played({ at: 4200 }),
		]);

		expect(room.returnChapter).toStrictEqual(Option.none());
		expect(keptIn(orders).map(({ sentence }) => sentence)).toStrictEqual([
			inSection("ch2.xhtml", "ps-2"),
		]);
	});

	it("offers no way back from the turns at the foot of a chapter", () => {
		const [room] = stepIn(
			online,
			inPair(),
			RoomMessage.ClickedChapter({ index: 1 })
		);

		expect(room.returnChapter).toStrictEqual(Option.none());
	});
});

const readOn = RoomMessage.ReadTo({ id: "ps-2", at: 4000 });

describe("reading on by scrolling", () => {
	it("keeps the sentence at the top of the page as your place", () => {
		const [, orders] = stepIn(online, inPair(), readOn);

		expect(keptIn(orders).map(({ sentence }) => sentence)).toStrictEqual([
			inSection("ch1.xhtml", "ps-2"),
		]);
	});

	it("keeps nothing before your place is known", () => {
		const [, orders] = stepIn(online, inPair({ knowsPlace: false }), readOn);

		expect(orders).toStrictEqual([]);
	});

	it("keeps nothing while a panel is open or the audio plays", () => {
		const [, aside] = through(online, inPair(), [
			RoomMessage.OpenedPanel({ panel: "aa", fromPlayerSheet: false }),
			readOn,
		]);

		expect(keptIn(aside)).toStrictEqual([]);
		expect(
			keptIn(stepIn(online, inPair({ isPlaying: true }), readOn)[1])
		).toStrictEqual([]);
	});
});

const press = (room: Room, key: RoomKey, hub: HubShared = online): Step =>
	stepIn(hub, room, RoomMessage.PressedRoomKey({ key }));

const resizedBy = (hub: HubShared, orders: Commands): HubShared => {
	const [last] = requestsIn(orders)
		.filter(HubRequest.guards.ChangedAppearance)
		.toReversed();

	return last === undefined ? hub : { ...hub, appearance: last.appearance };
};

const sizesFrom = (room: Room, keys: ReadonlyArray<RoomKey>) => {
	const sizes: Array<number> = [];
	let hub = online;

	for (const key of keys) {
		hub = resizedBy(hub, press(room, key, hub)[1]);
		sizes.push(hub.appearance.size);
	}

	return sizes;
};

const listenedTo = (time: number): Room =>
	stepIn(online, playing(), RoomMessage.Paused({ time, at: 2000 }))[0];

const turn = (by: number) => RoomMessage.TurnedTextPage({ by });

const placeAt = (sentence: Sentence | null, time: number | null) => ({
	sentence,
	time,
	page: null,
	progress: 0.4,
	at: 2000,
});

const reopenedAt = (place: ReturnType<typeof placeAt>): Step =>
	through(online, inPair({ sentence: Option.none(), knowsPlace: false }), [
		RoomMessage.ReceivedPlace({
			work: CARL,
			state: Option.some({ place: { ...place, device: "studio" } }),
			cursor: 1,
		}),
	]);

describe("browsing away from where you paused", () => {
	const second = inSection("ch1.xhtml", "ps-2");

	it("keeps the sentence and the exact time through page turns and back", () => {
		const paused = listenedTo(17.3);

		const browse = [
			turn(1),
			RoomMessage.ReadTo({ id: "ps-1", at: 3000 }),
			turn(-1),
			RoomMessage.ReadTo({ id: "ps-1", at: 4000 }),
			RoomMessage.MeasuredPages({ count: 5, page: 0 }),
			RoomMessage.ReadTo({ id: "ps-1", at: 5000, byHand: true }),
		];

		const [room] = through(online, paused, browse);
		const orders = ordersOf(online, paused, browse);

		expect(room.sentence).toStrictEqual(Option.some(second));
		expect(room.time).toBe(17.3);
		expect(room.kept).toStrictEqual(paused.kept);
		expect(new Set(namesOf(orders))).toStrictEqual(new Set(["FetchSection"]));
	});

	it("plays on from the exact time, back on the page being spoken", () => {
		const [away] = through(online, listenedTo(17.3), [
			turn(1),
			RoomMessage.ReadTo({ id: "ps-1", at: 3000 }),
		]);

		const [, play] = stepIn(online, away, RoomMessage.ClickedPlay());

		const [room, orders] = stepIn(
			online,
			away,
			RoomMessage.Played({ at: 4000 })
		);

		expect(away.shown).toBe(1);
		expect(namesOf(play)).toStrictEqual(["Play"]);
		expect(room.shown).toBe(0);
		expect(room.time).toBe(17.3);
		expect(commandNamed(orders, "Show")?.args).toMatchObject({ id: "ps-2" });
	});

	it("goes back to it while paused, without playing or seeking", () => {
		const [away] = stepIn(online, listenedTo(17.3), turn(1));

		const [room, orders] = stepIn(
			online,
			away,
			RoomMessage.ClickedBackToPlaying()
		);

		expect(offersBackToAudio(away)).toBeTruthy();
		expect(offersBackToAudio(room)).toBeFalsy();
		expect(room.shown).toBe(0);
		expect(commandNamed(orders, "Follow")?.args).toStrictEqual({ id: "ps-2" });
		expect(namesOf(orders)).not.toContain("Seek");
	});

	it("leaves the page you browsed to when the app comes back into view", () => {
		const [, orders] = through(online, listenedTo(17.3), [
			turn(1),
			RoomMessage.PageVisible({ at: 5000 }),
		]);

		expect(namesOf(orders)).not.toContain("Show");
	});

	it("says the way back once, by the chapter after looking one up", () => {
		const [away] = through(online, listenedTo(17.3), [
			openToc,
			RoomMessage.ClickedChapter({ index: 1 }),
			turn(1),
		]);

		expect(away.returnChapter).toStrictEqual(Option.some(0));
		expect(offersBackToAudio(away)).toBeFalsy();
	});

	it("watches for scrolling away and back while paused", () => {
		const context = {
			appearance: { ...DEFAULT_APPEARANCE, readingMode: "scroll" as const },
		};

		const keysOf = (room: Room) =>
			roomSubscriptions(room, context).map((found) => found !== false);

		const before = inPair();
		const there = listenedTo(17.3);
		const [away] = stepIn(online, there, RoomMessage.YieldedFollow());

		expect(away.isFollowing).toBeFalsy();
		expect([before, there, away].map((room) => keysOf(room)[4])).toStrictEqual([
			false,
			true,
			false,
		]);
		expect([before, there, away].map((room) => keysOf(room)[5])).toStrictEqual([
			false,
			false,
			true,
		]);
	});
});

describe("opening a pair where you paused", () => {
	const second = inSection("ch1.xhtml", "ps-2");

	it("seeks to the exact time kept inside the sentence", () => {
		const [paused, kept] = stepIn(
			online,
			playing(),
			RoomMessage.Paused({ time: 17.3, at: 2000 })
		);

		const [room, orders] = reopenedAt(placeAt(second, 17.3));

		expect(keptIn(kept)).toStrictEqual([placeAt(second, 17.3)]);
		expect(room.sentence).toStrictEqual(paused.sentence);
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 17.3,
			play: false,
		});
	});

	it("still keeps to that time when you browse after opening it", () => {
		const [room] = reopenedAt(placeAt(second, 17.3));

		const [browsed, later] = through(online, room, [
			turn(1),
			RoomMessage.ReadTo({ id: "ps-1", at: 3000 }),
		]);

		expect(browsed.time).toBe(17.3);
		expect(keptIn(later)).toStrictEqual([]);
	});

	it("takes the sentence over a time from another alignment", () => {
		const [room] = reopenedAt(placeAt(second, 33));

		expect(room.sentence).toStrictEqual(Option.some(second));
		expect(room.time).toBe(14.5);
	});

	it("never saves the automatic seek to a replacement recording", () => {
		const [room] = reopenedAt(placeAt(second, 33));

		const [, echo] = stepIn(
			online,
			room,
			RoomMessage.Ticked({ time: 14.5, at: 3000 })
		);

		expect(keptIn(echo)).toStrictEqual([]);

		const [last] = reopenedAt(placeAt(inSection("ch2.xhtml", "ps-2"), 150));

		expect(last.time).toBe(30);
	});

	it("saves a time before the first spoken sentence and reopens there", () => {
		const [room] = stepIn(
			online,
			listenedTo(17.3),
			RoomMessage.ClickedSkip({ seconds: -12 })
		);

		const [, saves] = stepIn(
			online,
			room,
			RoomMessage.Ticked({ time: 5.3, at: 7000 })
		);

		expect(keptIn(saves)).toMatchObject([{ time: 5.3, sentence: null }]);

		const [restored, orders] = reopenedAt(placeAt(null, 5.3));

		expect(restored.time).toBe(5.3);
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 5.3,
			play: false,
		});
	});

	it.each([
		RoomMessage.Ticked({ time: 5.3, at: 7000 }),
		RoomMessage.Paused({ time: 5.3, at: 7000 }),
		RoomMessage.PageHidden({ time: 5.3, at: 7000 }),
	])(
		"clears the previous sentence on a seek into the introduction at $_tag",
		(message) => {
			const start = {
				...listenedTo(17.3),
				isPlaying: !RoomMessage.guards.Ticked(message),
			};

			const [room, saves] = stepIn(online, start, message);

			expect(room.sentence).toStrictEqual(Option.none());
			expect(keptIn(saves)).toMatchObject([{ time: 5.3, sentence: null }]);
		}
	);

	it("reads on in silence from a place nobody has listened to", () => {
		const [room] = reopenedAt(placeAt(inSection("ch1.xhtml", "ps-1"), null));
		const [, orders] = stepIn(online, room, readOn);

		expect(keptIn(orders)).toMatchObject([{ sentence: second, time: null }]);
	});

	it("offers a later time in the same sentence when it fits the recording", () => {
		const [room] = stepIn(
			online,
			listenedTo(15),
			RoomMessage.ReceivedPlace({
				work: CARL,
				state: Option.some({
					place: { ...placeAt(second, 19), at: 9000, device: "phone" },
				}),
				cursor: 2,
			})
		);

		expect(room.elsewhere).toMatchObject(Option.some({ time: 19 }));
	});

	it("ignores a sub-second change on another device in the same sentence", () => {
		const [room] = stepIn(
			online,
			listenedTo(17.3),
			RoomMessage.ReceivedPlace({
				work: CARL,
				state: Option.some({
					place: { ...placeAt(second, 18), at: 9000, device: "phone" },
				}),
				cursor: 2,
			})
		);

		expect(room.elsewhere).toStrictEqual(Option.none());
	});
});

const tapped = (id: string) => RoomMessage.PressedSentence({ id, at: 6000 });

describe("tapping a sentence in a pair", () => {
	it("plays from it at once, whether paused or playing", () => {
		for (const room of [inPair(), listenedTo(17.3), playing()]) {
			const [next, orders] = stepIn(online, room, tapped("ps-2"));

			expect(next.time).toBe(14.5);
			expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
				time: 14.5,
				play: true,
			});

			const [, started] = stepIn(
				online,
				next,
				RoomMessage.Played({ at: 6100 })
			);

			expect(keptIn([...orders, ...started])).toMatchObject([
				{ sentence: inSection("ch1.xhtml", "ps-2"), time: 14.5 },
			]);
		}
	});

	it("continues to track silent reading after the first play fails", () => {
		const [asked, orders] = stepIn(online, inPair(), tapped("ps-2"));

		expect(keptIn(orders)).toStrictEqual([]);

		const [room, saved] = through(online, asked, [
			RoomMessage.AudioFailed({ reason: "Offline" }),
			RoomMessage.ReadTo({ id: "ps-1", at: 8100 }),
		]);

		expect(room.hasListened).toBeFalsy();
		expect(keptIn(saved)).toMatchObject([
			{ sentence: inSection("ch1.xhtml", "ps-1"), time: null },
		]);
	});

	it("moves nothing in a part that is not read aloud", () => {
		const paused = { ...listenedTo(17.3), shown: 2 };

		for (const id of ["ps-1", ""]) {
			const [room, orders] = stepIn(online, paused, tapped(id));

			expect(room).toStrictEqual(paused);
			expect(toastsIn(orders)).toStrictEqual(["This part has no audio."]);
		}
	});
});

describe("the keys of a room", () => {
	it("play and pause on Space", () => {
		expect(namesOf(press(inPair(), "Space")[1])).toStrictEqual(["Play"]);
		expect(
			namesOf(press(inPair({ isPlaying: true }), "Space")[1])
		).toStrictEqual(["Pause"]);
	});

	it("skip on the arrows, back fifteen seconds and on thirty", () => {
		expect(press(inPair({ time: 20 }), "ArrowLeft")[0].time).toBe(5);
		expect(press(inPair({ time: 5 }), "ArrowRight")[0].time).toBe(35);
	});

	it("change the speed by a tenth", () => {
		expect(press(inPair(), "Period")[0].rate).toBe(1.1);
		expect(press(inPair(), "Comma")[0].rate).toBe(0.9);
	});

	it("turn chapters, and open the contents", () => {
		expect(press(inPair(), "BracketRight")[0].shown).toBe(1);
		expect(press(inPair(), "BracketLeft")[0].shown).toBe(0);
		expect(press(inPair(), "T")[0].openPanel).toStrictEqual(Option.some("toc"));
	});

	it("size the text, and set it plain again", () => {
		const [, larger] = press(inPair(), "Equal");
		const sized = resizedBy(online, larger);

		expect(sized.appearance.size).toBe(110);
		expect(namesOf(larger)).toStrictEqual([
			"ChangedAppearance",
			"RequestedAnnouncement",
		]);
		expect(
			resizedBy(sized, press(inPair(), "Zero", sized)[1]).appearance.size
		).toBe(100);
		expect(resizedBy(online, press(inPair(), "Minus")[1]).appearance.size).toBe(
			90
		);
	});

	it("step down to the smallest size and back up through plain", () => {
		expect(
			sizesFrom(inPair(), [
				"Minus",
				"Minus",
				"Minus",
				"Equal",
				"Equal",
				"Equal",
			])
		).toStrictEqual([90, 85, 85, 90, 100, 110]);
	});

	it("do nothing while a question waits for its answer", () => {
		const [asked] = stepIn(
			online,
			inPair(),
			RoomMessage.RequestedConfirm({
				action: ConfirmAction.Realign({ work: CARL, title: "Carl" }),
			})
		);

		expect(press(asked, "Space")[1]).toStrictEqual([]);
	});

	it("leave a book with audio alone unsized", () => {
		expect(
			requestsIn(press(inAlice, "Equal")[1]).filter(
				HubRequest.guards.ChangedAppearance
			)
		).toStrictEqual([]);
		expect(namesOf(press(inAlice, "Space")[1])).toStrictEqual(["Play"]);
	});
});

describe("the chrome of a reading room", () => {
	const still = { from: 500, last: 500 };

	it("hides once you have scrolled well down, and returns on a little way up", () => {
		const down = travelled(still, 590);
		const up = travelled({ from: 900, last: 900 }, 880);

		expect(chromeAfter(down, 590, false)).toBeTruthy();
		expect(chromeAfter(travelled(still, 560), 560, false)).toBeFalsy();
		expect(chromeAfter(up, 880, true)).toBeFalsy();
		expect(
			chromeAfter(travelled({ from: 900, last: 900 }, 895), 895, true)
		).toBeTruthy();
	});

	it("counts from where you turned round", () => {
		const down = travelled(travelled(still, 400), 430);

		expect(down).toStrictEqual({ from: 400, last: 430 });
		expect(chromeAfter(down, 430, false)).toBeFalsy();
	});

	it("is always there near the top", () => {
		expect(chromeAfter({ from: 300, last: 30 }, 30, true)).toBeFalsy();
	});
});

describe("a banner for a place further on elsewhere", () => {
	it("is put away without moving", () => {
		const there = inPair({
			elsewhere: Option.some({
				sentence: inSection("ch2.xhtml", "ps-1"),
				time: null,
				page: null,
				progress: null,
				at: 9000,
				device: "laptop",
			}),
		});

		const [room, orders] = stepIn(
			online,
			there,
			RoomMessage.DismissedElsewhere()
		);

		expect(room.elsewhere).toStrictEqual(Option.none());
		expect(room.shown).toBe(0);
		expect(orders).toStrictEqual([]);
	});
});

describe("a book that could not be opened", () => {
	it("is opened again when asked", () => {
		const failed: Room = {
			...roomOf(CARL, false, 1),
			book: Book.Failed({ reason: "no answer" }),
		};

		const [room, orders] = stepIn(
			offline,
			failed,
			RoomMessage.ClickedOpenAgain()
		);

		expect(phaseOf(room)).toBe("opening");
		expect(namesOf(orders)).toStrictEqual(["OpenCopy"]);
	});
});

const reportOf = (room: Room) => ({
	isListening: room.isPlaying,
	toastOver: beneathToast(room),
	panelBeside: panelBesideToast(room),
});

describe("the toast", () => {
	it("sits above whichever bar is at the bottom of the screen", () => {
		expect(toastOverOf(AppRoute.Shelf(), [reportOf(inPair())])).toBe("tabbar");
		expect(beneathToast(inPair())).toBe("dock");
		expect(panelBesideToast(inPair({ openPanel: Option.some("player") }))).toBe(
			"sheet"
		);
		expect(beneathToast(inAlice)).toBe("stage");
	});

	it("sits over the dock, which carries the way back to the audio", () => {
		expect(beneathToast(inPair({ isPlaying: true, isFollowing: false }))).toBe(
			"dock"
		);
		expect(beneathToast(inPair({ returnChapter: Option.some(0) }))).toBe(
			"dock-pill"
		);
	});

	it("drops to the foot of the page while the dock is tucked away", () => {
		expect(beneathToast(inPair({ chromeHidden: true }))).toBe("nothing");
		expect(beneathToast(inPair({ chromeHidden: true, isPlaying: true }))).toBe(
			"dock"
		);
	});
});

describe("a pair paused in the hand", () => {
	it("keeps your sentence when the paused audio only answers where it is", () => {
		const [room, orders] = stepIn(
			online,
			inPair({ sentence: Option.some(inSection("ch1.xhtml", "ps-2")) }),
			RoomMessage.Ticked({ time: 10.2, at: 2000 })
		);

		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch1.xhtml", "ps-2"))
		);
		expect(namesOf(orders)).not.toContain("Show");
	});

	it("follows the audio moved from the lock screen while paused", () => {
		const [room, orders] = stepIn(
			online,
			inPair(),
			RoomMessage.Ticked({ time: 31, at: 2000 })
		);

		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch2.xhtml", "ps-2"))
		);
		expect(commandNamed(orders, "Show")?.args).toStrictEqual({
			id: "ps-2",
			block: "center",
		});
	});

	it("reads on without moving the audio", () => {
		const [room, orders] = stepIn(online, inPair(), readOn);

		expect(room.time).toBe(10);
		expect(namesOf(orders)).not.toContain("Seek");
		expect(keptIn(orders).map(({ sentence }) => sentence)).toStrictEqual([
			inSection("ch1.xhtml", "ps-2"),
		]);
	});

	it("plays from the sentence you read on to", () => {
		const [room, orders] = through(online, inPair(), [
			readOn,
			RoomMessage.ClickedPlay(),
		]);

		expect(room.time).toBe(14.5);
		expect(namesOf(orders)).toStrictEqual(["Seek"]);
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 14.5,
			play: true,
		});
	});

	it("plays on from the audio when it is at your sentence", () => {
		const [, orders] = stepIn(online, inPair(), RoomMessage.ClickedPlay());

		expect(namesOf(orders)).toStrictEqual(["Play"]);
	});
});

describe("pausing a pair", () => {
	it("keeps the sentence the audio stopped at", () => {
		const [room, orders] = stepIn(
			online,
			playing(),
			RoomMessage.Paused({ time: 31, at: 5000 })
		);

		expect(room.isPlaying).toBeFalsy();
		expect(room.pausedAt).toStrictEqual(Option.some(5000));
		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch2.xhtml", "ps-2"))
		);
		expect(keptIn(orders).map(({ sentence }) => sentence)).toStrictEqual([
			inSection("ch2.xhtml", "ps-2"),
		]);
	});

	it("keeps nothing before your place is known", () => {
		const [room, orders] = stepIn(
			online,
			inPair({ isPlaying: true, knowsPlace: false }),
			RoomMessage.Paused({ time: 31, at: 5000 })
		);

		expect(room.isPlaying).toBeFalsy();
		expect(keptIn(orders)).toStrictEqual([]);
	});
});

describe("a pause while the socket is stale", () => {
	it("tells the hub the listening stopped", () => {
		const [, orders] = stepIn(
			hubAt({ socketStale: true }),
			playing(),
			RoomMessage.Paused({ time: 31, at: 5000 })
		);

		expect(
			requestsIn(orders).filter(HubRequest.guards.StoppedListening)
		).toStrictEqual([HubRequest.StoppedListening()]);
	});

	it("tells the hub nothing while the socket is sound", () => {
		const [, orders] = stepIn(
			online,
			playing(),
			RoomMessage.Paused({ time: 31, at: 5000 })
		);

		expect(
			requestsIn(orders).filter(HubRequest.guards.StoppedListening)
		).toStrictEqual([]);
	});
});

describe("a place watch that fails", () => {
	it("asks the hub to check the session when signed out", () => {
		const [, orders] = stepIn(
			online,
			inPair(),
			RoomMessage.FailedWatchPlace({ reason: "SignedOut" })
		);

		expect(requestsIn(orders)).toStrictEqual([HubRequest.RequestedRecheck()]);
	});

	it("tells the hub the connection was lost for any other reason", () => {
		const [, orders] = stepIn(
			online,
			inPair(),
			RoomMessage.FailedWatchPlace({ reason: "The connection failed" })
		);

		expect(requestsIn(orders)).toStrictEqual([HubRequest.LostConnection()]);
	});
});

const inRoomHub = hubModelAs(adminAda, { route: routeAt("/read/w-carl") });

const hubNamesOf = (next: {
	readonly commands: ReadonlyArray<{ readonly name: string }>;
}) => next.commands.map(({ name }) => name);

describe("the appearance kept by the hub", () => {
	it("takes a changed appearance and applies it", () => {
		const appearance: Appearance = {
			...DEFAULT_APPEARANCE,
			theme: "sepia",
			size: 130,
		};

		const next = hubUpdate(
			inRoomHub,
			HubMessage.ChangedAppearance({ appearance }),
			[]
		);

		expect(next.model.appearance).toStrictEqual(appearance);
		expect(hubNamesOf(next)).toStrictEqual(["ApplyAppearance"]);
	});

	it("goes back to the default appearance and applies it", () => {
		const next = hubUpdate(
			{
				...inRoomHub,
				appearance: { ...DEFAULT_APPEARANCE, theme: "dark", size: 80 },
			},
			HubMessage.ResetAppearance(),
			[]
		);

		expect(next.model.appearance).toStrictEqual(DEFAULT_APPEARANCE);
		expect(hubNamesOf(next)).toStrictEqual(["ApplyAppearance"]);
	});
});

const answeredWith = (
	fields: Partial<
		Omit<Parameters<typeof HubMessage.AnsweredRoomCommand>[0], "_tag">
	>
): HubMessage =>
	HubMessage.AnsweredRoomCommand({
		work: CARL,
		answer: Option.none(),
		failure: Option.none(),
		refusal: Option.none(),
		...fields,
	});

describe("a room's command carried by the hub", () => {
	const target = readingOf(ADA, CARL);

	it.each([
		[HubRequest.RequestedOpenBook({ target, at: 1000 }), "OpenBook"],
		[HubRequest.RequestedFinishBook({ target, at: 1000 }), "FinishBook"],
		[HubRequest.RequestedSetAside({ target, at: 1000 }), "SetAside"],
		[
			HubRequest.RequestedRealignNarration({ target: CARL }),
			"RealignNarration",
		],
		[HubRequest.RequestedRemakeCopy({ target: ALICE }), "RemakeCopy"],
	] as const)("runs %s for the room", (request, name) => {
		const next = hubUpdate(inRoomHub, request, []);

		expect(next.model).toStrictEqual(inRoomHub);
		expect(hubNamesOf(next)).toStrictEqual([name]);
	});

	it("says nothing when it is taken, or refused without words", () => {
		for (const failure of [Option.none(), Option.some("Rejected" as const)]) {
			const next = hubUpdate(
				inRoomHub,
				answeredWith({ failure, refusal: Option.none() }),
				[]
			);

			expect(next.model).toStrictEqual(inRoomHub);
			expect(next.commands).toStrictEqual([]);
		}
	});

	it("tells the room each answer it waits on, in turn", () => {
		const opened = hubUpdate(
			inRoomHub,
			answeredWith({ answer: Option.some("opened") }),
			[]
		);

		const failed = hubUpdate(
			opened.model,
			answeredWith({
				answer: Option.some("remakeFailed"),
				failure: Option.some("Rejected"),
			}),
			[]
		);

		expect(opened.model.roomAnswer).toStrictEqual(
			Option.some({ work: CARL, kind: "opened", seq: 1 })
		);
		expect(failed.model.roomAnswer).toStrictEqual(
			Option.some({ work: CARL, kind: "remakeFailed", seq: 2 })
		);
	});

	it("toasts a refusal from the press", () => {
		const next = hubUpdate(
			inRoomHub,
			answeredWith({
				failure: Option.some("Rejected"),
				refusal: Option.some("The press could not take it."),
			}),
			[]
		);

		expect(
			Option.map(next.model.toast, ({ message }) => message)
		).toStrictEqual(Option.some("The press could not take it."));
	});

	it("checks the session when denied, and goes offline when unanswered", () => {
		const denied = hubUpdate(
			inRoomHub,
			answeredWith({ failure: Option.some("Denied") }),
			[]
		);

		const lost = hubUpdate(
			inRoomHub,
			answeredWith({ failure: Option.some("Unknown") }),
			[]
		);

		expect(denied.model.socketStale).toBeTruthy();
		expect(hubNamesOf(denied)).toStrictEqual(["FetchMe"]);
		expect(lost.model.isOnline).toBeFalsy();
		expect(hubNamesOf(lost)).toStrictEqual(["TryAgain"]);
	});
});

describe("the reports settling while the socket is stale", () => {
	const stale = { ...inRoomHub, socketStale: true };

	it("asks who is signed in once nothing is heard", () => {
		const next = hubUpdate(stale, HubMessage.SettledReports(), [
			reportOf(inPair()),
		]);

		expect(hubNamesOf(next)).toStrictEqual(["FetchMe"]);
	});

	it("waits while a book is still heard", () => {
		const next = hubUpdate(stale, HubMessage.SettledReports(), [
			reportOf(inPair({ isPlaying: true })),
		]);

		expect(next.commands).toStrictEqual([]);
	});

	it("asks nothing while the socket is sound", () => {
		const next = hubUpdate(inRoomHub, HubMessage.SettledReports(), []);

		expect(next.commands).toStrictEqual([]);
	});
});

const pausedFor = (time: number, from: number, to: number): Step =>
	through(online, inPair({ isPlaying: true, time }), [
		RoomMessage.Paused({ time, at: from }),
		RoomMessage.Played({ at: to }),
	]);

describe("playing again after a pause", () => {
	it("goes back three seconds before playing after a long pause", () => {
		expect(rewindOf(19, 10, 1000, 40_000)).toBe(16);
	});

	it("goes on where it was after a short pause", () => {
		expect(rewindOf(19, 10, 1000, 20_000)).toBe(19);
		expect(rewindOf(19, 10, 0, 40_000)).toBe(19);
	});

	it("goes back no further than the start of the chapter", () => {
		expect(rewindOf(11, 10, 1000, 40_000)).toBe(10);
		expect(rewindOf(9, 10, 1000, 40_000)).toBe(9);
	});

	it("leaves the rewind to the player, so playing sends no second seek", () => {
		const [room, orders] = pausedFor(19, 1000, 40_000);

		expect(room.time).toBe(19);
		expect(room.pausedAt).toStrictEqual(Option.none());
		expect(namesOf(orders)).not.toContain("Seek");
	});

	it("plays from the player when pressed after a long pause", () => {
		const [, orders] = through(online, inPair({ isPlaying: true, time: 19 }), [
			RoomMessage.Paused({ time: 19, at: 1000 }),
			RoomMessage.ClickedPlay(),
		]);

		expect(namesOf(orders)).toStrictEqual(["Play"]);
	});
});

const heardToEnd = (): Room =>
	stepIn(online, playing(), RoomMessage.AudioEnded())[0];

const reading = hubAt({
	nightstand: Option.some({
		works: {
			[CARL]: { stage: "reading", at: 3000, device: "studio", progress: null },
		},
	}),
});

const endedScene = (hub: HubShared) =>
	Effect.gen(function* () {
		const s = yield* HtmlScene.make(RoomPage, { work: CARL });

		return s
			.given(
				{ room: { ...heardToEnd(), sections: {} }, seen: Option.some(hub) },
				undefined,
				[[HubKey, hub]]
			)
			.expectMount(ConfirmBackdrop())
			.expectMount(Listen())
			.expectMount(Paginate({ playsOnTap: true }))
			.expectMount(Scrub());
	});

describe("the end of the audio", () => {
	it("forgets the pause, so the end is not rewound from", () => {
		const [room] = through(online, playing(), [
			RoomMessage.Paused({ time: 39, at: 1000 }),
			RoomMessage.AudioEnded(),
		]);

		expect(room.audioEnded).toBeTruthy();
		expect(room.pausedAt).toStrictEqual(Option.none());
	});

	it("plays the book again from its start when play is pressed", () => {
		const [room, orders] = stepIn(
			online,
			heardToEnd(),
			RoomMessage.ClickedPlay()
		);

		expect(room.audioEnded).toBeFalsy();
		expect(room.time).toBe(10);
		expect(room.shown).toBe(0);
		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch1.xhtml", "ps-1"))
		);
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 10,
			play: true,
		});
	});

	it.for([
		["skipping back", RoomMessage.ClickedSkip({ seconds: -15 })],
		["scrubbing", RoomMessage.CommittedScrub({ time: 20, at: 9000 })],
		[
			"pressing a sentence",
			RoomMessage.PressedSentence({ id: "ps-1", at: 9000 }),
		],
		["marking it finished", RoomMessage.ClickedFinish()],
	] as const)("puts the banner away on %s", ([, message]) => {
		expect(stepIn(online, heardToEnd(), message)[0].audioEnded).toBeFalsy();
	});

	it.effect(
		"says the end was heard, with no finish to mark off the nightstand",
		() =>
			Effect.gen(function* () {
				const s = yield* endedScene(online);

				s.expect(
					Locator.text("You have heard the end of this book.")
				).toExist();
				s.expect(Locator.text("Mark as finished")).toBeAbsent();
			})
	);

	it.effect(
		"offers to mark it finished only while the book is being read",
		() =>
			Effect.gen(function* () {
				const s = yield* endedScene(reading);

				s.expect(Locator.text("Mark as finished")).toExist();
			})
	);
});

const placeFrom = (work: WorkId) =>
	RoomMessage.ReceivedPlace({
		work,
		state: Option.some({
			place: {
				sentence: inSection("ch2.xhtml", "ps-2"),
				time: null,
				page: null,
				progress: null,
				at: 9000,
				device: "laptop",
			},
		}),
		cursor: 1,
	});

describe("a place from the model", () => {
	it("ignores a tap while waiting for the saved place", () => {
		const cold = inPair({ knowsPlace: false, sentence: Option.none() });

		const [room, orders] = stepIn(
			online,
			cold,
			RoomMessage.PressedSentence({ id: "ps-1", at: 500 })
		);

		expect(room).toStrictEqual(cold);
		expect(orders).toStrictEqual([]);
	});

	it("is not taken for another book than the one open", () => {
		const cold = inPair({ knowsPlace: false, sentence: Option.none() });
		const [room, orders] = stepIn(online, cold, placeFrom(ALICE));

		expect(room.knowsPlace).toBeFalsy();
		expect(orders).toStrictEqual([]);
	});

	it("is waited for only once Prosody says who is signed in", () => {
		const cold = inPair({ knowsPlace: false });

		expect(placeAwaited(online, cold)).toBeTruthy();
		expect(
			placeAwaited(hubAt({ auth: AuthState.Checking() }), cold)
		).toBeFalsy();
		expect(placeAwaited(online, inPair())).toBeFalsy();
	});

	it("is not kept while playing before it is known", () => {
		const [, orders] = stepIn(
			online,
			inPair({ isPlaying: true, knowsPlace: false, kept: Option.none() }),
			RoomMessage.Ticked({ time: 12, at: 60_000 })
		);

		expect(keptIn(orders)).toStrictEqual([]);
	});
});

describe("the contents opened from the player sheet", () => {
	it("plays the chapter chosen and goes back to the sheet", () => {
		const [room, orders] = through(online, inPair(), [
			RoomMessage.OpenedPanel({ panel: "player", fromPlayerSheet: false }),
			RoomMessage.OpenedPanel({ panel: "toc", fromPlayerSheet: true }),
			RoomMessage.ClickedChapter({ index: 1 }),
		]);

		expect(room.time).toBe(25);
		expect(room.sentence).toStrictEqual(
			Option.some(inSection("ch2.xhtml", "ps-1"))
		);
		expect(room.openPanel).toStrictEqual(Option.some("player"));
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 25,
			play: false,
		});
	});
});

describe("the chapter buttons of the lock screen", () => {
	it("move the audio to the next chapter read aloud", () => {
		const [room, orders] = stepIn(
			online,
			playing(),
			RoomMessage.PressedMediaChapter({ by: 1 })
		);

		expect(room.time).toBe(25);
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 25,
			play: true,
		});
	});

	it("go nowhere before the first chapter", () => {
		const [room, orders] = stepIn(
			online,
			playing(),
			RoomMessage.PressedMediaChapter({ by: -1 })
		);

		expect(room.time).toBe(19);
		expect(orders).toStrictEqual([]);
	});
});

describe("the sleep timer at speed", () => {
	it("pauses at the end of a chapter heard at two and a half times", () => {
		const [, orders] = through(online, playing(), [
			endOfChapter,
			RoomMessage.Ticked({ time: 28, at: 2000 }),
		]);

		expect(namesOf(orders)).toContain("Pause");
	});
});

describe("the audio as it plays", () => {
	it("shows that it is waiting, ready or failed", () => {
		const [waited] = stepIn(online, playing(), RoomMessage.AudioWaiting());
		const [ready] = stepIn(online, waited, RoomMessage.AudioReady());

		const [failed, orders] = stepIn(
			online,
			ready,
			RoomMessage.AudioFailed({ reason: "network" })
		);

		expect(waited.audioStatus).toBe("loading");
		expect(ready.audioStatus).toBe("playing");
		expect(failed.audioStatus).toBe("error");
		expect(failed.isPlaying).toBeFalsy();
		expect(toastsIn(orders)).toStrictEqual([
			"The audio could not play. Press play to try again.",
		]);
	});

	it("offers to mark the book finished at its end", () => {
		const ended = heardToEnd();

		expect(ended.audioEnded).toBeTruthy();
		expect(ended.isPlaying).toBeFalsy();
		expect(
			stepIn(online, ended, RoomMessage.DismissedEnd())[0].audioEnded
		).toBeFalsy();
		expect(
			stepIn(online, ended, RoomMessage.Played({ at: 9000 }))[0].audioEnded
		).toBeFalsy();
	});

	it("clears the ended state and plays from the sentence you read back to", () => {
		const [ended] = stepIn(
			online,
			inPair({
				isPlaying: true,
				shown: 1,
				time: 40,
				sentence: Option.some(inSection("ch2.xhtml", "ps-2")),
			}),
			RoomMessage.AudioEnded()
		);

		const [readEarlier] = stepIn(
			online,
			ended,
			RoomMessage.ReadTo({ id: "ps-1", at: 9100 })
		);

		const [, orders] = stepIn(online, readEarlier, RoomMessage.ClickedPlay());

		expect(readEarlier.audioEnded).toBeFalsy();
		expect(commandNamed(orders, "Seek")?.args).toStrictEqual({
			time: 25,
			play: true,
		});
	});
});

describe("a room put away and brought back", () => {
	it("keeps the place at once when hidden while playing", () => {
		const [, orders] = stepIn(
			online,
			playing(),
			RoomMessage.PageHidden({ at: 3000 })
		);

		expect(namesOf(orders)).toContain("KeptPlace");
		expect(keptIn(orders).map(({ at }) => at)).toStrictEqual([3000]);
	});

	it("uses the player position when leaving between ticks, even across a sentence boundary", () => {
		const [, orders] = stepIn(
			online,
			playing(),
			RoomMessage.PageHidden({ at: 3000, time: 25.15 })
		);

		expect(keptIn(orders)).toMatchObject([
			{ sentence: inSection("ch2.xhtml", "ps-1"), time: 25.15 },
		]);
	});

	it("brings the matching chapter into view on returning across a boundary", () => {
		const [hidden] = stepIn(
			online,
			playing(),
			RoomMessage.PageHidden({ at: 3000, time: 25.15 })
		);

		const [room, orders] = stepIn(
			online,
			hidden,
			RoomMessage.PageVisible({ at: 4000 })
		);

		expect(room.shown).toBe(1);
		expect(namesOf(orders)).toContain("FetchSection");
	});

	it("keeps nothing when hidden while paused", () => {
		const [, orders] = stepIn(
			online,
			inPair(),
			RoomMessage.PageHidden({ at: 3000 })
		);

		expect(orders).toStrictEqual([]);
	});

	it("checks the player and shows the spoken sentence when it is back", () => {
		const [, orders] = stepIn(
			online,
			playing(),
			RoomMessage.PageVisible({ at: 3000 })
		);

		expect(namesOf(orders)).toStrictEqual(["SyncPlayer", "Announce", "Show"]);
	});
});

describe("a copy kept while its room is open", () => {
	const copy = { title: "Carl", author: "Matt Dinniman", bytes: 1000 };
	const kept = hubAt({ copies: { [CARL]: copy } });

	it("is heard from the device from then on", () => {
		const [room, orders] = hubStep(online, kept, inPair({ time: 14 }));

		expect(room.isKeptHere).toBeTruthy();
		expect(commandNamed(orders, "Reseek")?.args).toStrictEqual({ time: 14 });
	});

	it("waits for the next visit while the audio plays", () => {
		const [room, orders] = hubStep(online, kept, playing());

		expect(room.isKeptHere).toBeFalsy();
		expect(namesOf(orders)).not.toContain("Reseek");
	});

	it("is heard from the network again once removed", () => {
		const [room] = hubStep(kept, online, inPair({ isKeptHere: true }));

		expect(room.isKeptHere).toBeFalsy();
	});
});

describe("the last room", () => {
	it("is remembered when a book is opened and forgotten on the shelf", () => {
		const [, orders] = opening(CARL);

		const left = hubUpdate(
			hubModelAs(adminAda, { route: routeAt("/read/w-carl") }),
			HubMessage.ChangedRoute({ route: AppRoute.Shelf() }),
			[]
		);

		expect(namesOf(orders)).toContain("RememberRoom");
		expect(left.commands.map(({ name }) => name)).toContain("ForgetRoom");
	});
});

const fetched = Section.Fetched({
	html: '<p><span id="ps-1">One.</span> <span id="ps-2">Two.</span></p>',
});

describe("the room page as a story", () => {
	it.effect("opens its copy and remembers the room when it mounts", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(RoomPage, { work: CARL });

			s.shared(HubKey, online)
				.expectExact(SeatRoom, OpenCopy, RememberRoom)
				.resolve(SeatRoom, RoomMessage.Seated())
				.resolve(OpenCopy, RoomMessage.FoundUnmade({ work: CARL }))
				.resolve(RememberRoom, Component.noop);

			assert.isTrue(Book.guards.Unmade(s.model.room.book));
		})
	);

	it.effect("seeks to a pressed sentence and sends its place to the hub", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(RoomPage, { work: CARL });

			s.given(
				{
					room: inPair({
						hasListened: true,
						sections: { "ch1.xhtml": fetched, "ch2.xhtml": fetched },
					}),
					seen: Option.some(online),
				},
				undefined,
				[[HubKey, online]]
			)
				.send(RoomMessage.PressedSentence({ id: "ps-2", at: 3000 }))
				.sent(
					HubKey,
					HubRequest.KeptPlace({
						work: CARL,
						place: {
							sentence: inSection("ch1.xhtml", "ps-2"),
							time: 14.5,
							page: null,
							progress: 0.4,
							at: 3000,
						},
					})
				)
				.expectExact(Seek, Show)
				.resolve(Seek, Component.noop)
				.resolve(Show, Component.noop);

			assert.strictEqual(s.model.room.time, 14.5);
		})
	);

	it.effect(
		"asks the press to align it again once the question is confirmed",
		() =>
			Effect.gen(function* () {
				const s = yield* Story.make(RoomPage, { work: CARL });

				s.given({ room: inCarl, seen: Option.some(online) }, undefined, [
					[HubKey, online],
				])
					.send(realign)
					.send(RoomMessage.ConfirmedAction())
					.sent(HubKey, HubRequest.RequestedRealignNarration({ target: CARL }))
					.sent(
						HubKey,
						HubRequest.RequestedToast({
							message: "Asked the press to align it again",
							action: Option.none(),
						})
					)
					.expectExact(FocusPage)
					.resolve(FocusPage, Component.noop);

				assert.strictEqual(phaseOf(s.model.room), "asked");
			})
	);

	it.effect("stops listening for room keys while the question is open", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(RoomPage, { work: CARL });

			s.given({ room: inPair(), seen: Option.some(online) }, undefined, [
				[HubKey, online],
			]);

			assert.include(s.subscriptions, 'roomKeys:"synced",true');

			s.send(realign);

			assert.notInclude(s.subscriptions.join(" "), "roomKeys");
		})
	);
});
