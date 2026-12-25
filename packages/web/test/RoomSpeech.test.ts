import { assert, describe, it } from "@effect/vitest";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import type { PlaceAt, Sentence } from "@prosody/domain/Reading/Sentence";
import type {
	SpeechStatus,
	SpeechVersion,
} from "@prosody/domain/Reading/Speech";
import { Option } from "effect";

import type { HubShared } from "../src/HubContract.ts";
import { AuthState, Book, ConfirmAction, Section } from "../src/Model.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import type { Room } from "../src/RoomContract.ts";
import { tendSpeech } from "../src/RoomSpeech.ts";
import { SpeechPhase } from "../src/SpeechModel.ts";
import type { OpenText } from "../src/SpeechModel.ts";
import { preparingOf, voiceKeepOf } from "../src/SpeechView.ts";
import { playsOnTap } from "../src/Steps.ts";
import type { Step } from "../src/Steps.ts";
import { voiceUrlIn } from "../src/Voice.ts";
import { ALICE, openRoomFixture } from "./Fixtures.ts";
import {
	announcedIn,
	answer,
	askedAt,
	checkedIn,
	commandNamed,
	ESSAY,
	essay,
	FIRST,
	hubAt,
	hubStep,
	keptText,
	keysOf,
	namesOf,
	offline,
	ONE,
	online,
	press,
	reading,
	SECOND,
	settledIn,
	spoken,
	stepIn,
	textIn,
	toastsIn,
	TWO,
} from "./SpeechRoom.ts";

const missed = (
	room: Room,
	isRefused: boolean,
	reason = "Offline."
): RoomMessage =>
	RoomMessage.MissedSpeech({
		work: room.work,
		turn: room.speech.turn,
		reason,
		isRefused,
	});

interface Arrival {
	readonly text?: OpenText;
	readonly version?: SpeechVersion;
	readonly timeline?: Timeline;
	readonly keptVersion?: SpeechVersion;
	readonly isPartlyKept?: boolean;
	readonly seen?: string;
	readonly isHidden?: boolean;
	readonly turn?: number;
}

const arrived = (room: Room, arrival: Arrival = {}): RoomMessage =>
	RoomMessage.FetchedSpeech({
		work: room.work,
		turn: arrival.turn ?? room.speech.turn,
		version: arrival.version ?? FIRST,
		text: arrival.text ?? textIn(room),
		timeline: arrival.timeline ?? spoken,
		keptVersion: Option.fromUndefinedOr(arrival.keptVersion),
		isPartlyKept: arrival.isPartlyKept ?? false,
		seen: Option.fromUndefinedOr(arrival.seen),
		isHidden: arrival.isHidden ?? false,
	});

const fetchingFrom = (hub: HubShared, room: Room): Room =>
	stepIn(hub, room, answer(room, { state: "ready", version: FIRST }))[0];

const passive = (
	room: Room = reading(),
	arrival: Arrival = {},
	hub = online
): Step => {
	const fetching = fetchingFrom(hub, checkedIn(hub, room));

	return stepIn(hub, fetching, arrived(fetching, arrival));
};

const audioOf = (room: Room): string | null | undefined =>
	Book.guards.Open(room.book) ? room.book.contents.audio : undefined;

const labelOf = (room: Room): string | undefined =>
	Option.getOrUndefined(preparingOf(room))?.label;

const placed = (sentence: Sentence, time: number | null): PlaceAt => ({
	sentence,
	time,
	page: null,
	progress: null,
	at: 500,
});

const confirmed = (room: Room): Step =>
	stepIn(
		online,
		{
			...room,
			confirm: Option.some(
				ConfirmAction.RemoveSpeech({ work: ESSAY, title: "Essay" })
			),
		},
		RoomMessage.ConfirmedAction()
	);

const cancelled = (): Step =>
	stepIn(online, askedAt("ps-2"), RoomMessage.ClickedCancelSpeech());

const listening = (): Room => ({ ...passive()[0], isPlaying: true, time: 6 });

const recorded = (synced: boolean): Room =>
	openRoomFixture(ESSAY, {
		contents: { ...essay, audio: "book.m4b", synced },
		timeline: synced ? spoken : [],
		room: { knowsPlace: true, sentence: Option.some(ONE) },
	});

const foundBeside = (
	change: Partial<SpeechStatus>,
	synced = true,
	room: Partial<Room> = {}
): Step => {
	const checking = checkedIn(online, { ...recorded(synced), ...room });

	return stepIn(online, checking, answer(checking, change));
};

