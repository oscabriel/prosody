import { assert, describe, expect, it } from "@effect/vitest";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import type { PlaceAt } from "@prosody/domain/Reading/Sentence";
import { Option } from "effect";

import { hubShared } from "../src/Hub.ts";
import { HubRequest } from "../src/HubContract.ts";
import type { HubModel, HubShared } from "../src/HubContract.ts";
import { nowPlaying } from "../src/LockScreen.ts";
import { Book, Section } from "../src/Model.ts";
import type { RoomPanel } from "../src/Model.ts";
import { keepingOf } from "../src/Moves.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import type { Room } from "../src/RoomContract.ts";
import { hasSyncCue, isPreparing, offersSwitch } from "../src/Rooms.ts";
import { updateRoom } from "../src/RoomUpdate.ts";
import { isCommand, kindIn, requestsIn, roomOf } from "../src/Steps.ts";
import type { Commands } from "../src/Steps.ts";
import { beneathToast } from "../src/Ui.ts";
import { ALICE, audioContents, hubModelAs, routeAt } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

type SyncState = "syncing" | "synced" | "failed";

const shelfAs = (state: SyncState): HubShared["shelf"] =>
	Option.some({
		works: {
			[ALICE]: {
				title: "Alice in Wonderland",
				author: "Lewis Carroll",
				shelfmark: Shelfmark.make("Lewis Carroll/Alice in Wonderland"),
				text: true,
				audio: true,
				pages: false,
			},
		},
		syncs: { [ALICE]: { state, note: "" } },
		copies: {},
	});

const hubAs = (
	state: SyncState,
	overrides: Partial<HubModel> = {}
): HubShared =>
	hubShared(
		hubModelAs(adminAda, {
			route: routeAt("/read/w-alice"),
			shelf: shelfAs(state),
			...overrides,
		})
	);

const syncing = hubAs("syncing");

const synced = hubAs("synced");

const at = (path: string, span: string) => Sentence.make(`${path}#${span}`);

const pair: Contents = audioContents({
	audio: "alice.m4b",
	sections: [
		{ path: "ch1.xhtml", title: "Chapter 1", sentences: 2 },
		{ path: "ch2.xhtml", title: "Chapter 2", sentences: 2 },
	],
});

const unsynced: Contents = {
	...pair,
	synced: false,
	chapters: [
		{ title: "Down the Rabbit-Hole", start: 0, end: 22 },
		{ title: "The Pool of Tears", start: 22, end: 40 },
	],
};

const timeline: Timeline = [
	{ sentence: at("ch1.xhtml", "ps-1"), state: "aligned", start: 10, end: 14 },
	{ sentence: at("ch1.xhtml", "ps-2"), state: "aligned", start: 14, end: 20 },
	{ sentence: at("ch2.xhtml", "ps-1"), state: "aligned", start: 25, end: 30 },
	{ sentence: at("ch2.xhtml", "ps-2"), state: "aligned", start: 30, end: 40 },
];

const placeOf = (place: Partial<PlaceAt>): PlaceAt => ({
	sentence: null,
	time: null,
	page: null,
	progress: null,
	at: 500,
	...place,
});

const openedUnsynced = RoomMessage.OpenedCopy({
	work: ALICE,
	contents: unsynced,
	timeline: [],
});

const openedSynced = RoomMessage.OpenedCopy({
	work: ALICE,
	contents: pair,
	timeline,
});

const through = (
	hub: HubShared,
	room: Room,
	messages: ReadonlyArray<RoomMessage>
): readonly [Room, Commands] => {
	let current = room;
	const orders: Array<Commands[number]> = [];

	for (const message of messages) {
		const [next, more] = updateRoom(hub, current, message);

		current = next;
		orders.push(...more);
	}

	return [current, orders];
};

const namesOf = (orders: Commands): ReadonlyArray<string> =>
	orders.map((order) => (isCommand(order) ? order.name : order._tag));

const keptIn = (orders: Commands) =>
	requestsIn(orders)
		.filter(HubRequest.guards.KeptPlace)
		.map(({ place }) => [place.sentence, place.time]);

const openAt = (place: Option.Option<PlaceAt>): Room =>
	through(
		syncing,
		{ ...roomOf(ALICE, false, 1), knowsPlace: true, knownPlace: place },
		[openedUnsynced]
	)[0];

