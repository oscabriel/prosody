import { assert, describe, it } from "@effect/vitest";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import type { SpeechStatus } from "@prosody/domain/Reading/Speech";
import { Option } from "effect";

import { passagesIn } from "../src/Passages.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import type { Room } from "../src/RoomContract.ts";
import { sleepAtChapterEnd } from "../src/RoomSleep.ts";
import { SpeechPhase } from "../src/SpeechModel.ts";
import { preparingOf, underwayLabel } from "../src/SpeechView.ts";
import { spotOf } from "../src/Steps.ts";
import type { Step } from "../src/Steps.ts";
import { timeOn } from "../src/Tracks.ts";
import { voiceUrlIn } from "../src/Voice.ts";
import { audioContents } from "./Fixtures.ts";
import {
	answer,
	at,
	commandNamed,
	FIRST,
	hubAt,
	keysOf,
	namesOf,
	online,
	press,
	reading,
	SECOND,
	settledIn,
	stepIn,
	textIn,
	toastsIn,
} from "./SpeechRoom.ts";

const A1 = at("ch1.xhtml", "ps-1");

const A2 = at("ch1.xhtml", "ps-2");

const A3 = at("ch1.xhtml", "ps-3");

const B1 = at("ch2.xhtml", "ps-1");

const C1 = at("ch3.xhtml", "ps-1");

const long: Contents = audioContents({
	audio: null,
	synced: false,
	sections: [
		{ path: "ch1.xhtml", title: "One", sentences: 3 },
		{ path: "ch2.xhtml", title: "Plate", sentences: 1 },
		{ path: "ch3.xhtml", title: "Three", sentences: 1 },
	],
});

const plan = [
	{ sentences: [A1, A2], spoken: true },
	{ sentences: [A3], spoken: true },
	{ sentences: [B1], spoken: false },
	{ sentences: [C1], spoken: true },
];

const whole: Timeline = [
	{ sentence: A1, state: "aligned", start: 0.5, end: 4 },
	{ sentence: A2, state: "aligned", start: 4.5, end: 9 },
	{ sentence: A3, state: "aligned", start: 10.5, end: 15 },
	{ sentence: B1, state: "unaligned" },
	{ sentence: C1, state: "aligned", start: 20.5, end: 25 },
];

const heard: ReadonlyArray<Timeline> = [
	[
		{ sentence: A1, state: "aligned", start: 0.5, end: 4 },
		{ sentence: A2, state: "aligned", start: 4.5, end: 9 },
	],
	[{ sentence: A3, state: "aligned", start: 0.5, end: 5 }],
	[],
	[{ sentence: C1, state: "aligned", start: 0.5, end: 5 }],
];

const madeOf = (
	made: ReadonlyArray<number>,
	version = FIRST
): Partial<SpeechStatus> => ({
	state: "running",
	done: made.length,
	total: 3,
	making: { version, made },
});

const took = (room: Room, message: RoomMessage): Step =>
	stepIn(online, room, message);

const takes = (room: Room, ...messages: ReadonlyArray<RoomMessage>): Room => {
	let next = room;

	for (const message of messages) {
		[next] = took(next, message);
	}

	return next;
};

const polled = (room: Room, made: ReadonlyArray<number>): Room =>
	takes(room, answer(room, madeOf(made)));

const passage = (room: Room, index: number, isHidden = false): RoomMessage =>
	RoomMessage.FetchedPassage({
		work: room.work,
		version: FIRST,
		passage: index,
		url: `blob:${index}`,
		seconds: 10,
		timeline: heard[index] ?? [],
		isHidden,
	});

const longRoom = (room: Partial<Room> = {}): Room => ({
	...reading({ sentence: Option.some(A1), ...room }),
	...openedLong(),
});

const openedLong = (): Pick<Room, "book"> => {
	const { book } = reading();

	return {
		book: "contents" in book ? { ...book, contents: long } : book,
	};
};

const plannedAt = (id: string, made: ReadonlyArray<number>): Room => {
	const settled = settledIn(online, longRoom());
	const asked = takes(settled, press(id));
	const making = polled(asked, made);

	return takes(
		making,
		RoomMessage.FetchedPlan({
			work: making.work,
			version: FIRST,
			plan,
			text: textIn(making),
		})
	);
};

const openedAt = (id: string, index: number, isHidden = false): Step => {
	const room = plannedAt(id, [index]);

	return took(room, passage(room, index, isHidden));
};

const played = RoomMessage.Played({ at: 4000 });

const paused = (time: number) => RoomMessage.Paused({ time, at: 5000 });

const ticked = (time: number) => RoomMessage.Ticked({ time, at: 4500 });

const ended = RoomMessage.AudioEnded();

const playingFirst = (): Room =>
	takes(openedAt("ps-1", 0)[0], played, ticked(timeOn(1, 5)));

const trackOf = (room: Room): number | undefined =>
	SpeechPhase.guards.Underway(room.speech.phase)
		? room.speech.phase.track
		: undefined;

const assertSought = ([, orders]: Step, time: number, play = true): void => {
	assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, { time, play });
};