describe("opening a plain text", () => {
	it("checks for narration once and shows nothing while it does", () => {
		const [room, orders] = stepIn(online, reading(), RoomMessage.Seated());

		assert.deepStrictEqual(namesOf(orders), ["CheckSpeech"]);
		assert.strictEqual(room.speech.phase._tag, "Checking");
		assert.isUndefined(labelOf(room));
		assert.isTrue(playsOnTap(room));
		assert.deepStrictEqual(stepIn(online, room, RoomMessage.Seated())[1], []);
	});

	it("checks while offline so kept narration can answer", () => {
		const [, orders] = stepIn(offline, reading(), RoomMessage.Seated());

		assert.deepStrictEqual(namesOf(orders), ["CheckSpeech"]);
	});

	it("attaches finished narration at the reading place without playing", () => {
		const [room, orders] = passive(reading({ sentence: Option.some(TWO) }));

		assert.strictEqual(audioOf(room), "voice.m4a");
		assert.strictEqual(room.time, 4.5);
		assert.isFalse(room.isPlaying);
		assert.isFalse(room.hasListened);
		assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, {
			time: 4.5,
			play: false,
		});
		assert.notInclude(namesOf(orders), "Show");
		assert.deepStrictEqual(toastsIn(orders), []);
	});

	it("shows progress already under way without planning to play", () => {
		const checking = checkedIn(online, reading());

		const [room] = stepIn(
			online,
			checking,
			answer(checking, { state: "running", done: 3, total: 12 })
		);

		assert.strictEqual(labelOf(room), "Preparing narration · 25%");
		assert.isFalse(room.speech.wantsPlay);
	});

	it("leaves a room alone when it cannot have narration", () => {
		const scan = openRoomFixture(ESSAY, {
			contents: { ...essay, pictures: ["1.jpg"] },
		});

		const other = openRoomFixture(ALICE, { contents: essay });

		for (const room of [scan, other]) {
			const [next, orders] = tendSpeech(
				{ was: online, hub: online, before: room },
				room
			);

			assert.strictEqual(next, room);
			assert.deepStrictEqual(orders, []);
		}

		assert.isFalse(playsOnTap(scan));
	});

	it("stops offering narration when the server refuses the text", () => {
		const checking = checkedIn(online, reading());
		const [room] = stepIn(online, checking, missed(checking, true));

		assert.isFalse(playsOnTap(room));
		assert.notInclude(
			namesOf(stepIn(online, room, press("ps-2"))[1]),
			"AskSpeech"
		);
	});

	it("checks again once the connection is back", () => {
		const checking = checkedIn(offline, reading());
		const [room] = stepIn(offline, checking, missed(checking, false));

		assert.strictEqual(room.speech.phase._tag, "Unreachable");

		const [again, orders] = hubStep(offline, online, room);

		assert.include(namesOf(orders), "CheckSpeech");
		assert.strictEqual(again.speech.turn, room.speech.turn + 1);
	});
});

describe("tapping a sentence in a plain text", () => {
	it("moves the place and asks for narration", () => {
		const [room, orders] = stepIn(
			online,
			settledIn(online, reading()),
			press("ps-2")
		);

		assert.deepStrictEqual(room.sentence, Option.some(TWO));
		assert.include(namesOf(orders), "AskSpeech");
		assert.include(namesOf(orders), "KeptPlace");
		assert.strictEqual(labelOf(room), "Preparing narration…");
		assert.isFalse(room.isPlaying);
	});

	it("does nothing for a tap that found no sentence", () => {
		const room = settledIn(online, reading());

		assert.deepStrictEqual(stepIn(online, room, press("")), [room, []]);
	});

	it("asks only once, however many sentences are tapped", () => {
		const [room, orders] = stepIn(online, askedAt("ps-2"), press("ps-1"));

		assert.notInclude(namesOf(orders), "AskSpeech");
		assert.deepStrictEqual(room.sentence, Option.some(ONE));
	});

	it("asks after the first check when the tap came before it", () => {
		const checking = checkedIn(online, reading());
		const [waiting] = stepIn(online, checking, press("ps-2"));

		const [room, orders] = stepIn(
			online,
			waiting,
			answer(waiting, { state: "none" })
		);

		assert.include(namesOf(orders), "AskSpeech");
		assert.strictEqual(room.speech.phase._tag, "Asking");
	});

	it("says it needs a connection while offline", () => {
		const [room, orders] = stepIn(
			offline,
			settledIn(offline, reading()),
			press("ps-2")
		);

		assert.deepStrictEqual(toastsIn(orders), [
			"Narration needs a connection. You can ask again when you are back online.",
		]);
		assert.strictEqual(room.speech.phase._tag, "Silent");
	});

	it("plays the tapped sentence when the narration is ready", () => {
		const asked = askedAt("ps-2");
		const fetching = fetchingFrom(online, asked);
		const [room, orders] = stepIn(online, fetching, arrived(fetching));

		assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, {
			time: 4.5,
			play: true,
		});
		assert.strictEqual(room.speech.cue, "starting");
		assert.deepStrictEqual(room.sentence, Option.some(TWO));

		const [playing] = stepIn(online, room, RoomMessage.Played({ at: 4000 }));

		assert.isTrue(playing.isPlaying);
		assert.strictEqual(playing.speech.cue, "none");
	});

	it("plays where the reader is now if they moved on", () => {
		const fetching = fetchingFrom(online, askedAt("ps-1"));

		const [room, orders] = stepIn(
			online,
			fetching,
			arrived(fetching, { seen: "ps-2" })
		);

		assert.deepStrictEqual(room.sentence, Option.some(TWO));
		assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, {
			time: 4.5,
			play: true,
		});
	});

	it("uses the paired gesture once narration is attached", () => {
		const [, orders] = stepIn(online, passive()[0], press("ps-2"));

		assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, {
			time: 4.5,
			play: true,
		});
		assert.notInclude(namesOf(orders), "AskSpeech");
	});
});