const fresh = openAt(Option.none());

const listening = openAt(Option.some(placeOf({ time: 24 })));

const reading = openAt(
	Option.some(placeOf({ sentence: at("ch2.xhtml", "ps-2") }))
);

const toAudio = RoomMessage.SwitchedUnsyncedMode({ mode: "audio" });

const toText = RoomMessage.SwitchedUnsyncedMode({ mode: "text" });

const kindNow = (room: Room): string =>
	Option.getOrElse(kindIn(room), () => "");

describe("opening a pair that is not synced", () => {
	it("opens to read from the start, with no kept place", () => {
		const [room, orders] = through(
			syncing,
			{ ...roomOf(ALICE, false, 1), knowsPlace: true },
			[openedUnsynced]
		);

		expect(kindNow(room)).toBe("text");
		expect(room.shown).toBe(0);
		expect(namesOf(orders)).toContain("FetchSection");
		expect(namesOf(orders)).not.toContain("Seek");
	});

	it("opens at a sentence to read", () => {
		expect(kindNow(reading)).toBe("text");
		expect(reading.shown).toBe(1);
		expect(reading.sentence).toStrictEqual(
			Option.some(at("ch2.xhtml", "ps-2"))
		);
	});

	it("opens at a time to listen, and fetches no text", () => {
		const [room, orders] = through(
			syncing,
			{
				...roomOf(ALICE, false, 1),
				knowsPlace: true,
				knownPlace: Option.some(placeOf({ time: 24 })),
			},
			[openedUnsynced]
		);

		expect(kindNow(room)).toBe("audio");
		expect(room.time).toBe(24);
		expect(namesOf(orders)).toContain("Seek");
		expect(namesOf(orders)).not.toContain("FetchSection");
	});

	it("turns to the side a place from another device is on", () => {
		const elsewhere = {
			...placeOf({ time: 30, at: 900 }),
			device: "phone",
		};

		const [room] = through(
			syncing,
			{ ...reading, elsewhere: Option.some(elsewhere) },
			[RoomMessage.ClickedElsewhere()]
		);

		expect(kindNow(room)).toBe("audio");
		expect(room.time).toBe(30);
	});
});