const finishing = (room: Room): Room =>
	takes(room, answer(room, { state: "ready", version: FIRST }));

const wholeFor = (room: Room): RoomMessage =>
	RoomMessage.FetchedSpeech({
		work: room.work,
		turn: room.speech.turn,
		version: FIRST,
		text: textIn(room),
		timeline: whole,
		keptVersion: Option.none(),
		isPartlyKept: false,
		seen: Option.none(),
		isHidden: false,
	});

const finished = (room: Room): Step => {
	const waiting = finishing(room);

	return took(waiting, wholeFor(waiting));
};

describe("starting before narration is finished", () => {
	it("reads the plan, then the passage the reader wants", () => {
		const settled = settledIn(online, longRoom());
		const asked = takes(settled, press("ps-3"));
		const making = polled(asked, []);

		assert.include(keysOf(online, making), "speechPlan");

		const waiting = plannedAt("ps-3", [0]);

		assert.notInclude(keysOf(online, waiting), "speechPlan");
		assert.notInclude(keysOf(online, waiting), "speechPassage");
		assert.include(keysOf(online, polled(waiting, [0, 1])), "speechPassage");
	});

	it("plays the tapped sentence as soon as its passage arrives", () => {
		const opened = openedAt("ps-3", 1);
		const [room] = opened;

		assert.strictEqual(trackOf(room), 2);
		assert.strictEqual(room.time, timeOn(2, 0.5));
		assert.deepStrictEqual(voiceUrlIn(room), Option.some("blob:1"));
		assertSought(opened, timeOn(2, 0.5));
		assert.strictEqual(underwayLabel(room), "Preparing the rest · 33%");
	});

	it("starts at a later sentence inside its passage", () => {
		const opened = openedAt("ps-2", 0);

		assertSought(opened, timeOn(1, 4.5));
		assert.deepStrictEqual(opened[0].sentence, Option.some(A2));
	});

	it("offers to play instead when the page is hidden", () => {
		const [room, orders] = openedAt("ps-1", 0, true);

		assert.strictEqual(room.speech.cue, "ready");
		assert.isUndefined(commandNamed(orders, "Play"));
		assert.isFalse(room.speech.wantsPlay);
	});

	it("reads nothing for someone who only opened the text", () => {
		const settled = settledIn(online, longRoom());
		const making = polled(settled, [0]);

		assert.notInclude(keysOf(online, making), "speechPlan");
		assert.include(keysOf(online, making), "speechProgress");
	});

	it("stops reading passages while offline", () => {
		const room = polled(playingFirst(), [0, 1]);

		assert.include(keysOf(online, room), "speechPassage");
		assert.deepStrictEqual(keysOf(hubAt({ isOnline: false }), room), []);
	});

	it("lets go of a passage from an older voice", () => {
		const room = plannedAt("ps-1", [0]);

		const [next, orders] = took(
			room,
			RoomMessage.FetchedPassage({
				work: room.work,
				version: SECOND,
				passage: 0,
				url: "blob:old",
				seconds: 10,
				timeline: heard[0] ?? [],
				isHidden: false,
			})
		);

		assert.isUndefined(trackOf(next));
		assert.deepStrictEqual(commandNamed(orders, "ReleasePassages")?.args, {
			kept: [],
		});
	});
});