describe("narration that finishes when it should not start", () => {
	it("offers to play instead when the page is hidden", () => {
		const fetching = fetchingFrom(online, askedAt("ps-2"));

		const [room, orders] = stepIn(
			online,
			fetching,
			arrived(fetching, { isHidden: true })
		);

		assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, {
			time: 4.5,
			play: false,
		});
		assert.strictEqual(room.speech.cue, "ready");
	});

	it("offers to play when the browser refuses to start", () => {
		const fetching = fetchingFrom(online, askedAt("ps-2"));
		const [starting] = stepIn(online, fetching, arrived(fetching));

		const [room, orders] = stepIn(
			online,
			starting,
			RoomMessage.AudioFailed({ reason: "NotAllowedError" })
		);

		assert.strictEqual(room.speech.cue, "ready");
		assert.strictEqual(room.audioStatus, "idle");
		assert.deepStrictEqual(toastsIn(orders), []);
	});

	it("waits until the place is known, then attaches quietly", () => {
		const checking = checkedIn(online, reading({ knowsPlace: false }));
		const fetching = fetchingFrom(online, checking);
		const [held] = stepIn(online, fetching, arrived(fetching));

		assert.strictEqual(held.speech.phase._tag, "Held");
		assert.isNull(audioOf(held));

		const [room, orders] = stepIn(
			online,
			{ ...held, knowsPlace: true },
			RoomMessage.Seated()
		);

		assert.strictEqual(room.speech.phase._tag, "Voiced");
		assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, {
			time: 0,
			play: false,
		});
	});

	it("does not pull the reader out of a lookup", () => {
		const fetching = fetchingFrom(online, askedAt("ps-2"));
		const away = { ...fetching, returnChapter: Option.some(0), shown: 1 };
		const [held, orders] = stepIn(online, away, arrived(away));

		assert.strictEqual(held.speech.phase._tag, "Held");
		assert.strictEqual(held.shown, 1);
		assert.notInclude(namesOf(orders), "Seek");

		const [room, hearing] = stepIn(
			online,
			held,
			RoomMessage.ClickedHearSpeech()
		);

		assert.strictEqual(room.shown, 0);
		assert.deepStrictEqual(commandNamed(hearing, "Seek")?.args, {
			time: 4.5,
			play: true,
		});
	});
});

describe("picking up where listening stopped", () => {
	it("ignores the first visible page while restoring a kept recording offline", () => {
		const [room, orders] = passive(
			reading({
				sentence: Option.some(TWO),
				kept: Option.some(placed(TWO, 7.25)),
			}),
			{ seen: "ps-1", keptVersion: FIRST },
			offline
		);

		assert.deepStrictEqual(room.sentence, Option.some(TWO));
		assert.isTrue(room.hasListened);
		assert.deepStrictEqual(commandNamed(orders, "Seek")?.args, {
			time: 7.25,
			play: false,
		});
	});

	it("protects a listening place through browsing while a replacement voice loads", () => {
		const waiting = checkedIn(
			online,
			reading({
				hasListened: true,
				sentence: Option.some(TWO),
				kept: Option.some(placed(TWO, 33)),
			})
		);

		const browse = RoomMessage.ReadTo({ id: "ps-1", at: 3100, byHand: true });
		const [checked] = stepIn(online, waiting, browse);
		const [fetched] = stepIn(online, fetchingFrom(online, checked), browse);
		const [attached] = stepIn(online, fetched, arrived(fetched));
		const [after] = stepIn(online, attached, browse);

		assert.deepStrictEqual(after.sentence, Option.some(TWO));
		assert.strictEqual(after.time, 4.5);
		assert.isTrue(after.hasListened);
	});

	it("returns to the exact time inside the kept sentence", () => {
		const [room] = passive(
			reading({
				sentence: Option.some(TWO),
				kept: Option.some(placed(TWO, 7.25)),
			})
		);

		assert.strictEqual(room.time, 7.25);
		assert.isTrue(room.hasListened);
	});

	it("returns to the sentence when its time is missing or belongs elsewhere", () => {
		for (const time of [null, 12]) {
			const [room] = passive(
				reading({
					sentence: Option.some(TWO),
					kept: Option.some(placed(TWO, time)),
				})
			);

			assert.strictEqual(room.time, 4.5);
		}
	});
});