describe("going between reading and listening", () => {
	it("goes to the audio where it was, and keeps nothing by itself", () => {
		const [room, orders] = through(syncing, reading, [
			toAudio,
			RoomMessage.Ticked({ time: 0, at: 1000 }),
		]);

		expect(kindNow(room)).toBe("audio");
		expect(keptIn(orders)).toStrictEqual([]);
		expect(namesOf(orders)).toContain("Seek");
	});

	it("pauses and keeps the time when it leaves playing audio", () => {
		const [playing] = through(syncing, listening, [
			RoomMessage.Played({ at: 1000 }),
		]);

		const [room, orders] = through(syncing, playing, [
			toText,
			RoomMessage.LeftAudio({ time: 26, at: 2000 }),
		]);

		expect(room).toMatchObject({
			unsyncedMode: "text",
			isPlaying: false,
			time: 26,
		});
		expect(namesOf(orders)).toStrictEqual([
			"LeaveAudio",
			"FetchSection",
			"FetchSection",
			"KeptPlace",
		]);
		expect(keptIn(orders)).toStrictEqual([[null, 26]]);
	});

	it("comes back to the sentence and to the time it left", () => {
		const [room, orders] = through(syncing, { ...reading, time: 24 }, [
			toAudio,
			toText,
			toAudio,
		]);

		expect(room.time).toBe(24);
		expect(room.sentence).toStrictEqual(Option.some(at("ch2.xhtml", "ps-2")));
		expect(namesOf(orders)).toContain("Show");
	});

	it("hears nothing more from the audio once it reads", () => {
		const [left] = through(syncing, listening, [toText]);

		const [room, orders] = through(syncing, left, [
			RoomMessage.Paused({ time: 3, at: 1000 }),
			RoomMessage.Ticked({ time: 3, at: 1000 }),
			RoomMessage.AudioFailed({ reason: "" }),
		]);

		expect(room).toStrictEqual(left);
		expect(orders).toStrictEqual([]);
		expect(nowPlaying(syncing, room)).toStrictEqual(Option.none());
	});

	it("does not lose the kept time when the text first shows a page", () => {
		const [looked, first] = through(syncing, listening, [
			toText,
			RoomMessage.ReadTo({ id: "ps-1", at: 1000 }),
		]);

		expect(keptIn(first)).toStrictEqual([]);

		const [, second] = through(syncing, looked, [
			RoomMessage.ReadTo({ id: "ps-2", at: 2000 }),
		]);

		expect(keptIn(second)).toStrictEqual([[at("ch1.xhtml", "ps-2"), null]]);
	});

	it("keeps a deliberate scroll right after leaving Listen", () => {
		const [, orders] = through(syncing, listening, [
			toText,
			RoomMessage.ReadTo({ id: "ps-2", at: 1000, byHand: true }),
		]);

		expect(keptIn(orders)).toStrictEqual([[at("ch1.xhtml", "ps-2"), null]]);
	});

	it("pauses without overwriting when accepting another device's sentence", () => {
		const remote = {
			...placeOf({ sentence: at("ch2.xhtml", "ps-1"), at: 2000 }),
			device: "Phone",
		};

		const [playing] = through(syncing, listening, [
			RoomMessage.Played({ at: 1000 }),
		]);

		const [room, orders] = through(
			syncing,
			{ ...playing, elsewhere: Option.some(remote) },
			[RoomMessage.ClickedElsewhere()]
		);

		expect(kindNow(room)).toBe("text");
		expect(room.sentence).toStrictEqual(Option.some(at("ch2.xhtml", "ps-1")));
		expect(namesOf(orders)).toContain("Pause");
		expect(namesOf(orders)).not.toContain("LeaveAudio");
		expect(keptIn(orders)).toStrictEqual([]);
	});

	it.each([
		["search", toAudio, reading, false],
		["aa", toAudio, reading, false],
		["menu", toAudio, reading, true],
		["toc", toAudio, reading, true],
		["speed", toText, listening, false],
		["sleep", toText, listening, false],
		["player", toText, listening, false],
		["menu", toText, listening, true],
	] as const)("with %s open, %o", (panel: RoomPanel, message, from, stays) => {
		const [room] = through(
			syncing,
			{ ...from, openPanel: Option.some(panel) },
			[message]
		);

		expect(Option.isSome(room.openPanel)).toBe(stays);
	});

	it("leaves a synced pair as it is", () => {
		const room: Room = {
			...roomOf(ALICE, false, 1),
			book: Book.Open({ contents: pair, timeline }),
		};

		expect(through(synced, room, [toAudio])).toStrictEqual([room, []]);
	});
});

