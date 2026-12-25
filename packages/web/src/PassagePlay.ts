import type { WorkId } from "@prosody/domain/Library/Work.id";
import type { Timeline } from "@prosody/domain/Reading/Copy";
import type { Sentence } from "@prosody/domain/Reading/Sentence";
import { SPEECH_AUDIO } from "@prosody/domain/Reading/Speech";
import type { SpeechVersion } from "@prosody/domain/Reading/Speech";
import { Effect, Option, Schedule, Schema, Stream } from "effect";
import { Command, Component } from "effect/ui";

import { FocusPageIfLost } from "./Dom.ts";
import { Book } from "./Model.ts";
import {
	isLoaded,
	passagesIn,
	passageTimelineOf,
	passageUrlsIn,
	spokenAfter,
	trackOfPassage,
} from "./Passages.ts";
import { Pause, Seek } from "./Player.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { spokenIn } from "./Rooms.ts";
import { awake } from "./RoomSleep.ts";
import { SpeechApi } from "./SpeechApi.ts";
import { SpeechPhase } from "./SpeechModel.ts";
import type { Passages, RoomSpeech } from "./SpeechModel.ts";
import { andThen, announce, goTo, isCommand, toast } from "./Steps.ts";
import type { Order, Step } from "./Steps.ts";
import { Follow } from "./Text.ts";
import {
	alignedOf,
	sectionOf,
	sentenceAt,
	spanOf,
	startOf,
} from "./Timeline.ts";
import { trackOf } from "./Tracks.ts";
import { isVoiceOpen } from "./Voice.ts";

export const TRY_AGAIN = Schedule.spaced("2 seconds");

export const same = (one: Option.Option<string>, other: string): boolean =>
	Option.exists(one, (value) => value === other);

export const changeSpeech = (
	room: Room,
	change: Partial<RoomSpeech>
): Room => ({ ...room, speech: { ...room.speech, ...change } });

export const hasDocument = (): boolean => "document" in globalThis;

const passageUrls = new Set<string>();

const heldPassage = (audio: Blob): string => {
	const url = URL.createObjectURL(audio);

	passageUrls.add(url);

	return url;
};

export const ReleasePassages = Command.make(
	"ReleasePassages",
	{ args: { kept: Schema.Array(Schema.String) } },
	({ kept }) =>
		Effect.sync(() => {
			for (const url of passageUrls) {
				if (!kept.includes(url)) {
					URL.revokeObjectURL(url);
					passageUrls.delete(url);
				}
			}
		}).pipe(Effect.as(Component.noop))
);

export interface Heard {
	readonly version: SpeechVersion;
	readonly timeline: Timeline;
	readonly play: boolean;
}

const attached = (
	room: Room,
	timeline: Timeline,
	change: Partial<RoomSpeech>
): Room =>
	Book.match(room.book, {
		Open: ({ contents }) =>
			changeSpeech(
				{
					...room,
					book: Book.Open({
						contents: { ...contents, audio: SPEECH_AUDIO, synced: true },
						timeline,
					}),
					landAt: "marked",
					found: Option.none(),
				},
				change
			),
		Opening: () => room,
		Unmade: () => room,
		Failed: () => room,
	});

export const withWhole = (
	room: Room,
	{ version, timeline, play }: Heard
): Room =>
	attached(room, timeline, {
		phase: SpeechPhase.Voiced({ version, isRemoving: false }),
		wantsPlay: false,
		cue: play ? "starting" : "none",
		isSourceKept: same(room.speech.keptVersion, version),
	});

export const cued = (room: Room): Room =>
	isVoiceOpen(room) ? changeSpeech(room, { cue: "ready" }) : room;

export const isSettled = (room: Room): boolean =>
	room.knowsPlace && Option.isNone(room.returnChapter);

const carriedOn = (room: Room, time: number, sentence: Sentence): Step => {
	const moved: Room = {
		...changeSpeech(room, { isAdvancing: true, cue: "none" }),
		sentence: Option.some(sentence),
		time,
		restoredTime: Option.none(),
		pausedAt: Option.none(),
		audioEnded: false,
	};

	const seek = Seek.make({ time, play: true });

	return Book.match(room.book, {
		Open: ({ contents }): Step =>
			room.isFollowing
				? andThen(spokenIn(moved, contents), (next) => [
						next,
						[seek, Follow.make({ id: spanOf(sentence) })],
					])
				: [moved, [seek]],
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});
};

export const underway = (room: Room, play: boolean): Step => {
	const { phase, wantsPlay } = room.speech;

	if (!SpeechPhase.guards.Making(phase) || !wantsPlay || !isSettled(room)) {
		return [room, []];
	}

	return Option.match(phase.passages, {
		onNone: (): Step => [room, []],
		onSome: (passages): Step => {
			const timeline = passageTimelineOf(passages);

			const sentence = Option.getOrElse(
				room.sentence,
				() => alignedOf(timeline)[0]?.sentence
			);

			const time =
				sentence === undefined ? undefined : startOf(timeline, sentence);

			if (
				sentence === undefined ||
				time === undefined ||
				!isLoaded(passages, trackOf(time))
			) {
				return [room, []];
			}

			const opened = attached(room, timeline, {
				phase: SpeechPhase.Underway({
					done: phase.done,
					total: phase.total,
					passages,
					track: 0,
					isFinished: false,
					whole: Option.none(),
				}),
				wantsPlay: false,
				cue: play ? "starting" : "none",
			});

			const next = andThen(goTo(opened, sentence, { play, time }), (went) => [
				went,
				[FocusPageIfLost.make()],
			]);

			return play
				? next
				: andThen(next, (held) => [cued(held), [announce("Narration ready")]]);
		},
	});
};