describe("progress, cancelling and retrying", () => {
	it("follows the work and fetches it when ready", () => {
		const asked = askedAt("ps-2");
		const [queued] = stepIn(online, asked, answer(asked, { state: "queued" }));

		assert.strictEqual(labelOf(queued), "Preparing narration…");
		assert.deepStrictEqual(keysOf(online, queued), ["speechProgress"]);
		assert.deepStrictEqual(keysOf(offline, queued), []);

		const [running] = stepIn(
			online,
			queued,
			answer(queued, { state: "running", done: 1, total: 4 })
		);

		assert.strictEqual(labelOf(running), "Preparing narration · 25%");

		const [ready, orders] = stepIn(
			online,
			running,
			answer(running, { state: "ready", version: FIRST })
		);

		assert.include(namesOf(orders), "FetchSpeech");
		assert.deepStrictEqual(keysOf(online, ready), []);
	});

	it("cancels, and ignores the replies that were on their way", () => {
		const asked = askedAt("ps-2");
		const [making] = stepIn(online, asked, answer(asked, { state: "queued" }));

		const [cancelling, orders] = stepIn(
			online,
			making,
			RoomMessage.ClickedCancelSpeech()
		);

		assert.include(namesOf(orders), "RemoveSpeech");
		assert.deepStrictEqual(keysOf(online, cancelling), []);

		for (const late of [
			answer(making, { state: "ready", version: FIRST }),
			arrived(making),
			missed(making, true),
		]) {
			assert.deepStrictEqual(stepIn(online, cancelling, late), [
				cancelling,
				[],
			]);
		}

		const [room, rest] = stepIn(
			online,
			cancelling,
			answer(cancelling, { state: "none" })
		);

		assert.strictEqual(room.speech.phase._tag, "Silent");
		assert.notInclude(namesOf(rest), "AskSpeech");
	});

	it("checks what is true when cancelling fails", () => {
		const asked = askedAt("ps-2");
		const [making] = stepIn(online, asked, answer(asked, { state: "queued" }));

		const [cancelling] = stepIn(
			online,
			making,
			RoomMessage.ClickedCancelSpeech()
		);

		const [, orders] = stepIn(online, cancelling, missed(cancelling, false));

		assert.include(namesOf(orders), "CheckSpeech");
		assert.lengthOf(toastsIn(orders), 1);
	});

	describe("before the request is acknowledged", () => {
		it("says it is cancelled only once the removal is answered", () => {
			const [room, orders] = cancelled();

			assert.include(namesOf(orders), "RemoveSpeech");
			assert.isUndefined(labelOf(room));
			assert.deepStrictEqual(announcedIn(orders), ["Cancelling narration"]);

			const [done, rest] = stepIn(
				online,
				room,
				answer(room, { state: "none" })
			);

			assert.strictEqual(done.speech.phase._tag, "Silent");
			assert.deepStrictEqual(announcedIn(rest), ["Narration cancelled"]);
		});

		it("keeps narration that was already finished, without playing it", () => {
			const [room] = cancelled();
			const fetching = fetchingFrom(online, room);
			const [voiced, orders] = stepIn(online, fetching, arrived(fetching));

			assert.strictEqual(voiced.speech.phase._tag, "Voiced");
			assert.deepInclude(commandNamed(orders, "Seek")?.args, { play: false });
		});

		it("asks afresh after the removal when the reader taps again", () => {
			const [again, orders] = stepIn(online, cancelled()[0], press("ps-1"));

			assert.strictEqual(labelOf(again), "Preparing narration…");
			assert.notInclude(namesOf(orders), "AskSpeech");

			const [asking, rest] = stepIn(
				online,
				again,
				answer(again, { state: "none" })
			);

			assert.strictEqual(asking.speech.phase._tag, "Asking");
			assert.include(namesOf(rest), "AskSpeech");
			assert.notInclude(announcedIn(rest), "Narration cancelled");
		});
	});

	it("shows a failure with its detail and asks again on retry", () => {
		const asked = askedAt("ps-2");

		const [failed] = stepIn(
			online,
			asked,
			answer(asked, { state: "failed", reason: "no room" })
		);

		assert.deepStrictEqual(
			failed.speech.phase,
			SpeechPhase.Failed({
				message: "The narration could not be made.",
				detail: "no room",
			})
		);

		const [checking, first] = stepIn(
			online,
			failed,
			RoomMessage.ClickedRetrySpeech()
		);

		assert.include(namesOf(first), "CheckSpeech");

		const [again, second] = stepIn(
			online,
			checking,
			answer(checking, { state: "failed", reason: "no room" })
		);

		assert.include(namesOf(second), "AskSpeech");
		assert.strictEqual(again.speech.phase._tag, "Asking");
	});

	it("keeps following through a dropped poll", () => {
		const asked = askedAt("ps-2");
		const [making] = stepIn(online, asked, answer(asked, { state: "queued" }));

		assert.deepStrictEqual(stepIn(online, making, missed(making, false)), [
			making,
			[],
		]);
	});

	it("refuses narration that has no spoken sentences", () => {
		const fetching = fetchingFrom(online, askedAt("ps-2"));

		const [room] = stepIn(
			online,
			fetching,
			arrived(fetching, { timeline: [] })
		);

		assert.strictEqual(room.speech.phase._tag, "Failed");
		assert.isNull(audioOf(room));
	});
});