describe("moving from one passage to the next", () => {
	it("carries on into a passage that is loaded", () => {
		const ready = polled(playingFirst(), [0, 1]);
		const loaded = takes(ready, passage(ready, 1));
		const step = took(loaded, ended);

		assert.strictEqual(trackOf(step[0]), 2);
		assert.isTrue(step[0].isPlaying);
		assert.deepStrictEqual(step[0].sentence, Option.some(A3));
		assertSought(step, timeOn(2, 0.5));
	});

	it("waits for a passage that is not made, then plays it", () => {
		const waiting = takes(playingFirst(), ended);

		assert.strictEqual(trackOf(waiting), 1);
		assert.isFalse(waiting.isPlaying);
		assert.strictEqual(waiting.audioStatus, "loading");
		assert.strictEqual(underwayLabel(waiting), "Preparing this part…");

		const made = polled(waiting, [0, 1]);

		assert.include(keysOf(online, made), "speechPassage");

		const step = took(made, passage(made, 1));

		assert.strictEqual(trackOf(step[0]), 2);
		assert.isFalse(step[0].speech.wantsPlay);
		assertSought(step, timeOn(2, 0.5));
	});

	it("stays paused when the reader pauses while it waits", () => {
		const waiting = takes(playingFirst(), ended);
		const rested = takes(waiting, RoomMessage.PressedRoomKey({ key: "Space" }));

		assert.isFalse(rested.speech.wantsPlay);
		assert.strictEqual(rested.audioStatus, "idle");

		const made = polled(rested, [0, 1]);
		const step = took(made, passage(made, 1));

		assertSought(step, timeOn(2, 0.5), false);
	});

	it("waits at a tapped sentence whose passage is not made", () => {
		const [waiting, orders] = took(playingFirst(), press("ps-3"));

		assert.include(namesOf(orders), "Pause");
		assert.isTrue(waiting.speech.wantsPlay);
		assert.deepStrictEqual(waiting.sentence, Option.some(A3));

		const afterPause = takes(waiting, paused(timeOn(1, 5)));

		assert.isTrue(afterPause.speech.wantsPlay);
		assert.deepStrictEqual(afterPause.sentence, Option.some(A3));
	});

	it("still means to play after skipping while it waits", () => {
		const waiting = takes(playingFirst(), press("ps-3"));
		const skip = RoomMessage.PressedRoomKey({ key: "ArrowRight" });
		const back = RoomMessage.PressedRoomKey({ key: "ArrowLeft" });

		assert.isTrue(takes(waiting, skip).speech.wantsPlay);

		const [heardAgain, orders] = took(waiting, back);

		assert.isFalse(heardAgain.speech.wantsPlay);
		assert.deepInclude(commandNamed(orders, "Seek")?.args, { play: true });
	});

	it("ignores an event from a passage it has left", () => {
		const waiting = takes(playingFirst(), press("ps-3"));

		assert.deepStrictEqual(
			takes(waiting, ticked(timeOn(1, 6))).sentence,
			Option.some(A3)
		);
		assert.deepStrictEqual(takes(waiting, ended).sentence, Option.some(A3));
	});

	it("passes over a silent passage and stops at the end of the chapter when asked", () => {
		const [opened] = openedAt("ps-3", 1);

		assert.deepStrictEqual(
			takes(opened, played, ended).sentence,
			Option.some(C1)
		);

		const [slept, orders] = took(
			sleepAtChapterEnd(takes(opened, played)),
			ended
		);

		assert.deepStrictEqual(toastsIn(orders), ["Paused by the sleep timer"]);
		assert.isFalse(slept.speech.wantsPlay);
		assert.isFalse(slept.isPlaying);
		assert.deepStrictEqual(slept.sentence, Option.some(C1));
		assert.isFalse(slept.sleepEndOfChapter);
	});
});

describe("the place kept during unfinished narration", () => {
	it("names the sentence without a time", () => {
		const spot = Option.getOrThrow(spotOf(playingFirst()));

		assert.strictEqual(spot.sentence, A2);
		assert.isNull(spot.time);
	});
});

describe("narration that finishes during playback", () => {
	it("waits for a pause before it changes to the whole recording", () => {
		const [ready] = finished(playingFirst());

		assert.strictEqual(trackOf(ready), 1);
		assert.isTrue(ready.isPlaying);
		assert.strictEqual(underwayLabel(ready), "Narration ready");
		assert.notInclude(keysOf(online, ready), "speechProgress");

		const [rested] = took(ready, paused(timeOn(1, 5)));

		assert.isTrue(SpeechPhase.guards.Voiced(rested.speech.phase));
		assert.deepStrictEqual(rested.sentence, Option.some(A2));
		assert.strictEqual(rested.time, 4.5);
		assert.isTrue(Option.isNone(passagesIn(rested)));
	});

	it("carries on in the whole recording at the end of a passage", () => {
		const step = took(finished(playingFirst())[0], ended);

		assert.isTrue(SpeechPhase.guards.Voiced(step[0].speech.phase));
		assert.isTrue(step[0].isPlaying);
		assertSought(step, 10.5);
	});

	it("goes straight to it when the reader was waiting", () => {
		const step = finished(takes(playingFirst(), ended));

		assert.isTrue(SpeechPhase.guards.Voiced(step[0].speech.phase));
		assertSought(step, 10.5);
		assert.isTrue(Option.isNone(preparingOf(step[0])));
	});

	it("releases every passage once the whole recording is open", () => {
		const [, orders] = took(finished(playingFirst())[0], ended);

		assert.deepStrictEqual(commandNamed(orders, "ReleasePassages")?.args, {
			kept: [],
		});
	});
});

describe("unfinished narration that stops", () => {
	it("goes back to plain text at the same sentence when cancelled", () => {
		const [room, orders] = took(
			playingFirst(),
			RoomMessage.ClickedCancelSpeech()
		);

		assert.isUndefined(trackOf(room));
		assert.isTrue(Option.isNone(voiceUrlIn(room)));
		assert.deepStrictEqual(room.sentence, Option.some(A2));
		assert.include(namesOf(orders), "Pause");
		assert.include(namesOf(orders), "RemoveSpeech");
		assert.include(namesOf(orders), "ReleasePassages");
	});

	it("says so when the server could not finish it", () => {
		const room = playingFirst();

		const [failed] = took(
			room,
			answer(room, { state: "failed", reason: "The voice stopped." })
		);

		assert.isTrue(SpeechPhase.guards.Failed(failed.speech.phase));
		assert.deepStrictEqual(failed.sentence, Option.some(A2));
	});

	it("keeps playing through a poll that got no answer", () => {
		const room = playingFirst();

		const [next] = took(
			room,
			RoomMessage.MissedSpeech({
				work: room.work,
				turn: room.speech.turn,
				reason: "Offline.",
				isRefused: false,
			})
		);

		assert.strictEqual(trackOf(next), 1);
		assert.isTrue(next.isPlaying);
	});
});