const Sought = Schema.Struct({ time: Schema.Finite, play: Schema.Boolean });

const steer = (room: Room, order: Order): Step => {
	const { phase, wantsPlay } = room.speech;

	if (!SpeechPhase.guards.Underway(phase) || !isCommand(order)) {
		return [room, [order]];
	}

	if (order.name === "Pause") {
		return [
			wantsPlay
				? changeSpeech({ ...room, audioStatus: "idle" }, { wantsPlay: false })
				: room,
			[order],
		];
	}

	const sought =
		order.name === "Seek" && "args" in order
			? Schema.decodeUnknownOption(Sought)(order.args)
			: Option.none();

	const asked =
		order.name === "Play"
			? Option.some({ time: room.time, play: true })
			: Option.map(sought, ({ time, play }) => ({
					time,
					play: play || wantsPlay,
				}));

	return Option.match(asked, {
		onNone: (): Step => [room, [order]],
		onSome: ({ time, play }): Step => {
			const track = trackOf(time);

			if (!isLoaded(phase.passages, track)) {
				return [
					changeSpeech(
						{
							...room,
							isPlaying: false,
							audioStatus: play ? "loading" : "idle",
						},
						{ wantsPlay: play }
					),
					[Pause.make()],
				];
			}

			return [
				changeSpeech(room, {
					phase: SpeechPhase.Underway({ ...phase, track }),
					wantsPlay: false,
				}),
				order.name === "Play" && track === phase.track
					? [order]
					: [Seek.make({ time, play })],
			];
		},
	});
};

export const steered = ([room, orders]: Step): Step => {
	let steps: Step = [room, []];

	for (const order of orders) {
		steps = andThen(steps, (next) => steer(next, order));
	}

	return steps;
};

export const passageEnded = (room: Room): Option.Option<Step> => {
	const { phase } = room.speech;

	if (!SpeechPhase.guards.Underway(phase)) {
		return Option.none();
	}

	if (trackOf(room.time) !== phase.track) {
		return Option.some([room, []]);
	}

	const { passages, whole } = phase;
	const after = spokenAfter(passages, phase.track - 1);

	if (after === -1) {
		return Option.none();
	}

	const pending = passageTimelineOf(passages);
	const first = passages.plan[after]?.sentences[0];
	const time = first === undefined ? undefined : startOf(pending, first);

	const sentence =
		time === undefined ? undefined : sentenceAt(alignedOf(pending), time);

	if (time === undefined || sentence === undefined) {
		return Option.none();
	}

	const isChapterOver =
		room.sleepEndOfChapter &&
		Option.exists(
			room.sentence,
			(was) => sectionOf(was) !== sectionOf(sentence)
		);

	if (isChapterOver) {
		return Option.some([
			awake({
				...room,
				sentence: Option.some(sentence),
				time,
				isPlaying: false,
				audioStatus: "idle",
			}),
			[toast("Paused by the sleep timer"), Seek.make({ time, play: false })],
		]);
	}

	return Option.some(
		Option.match(whole, {
			onNone: () => carriedOn(room, time, sentence),
			onSome: (timeline) =>
				carriedOn(
					withWhole(room, {
						version: passages.version,
						timeline,
						play: true,
					}),
					startOf(timeline, sentence) ?? 0,
					sentence
				),
		})
	);
};

interface FetchedPassage {
	readonly version: SpeechVersion;
	readonly passage: number;
	readonly url: string;
	readonly seconds: number;
	readonly timeline: Timeline;
	readonly isHidden: boolean;
}

export const fetchedPassage = (
	room: Room,
	{ version, passage, url, seconds, timeline, isHidden }: FetchedPassage
): Step => {
	const { phase, wantsPlay } = room.speech;

	const held = Option.getOrUndefined(
		Option.filter(passagesIn(room), (passages) => passages.version === version)
	);

	if (held === undefined) {
		return [room, [ReleasePassages.make({ kept: passageUrlsIn(room) })]];
	}

	const passages: Passages = {
		...held,
		loaded: { ...held.loaded, [passage]: { url, seconds, timeline } },
	};

	if (SpeechPhase.guards.Making(phase)) {
		return underway(
			changeSpeech(room, {
				phase: SpeechPhase.Making({
					...phase,
					passages: Option.some(passages),
				}),
			}),
			!isHidden
		);
	}

	if (!SpeechPhase.guards.Underway(phase) || !Book.guards.Open(room.book)) {
		return [room, []];
	}

	const known = passageTimelineOf(passages);
	const track = trackOfPassage(passage);

	const next = changeSpeech(
		{
			...room,
			book: Book.Open({ contents: room.book.contents, timeline: known }),
		},
		{ phase: SpeechPhase.Underway({ ...phase, passages }) }
	);

	if (trackOf(room.time) !== track || phase.track === track) {
		return [next, []];
	}

	const time = Option.getOrElse(
		Option.flatMapNullishOr(room.sentence, (sentence) =>
			startOf(known, sentence)
		),
		() => room.time
	);

	return [{ ...next, time }, [Seek.make({ time, play: wantsPlay })]];
};

export const heardIn = (
	work: WorkId,
	version: SpeechVersion,
	passage: number
): Stream.Stream<RoomMessage> =>
	Stream.fromEffect(
		Effect.gen(function* () {
			const api = yield* SpeechApi;

			const { audio, seconds, timeline } = yield* api.passage(
				work,
				version,
				passage
			);

			return RoomMessage.FetchedPassage({
				work,
				version,
				passage,
				seconds,
				timeline,
				url: heldPassage(audio),
				isHidden: hasDocument() && document.hidden,
			});
		}).pipe(Effect.retry(TRY_AGAIN), Effect.orDie)
	);