describe("removing narration", () => {
	it("pauses, then goes back to plain text at the same sentence", () => {
		const [voiced] = passive(reading({ sentence: Option.some(TWO) }));
		const [removing, orders] = confirmed(voiced);

		assert.include(namesOf(orders), "Pause");
		assert.include(namesOf(orders), "RemoveSpeech");

		const [room, rest] = stepIn(
			online,
			removing,
			answer(removing, { state: "none" })
		);

		assert.isNull(audioOf(room));
		assert.deepStrictEqual(room.sentence, Option.some(TWO));
		assert.deepStrictEqual(toastsIn(rest), ["Narration removed"]);
		assert.isTrue(playsOnTap(room));
	});

	it("keeps the narration when it could not be removed", () => {
		const [removing] = confirmed(passive()[0]);
		const [room, orders] = stepIn(online, removing, missed(removing, false));

		assert.strictEqual(audioOf(room), "voice.m4a");
		assert.lengthOf(toastsIn(orders), 1);
	});

	it("notices on reconnecting that it was removed or replaced", () => {
		const [voiced] = passive();
		const [back, orders] = hubStep(offline, online, voiced);

		assert.include(namesOf(orders), "CheckSpeech");
		assert.isNull(
			audioOf(stepIn(online, back, answer(back, { state: "none" }))[0])
		);

		const [replaced, fetches] = stepIn(
			online,
			back,
			answer(back, { state: "ready", version: SECOND })
		);

		assert.deepStrictEqual(
			replaced.speech.phase,
			SpeechPhase.Fetching({ version: SECOND })
		);
		assert.include(namesOf(fetches), "FetchSpeech");
	});
});

const reconnecting = (change: Partial<Room> = {}): Room => {
	const [voiced] = passive(
		reading({
			sentence: Option.some(TWO),
			kept: Option.some(placed(TWO, 7.25)),
			sections: {
				"ch1.xhtml": Section.Fetched({ html: "old one" }),
				"ch2.xhtml": Section.Fetched({ html: "old two" }),
			},
		})
	);

	return hubStep(offline, online, { ...voiced, ...change })[0];
};

const replacing = (change: Partial<Room> = {}): Room => {
	const back = reconnecting(change);

	return stepIn(
		online,
		back,
		answer(back, { state: "ready", version: SECOND })
	)[0];
};

const browse = RoomMessage.ReadTo({ id: "ps-1", at: 9100, byHand: true });

describe("a replacement voice after reconnecting", () => {
	it.each(["queued", "running"] as const)(
		"keeps the listening place while the replacement is %s",
		(state) => {
			const back = reconnecting({ isFollowing: false });
			const [making] = stepIn(online, back, answer(back, { state, total: 2 }));
			const [browsed, orders] = stepIn(online, making, browse);

			assert.isTrue(browsed.hasListened);
			assert.isFalse(browsed.isFollowing);
			assert.strictEqual(browsed.time, 7.25);
			assert.deepStrictEqual(browsed.sentence, Option.some(TWO));
			assert.notInclude(namesOf(orders), "KeptPlace");

			const [fetching] = stepIn(
				online,
				browsed,
				answer(browsed, { state: "ready", version: SECOND })
			);

			const [room] = stepIn(
				online,
				fetching,
				arrived(fetching, { version: SECOND })
			);

			assert.strictEqual(room.time, 7.25);
			assert.isTrue(room.hasListened);
		}
	);

	it("keeps the listening place until the new voice attaches", () => {
		const fetching = replacing();

		assert.isTrue(fetching.hasListened);

		const [browsed, orders] = stepIn(online, fetching, browse);

		assert.deepStrictEqual(browsed.sentence, Option.some(TWO));
		assert.notInclude(namesOf(orders), "KeptPlace");

		const [room] = stepIn(
			online,
			browsed,
			arrived(browsed, { version: SECOND })
		);

		assert.strictEqual(audioOf(room), "voice.m4a");
		assert.strictEqual(room.time, 7.25);
		assert.isTrue(room.hasListened);
	});

	it("keeps it when only the recent playback says so", () => {
		const fetching = replacing({ kept: Option.some(placed(TWO, null)) });

		const [room] = stepIn(
			online,
			fetching,
			arrived(fetching, { version: SECOND })
		);

		assert.isTrue(room.hasListened);
	});

	it("keeps it through a failed fetch and the next try", () => {
		const fetching = replacing();
		const [failed] = stepIn(online, fetching, missed(fetching, false));
		const [browsed, orders] = stepIn(online, failed, browse);

		assert.strictEqual(browsed.speech.phase._tag, "Failed");
		assert.notInclude(namesOf(orders), "KeptPlace");

		const [retrying] = stepIn(
			online,
			browsed,
			RoomMessage.ClickedRetrySpeech()
		);

		const [room] = stepIn(online, retrying, browse);

		assert.isTrue(room.hasListened);
		assert.deepStrictEqual(room.sentence, Option.some(TWO));
	});

	it("leaves a reader who never listened free to read on", () => {
		const fetching = replacing({
			hasListened: false,
			kept: Option.some(placed(TWO, null)),
		});

		const [, orders] = stepIn(online, fetching, browse);

		assert.include(namesOf(orders), "KeptPlace");
	});

	it("lets reading move the place once no voice is coming", () => {
		const checking = checkedIn(online, reading({ hasListened: true }));

		const [silent] = stepIn(
			online,
			checking,
			answer(checking, { state: "none" })
		);

		const [asked] = stepIn(online, silent, press("ps-2"));
		const [failed] = stepIn(online, asked, missed(asked, false));

		assert.strictEqual(failed.speech.phase._tag, "Failed");
		assert.include(namesOf(stepIn(online, failed, browse)[1]), "KeptPlace");
	});
});