describe("a pair that becomes synced while it is open", () => {
	it("offers the synced book only then", () => {
		expect(hasSyncCue(syncing, fresh)).toBeFalsy();
		expect(hasSyncCue(hubAs("failed"), fresh)).toBeFalsy();
		expect(hasSyncCue(synced, fresh)).toBeTruthy();
		expect(hasSyncCue(hubAs("synced", { isOnline: false }), fresh)).toBeFalsy();
	});

	it("still has the switch in the menu after the cue is dismissed", () => {
		const [dismissed] = through(synced, fresh, [
			RoomMessage.DismissedSyncCue(),
		]);

		expect(hasSyncCue(synced, dismissed)).toBeFalsy();
		expect(offersSwitch(synced, dismissed)).toBeTruthy();
	});

	it("keeps the toast above the cue", () => {
		expect(beneathToast(reading, true)).toBe("footer-pill");
		expect(beneathToast(listening, true)).toBe("footer-pill");
		expect(beneathToast(listening, false)).toBe("stage");
	});

	it("changes nothing until the reader switches", () => {
		expect(through(synced, reading, [openedSynced])).toStrictEqual([
			reading,
			[],
		]);
	});

	it("goes to the same sentence when the reader was reading", () => {
		const [room, orders] = through(synced, reading, [
			RoomMessage.ClickedSwitchToSynced(),
			openedSynced,
		]);

		expect(kindNow(room)).toBe("synced");
		expect(room).toMatchObject({ shown: 1, time: 30, isSwitching: false });
		expect(namesOf(orders)).toStrictEqual([
			"OpenCopy",
			"FetchSection",
			"Seek",
			"Show",
			"RequestedAnnouncement",
			"FocusPageIfLost",
		]);
	});

	it("plays on when the reader was listening, at the sentence being read", () => {
		const [playing] = through(synced, listening, [
			RoomMessage.Played({ at: 1000 }),
			RoomMessage.Ticked({ time: 26, at: 1100 }),
		]);

		const [room, orders] = through(synced, playing, [
			RoomMessage.ClickedSwitchToSynced(),
			openedSynced,
		]);

		expect(kindNow(room)).toBe("synced");
		expect(room).toMatchObject({ isPlaying: true, time: 26, shown: 1 });
		expect(room.sentence).toStrictEqual(Option.some(at("ch2.xhtml", "ps-1")));
		expect(namesOf(orders)).not.toContain("Seek");
	});

	it("stays at the listening time before the first aligned sentence", () => {
		const [intro] = through(synced, listening, [
			RoomMessage.Played({ at: 1000 }),
			RoomMessage.Ticked({ time: 0.5, at: 1100 }),
		]);

		const [room, orders] = through(
			synced,
			{ ...intro, sentence: Option.some(at("ch2.xhtml", "ps-1")) },
			[RoomMessage.ClickedSwitchToSynced(), openedSynced]
		);

		expect(kindNow(room)).toBe("synced");
		expect(room.time).toBe(0.5);
		expect(room.sentence).toStrictEqual(Option.none());
		expect(namesOf(orders)).not.toContain("Seek");
	});

	it("keeps the open book when the synced one cannot be opened", () => {
		const [room, orders] = through(synced, reading, [
			RoomMessage.ClickedSwitchToSynced(),
			RoomMessage.FailedOpenCopy({ work: ALICE, reason: "down" }),
		]);

		expect(room).toStrictEqual(reading);
		expect(namesOf(orders)).toStrictEqual(["OpenCopy", "RequestedToast"]);
	});
});

const preparing: Room = {
	...fresh,
	knowsPlace: true,
	book: Book.Unmade({ phase: "aligning" }),
	sentence: Option.some(at("ch1.xhtml", "ps-2")),
	knownPlace: Option.some(placeOf({ time: 24 })),
	sections: { "ch1.xhtml": Section.Fetched({ html: "" }) },
};

describe("a pair the press is still preparing", () => {
	it("is checked only while the press is at it and you are online", () => {
		expect(isPreparing(syncing, preparing)).toBeTruthy();
		expect(isPreparing(synced, preparing)).toBeFalsy();
		expect(isPreparing(syncing, fresh)).toBeFalsy();
		expect(
			isPreparing(hubAs("syncing", { isOnline: false }), preparing)
		).toBeFalsy();
	});

	it("goes on waiting when a check finds no copy", () => {
		const [room, orders] = through(syncing, preparing, [
			RoomMessage.CheckedCopy(),
			RoomMessage.FoundUnmade({ work: ALICE }),
			RoomMessage.FailedOpenCopy({ work: ALICE, reason: "down" }),
		]);

		expect(room).toStrictEqual(preparing);
		expect(namesOf(orders)).toStrictEqual(["OpenCopy"]);
	});

	it("opens at the kept place once it is prepared", () => {
		const [room] = through(syncing, preparing, [openedUnsynced]);

		expect(kindNow(room)).toBe("audio");
		expect(room.time).toBe(24);
	});

	it("waits past the synced copy that is being replaced", () => {
		expect(through(syncing, preparing, [openedSynced])).toStrictEqual([
			preparing,
			[],
		]);
	});
});

describe("keeping a pair that is not synced", () => {
	it("is not offered, and asking does nothing", () => {
		const keeping = keepingOf(syncing, reading);

		expect(keeping.isUnsynced).toBeTruthy();
		expect(keeping.canKeep).toBeFalsy();
		expect(
			through(syncing, reading, [RoomMessage.ClickedKeepCopy()])[1]
		).toStrictEqual([]);
	});

	it("is offered again once it is synced", () => {
		const [room] = through(synced, reading, [
			RoomMessage.ClickedSwitchToSynced(),
			openedSynced,
		]);

		assert.isTrue(keepingOf(synced, room).canKeep);
	});
});