const htmlOf = (room: Room, path: string) => {
	const section = room.sections[path];

	return section !== undefined && Section.guards.Fetched(section)
		? section.html
		: undefined;
};

describe("a voice made for newer text than the open copy", () => {
	const newer: Contents = {
		...essay,
		sections: [
			{ path: "new.xhtml", title: "Foreword", sentences: 1 },
			{ path: "ch1.xhtml", title: "One", sentences: 2 },
			{ path: "ch2.xhtml", title: "Two", sentences: 1 },
		],
	};

	it("asks for every section already loaded", () => {
		const [voiced] = passive(
			reading({
				sections: {
					"ch1.xhtml": Section.Fetched({ html: "old one" }),
					"ch2.xhtml": Section.Fetching(),
				},
			})
		);

		const [back] = hubStep(offline, online, voiced);

		const [, orders] = stepIn(
			online,
			back,
			answer(back, { state: "ready", version: SECOND })
		);

		assert.deepInclude(commandNamed(orders, "FetchSpeech")?.args, {
			paths: ["ch1.xhtml"],
		});
	});

	it("replaces the loaded sections before the voice attaches", () => {
		const fetching = replacing();

		const [room] = stepIn(
			online,
			fetching,
			arrived(fetching, {
				version: SECOND,
				text: {
					contents: newer,
					sections: { "ch1.xhtml": "new one", "ch2.xhtml": "new two" },
				},
			})
		);

		assert.strictEqual(htmlOf(room, "ch1.xhtml"), "new one");
		assert.strictEqual(htmlOf(room, "ch2.xhtml"), "new two");
		assert.strictEqual(room.shown, 1);
		assert.strictEqual(audioOf(room), "voice.m4a");
		assert.deepStrictEqual(room.sentence, Option.some(TWO));
		assert.strictEqual(room.time, 7.25);
		assert.isTrue(room.hasListened);
	});

	it("replaces the text even while the voice waits for a lookup", () => {
		const fetching = {
			...replacing(),
			shown: 1,
			returnChapter: Option.some(0),
		};

		const [held] = stepIn(
			online,
			fetching,
			arrived(fetching, {
				version: SECOND,
				text: {
					contents: newer,
					sections: { "ch1.xhtml": "new one", "ch2.xhtml": "new two" },
				},
			})
		);

		assert.strictEqual(held.speech.phase._tag, "Held");
		assert.strictEqual(held.shown, 2);
		assert.deepStrictEqual(held.returnChapter, Option.some(1));
		assert.strictEqual(htmlOf(held, "ch2.xhtml"), "new two");
	});

	it("stays near the place when its sentence is gone", () => {
		const fetching = replacing();

		const [room] = stepIn(
			online,
			fetching,
			arrived(fetching, {
				version: SECOND,
				timeline: spoken.filter(({ sentence }) => sentence !== TWO),
				text: { contents: essay, sections: { "ch1.xhtml": "new one" } },
			})
		);

		assert.deepStrictEqual(room.sentence, Option.some(ONE));
		assert.strictEqual(room.time, 0);
		assert.isTrue(room.hasListened);
	});

	it("attaches nothing when the newer text could not be loaded", () => {
		const fetching = replacing();
		const [room] = stepIn(online, fetching, missed(fetching, false));

		assert.isNull(audioOf(room));
		assert.strictEqual(htmlOf(room, "ch1.xhtml"), "old one");
	});
});

describe("a deletion elsewhere during playback", () => {
	const paused = RoomMessage.Paused({ time: 6.5, at: 9000 });

	it.each([
		{ how: "pauses", stop: paused },
		{ how: "ends", stop: RoomMessage.AudioEnded() },
	])("is found after reconnecting once playback $how", ({ stop }) => {
		const [back, quiet] = hubStep(offline, online, listening());

		assert.notInclude(namesOf(quiet), "CheckSpeech");
		assert.isTrue(back.isPlaying);

		const [stopped, orders] = stepIn(online, back, stop);

		assert.include(namesOf(orders), "CheckSpeech");
		assert.isFalse(stopped.speech.isCheckDue);
		assert.isNull(
			audioOf(stepIn(online, stopped, answer(stopped, { state: "none" }))[0])
		);
	});

	it("waits for the connection when playback stops offline again", () => {
		const [back] = hubStep(offline, online, listening());
		const [away] = hubStep(online, offline, back);
		const [stopped, orders] = stepIn(offline, away, paused);

		assert.notInclude(namesOf(orders), "CheckSpeech");
		assert.include(
			namesOf(hubStep(offline, online, stopped)[1]),
			"CheckSpeech"
		);
	});

	it("does not cut off playback that resumed before the answer", () => {
		const [checking] = hubStep(offline, online, passive()[0]);
		const playing = { ...checking, isPlaying: true };
		const gone = answer(playing, { state: "none" });
		const [still] = stepIn(online, playing, gone);

		assert.isTrue(still.isPlaying);
		assert.strictEqual(audioOf(still), "voice.m4a");
		assert.include(namesOf(stepIn(online, still, paused)[1]), "CheckSpeech");
	});
});

describe("narration left behind by a published audiobook", () => {
	it("is found without touching the published recording", () => {
		for (const synced of [true, false]) {
			const [room, orders] = foundBeside(
				{ state: "ready", version: FIRST },
				synced,
				{
					isPlaying: true,
					time: 6,
				}
			);

			assert.strictEqual(room.speech.phase._tag, "Spare");
			assert.strictEqual(audioOf(room), "book.m4b");
			assert.isTrue(room.isPlaying);
			assert.strictEqual(room.time, 6);
			assert.isTrue(Option.isNone(voiceUrlIn(room)));
			assert.deepStrictEqual(orders, []);
		}
	});

	it("can be removed while the published recording plays on", () => {
		const [room] = foundBeside({ state: "ready", version: FIRST }, true, {
			isPlaying: true,
		});

		const [removing, orders] = confirmed(room);

		assert.include(namesOf(orders), "RemoveSpeech");
		assert.notInclude(namesOf(orders), "Pause");

		const [kept, failure] = stepIn(online, removing, missed(removing, false));

		assert.strictEqual(kept.speech.phase._tag, "Spare");
		assert.lengthOf(toastsIn(failure), 1);

		const [done, rest] = stepIn(
			online,
			removing,
			answer(removing, { state: "none" })
		);

		assert.strictEqual(done.speech.phase._tag, "Silent");
		assert.strictEqual(audioOf(done), "book.m4b");
		assert.isTrue(done.isPlaying);
		assert.deepStrictEqual(toastsIn(rest), ["Narration removed"]);
	});

	it("can be cancelled while it is still being made", () => {
		const [room] = foundBeside({ state: "running", done: 1, total: 4 });

		const [, orders] = stepIn(online, room, RoomMessage.ClickedCancelSpeech());

		assert.deepStrictEqual(namesOf(orders), ["RemoveSpeech"]);
	});

	it("never asks for more", () => {
		const [room] = foundBeside({ state: "none" });
		const [unsynced] = foundBeside({ state: "none" }, false);

		for (const next of [room, unsynced]) {
			assert.notInclude(
				namesOf(stepIn(online, next, press("ps-2"))[1]),
				"AskSpeech"
			);
			assert.notInclude(
				namesOf(stepIn(online, next, RoomMessage.ClickedRetrySpeech())[1]),
				"AskSpeech"
			);
		}

		assert.isTrue(playsOnTap(room));
		assert.isFalse(playsOnTap(unsynced));
	});
});

const cut = (held: number) =>
	RoomMessage.InterruptedSaveSpeech({ work: ESSAY, version: FIRST, held });

describe("keeping narration on this device", () => {
	const keep = RoomMessage.ClickedKeepCopy();

	const saved = RoomMessage.SavedSpeech({ work: ESSAY, version: FIRST });

	it("keeps the text first, then its narration", () => {
		const [room, orders] = stepIn(online, passive()[0], keep);

		assert.include(namesOf(orders), "RequestedCopy");
		assert.deepStrictEqual(keysOf(online, room), []);

		const [following] = hubStep(online, keptText, room);

		assert.deepStrictEqual(keysOf(keptText, following), [
			"speechKeepWakeLock",
			"speechKeep",
		]);
	});

	it("adds narration to a text that was already kept", () => {
		const [voiced] = passive(reading(), {}, keptText);

		assert.strictEqual(voiceKeepOf(voiced), "missing");

		const [room, orders] = stepIn(keptText, voiced, keep);

		assert.notInclude(namesOf(orders), "RequestedCopy");
		assert.strictEqual(voiceKeepOf(room), "keeping");
		assert.deepStrictEqual(keysOf(keptText, room), [
			"speechKeepWakeLock",
			"speechKeep",
		]);
	});

	it("moves to the kept audio only once playback pauses", () => {
		const [voiced] = passive(reading(), {}, keptText);
		const [keeping] = stepIn(keptText, voiced, keep);
		const playing = { ...keeping, isPlaying: true, time: 6 };
		const [kept, orders] = stepIn(keptText, playing, saved);

		assert.strictEqual(voiceKeepOf(kept), "kept");
		assert.notInclude(namesOf(orders), "Reseek");
		assert.isFalse(kept.speech.isSourceKept);

		const [paused, after] = stepIn(
			keptText,
			kept,
			RoomMessage.Paused({ time: 6.5, at: 9000 })
		);

		assert.isTrue(paused.speech.isSourceKept);
		assert.deepStrictEqual(commandNamed(after, "Reseek")?.args, { time: 6.5 });
		assert.include(
			Option.getOrElse(voiceUrlIn(paused), () => ""),
			`${FIRST}/voice.m4a?kept`
		);
	});

	it("opens kept narration from this device while offline", () => {
		const [room] = passive(reading(), { keptVersion: FIRST }, offline);

		assert.isTrue(room.speech.isSourceKept);
		assert.include(
			Option.getOrElse(voiceUrlIn(room), () => ""),
			"?kept"
		);
	});

	it("stops, drops the part it had and ignores a late finish", () => {
		const [voiced] = passive(reading(), {}, keptText);
		const [keeping] = stepIn(keptText, voiced, keep);

		const [room, orders] = stepIn(
			keptText,
			keeping,
			RoomMessage.ClickedStopKeepSpeech()
		);

		assert.include(namesOf(orders), "DropKeptSpeech");
		assert.deepStrictEqual(keysOf(keptText, room), []);
		assert.strictEqual(
			voiceKeepOf(stepIn(keptText, room, saved)[0]),
			"missing"
		);
	});

	it("says why keeping failed and can try again", () => {
		const [voiced] = passive(reading(), {}, keptText);
		const [keeping] = stepIn(keptText, voiced, keep);

		const [room] = stepIn(
			keptText,
			keeping,
			RoomMessage.FailedSaveSpeech({
				work: ESSAY,
				version: FIRST,
				reason: "the device is full",
			})
		);

		assert.deepInclude(room.speech.keeping, { reason: "the device is full" });
		assert.strictEqual(voiceKeepOf(stepIn(keptText, room, keep)[0]), "keeping");
	});

	it("waits for the connection when it drops, then carries on", () => {
		const [voiced] = passive(reading(), {}, keptText);
		const [keeping] = stepIn(keptText, voiced, keep);
		const [room, orders] = stepIn(keptText, keeping, cut(2));

		assert.include(namesOf(orders), "LostConnection");
		assert.strictEqual(voiceKeepOf(room), "keeping");
		assert.deepStrictEqual(keysOf({ ...keptText, isOnline: false }, room), []);
		assert.include(keysOf(keptText, room), "speechKeep");
	});

	it("gives up only when the connection keeps dropping without progress", () => {
		const [voiced] = passive(reading(), {}, keptText);
		const [keeping] = stepIn(keptText, voiced, keep);

		const after = (...helds: ReadonlyArray<number>) => {
			let room = keeping;

			for (const held of helds) {
				[room] = stepIn(keptText, room, cut(held));
			}

			return room;
		};

		assert.strictEqual(voiceKeepOf(after(1, 2, 3, 4, 5, 6)), "keeping");
		assert.deepInclude(after(1, 1, 1, 1, 1).speech.keeping, {
			reason: "the connection keeps dropping",
		});
	});

	it("carries on with narration it had begun when the book opens again", () => {
		const [begun] = passive(reading(), { isPartlyKept: true }, keptText);
		const [untouched] = passive(reading(), {}, keptText);
		const [textless] = passive(reading(), { isPartlyKept: true }, online);

		assert.strictEqual(voiceKeepOf(begun), "keeping");
		assert.strictEqual(voiceKeepOf(untouched), "missing");
		assert.strictEqual(voiceKeepOf(textless), "missing");
	});

	it("goes back to the server audio when the kept copy is removed", () => {
		const [voiced] = passive(reading(), { keptVersion: FIRST }, keptText);
		const [room, orders] = hubStep(keptText, online, voiced);

		assert.isFalse(room.speech.isSourceKept);
		assert.include(namesOf(orders), "Reseek");
		assert.strictEqual(voiceKeepOf(room), "missing");
	});

	it("runs nothing for a signed-out reader", () => {
		const [voiced] = passive(reading(), {}, keptText);
		const [keeping] = stepIn(keptText, voiced, keep);

		const away = hubAt({
			auth: AuthState.Checking(),
			savedReader: Option.none(),
			placesReader: Option.none(),
		});

		assert.deepStrictEqual(keysOf(away, keeping), []);
	});
});
