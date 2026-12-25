import type { Entry, Timeline } from "@prosody/domain/Reading/Copy";
import type { Sentence } from "@prosody/domain/Reading/Sentence";
import { Option } from "effect";

import type { Room } from "./RoomContract.ts";
import { SpeechPhase } from "./SpeechModel.ts";
import type { Passages } from "./SpeechModel.ts";
import { timeOn, trackOf, withinTrack } from "./Tracks.ts";

const LOADED_AHEAD = 3;

const LOADED_BEHIND = 2;

export const trackOfPassage = (passage: number): number => passage + 1;

const passageOn = (time: number): number => trackOf(time) - 1;

export const passagesIn = (room: Room): Option.Option<Passages> => {
	const { phase } = room.speech;

	if (SpeechPhase.guards.Underway(phase)) {
		return Option.some(phase.passages);
	}

	return SpeechPhase.guards.Making(phase) ? phase.passages : Option.none();
};

export const isUnderway = (room: Room): boolean =>
	SpeechPhase.guards.Underway(room.speech.phase);

export const awaitsPassage = (room: Room): boolean =>
	isUnderway(room) && room.speech.wantsPlay;

export const isGoing = (room: Room): boolean =>
	room.isPlaying || awaitsPassage(room);

export const isOnTrack = (room: Room, time: number): boolean =>
	!isUnderway(room) || trackOf(time) === trackOf(room.time);

export const isLoaded = ({ loaded }: Passages, track: number): boolean =>
	loaded[track - 1] !== undefined;

const pendingEntry = (
	track: number,
	sentence: Sentence,
	index: number
): Entry => ({
	sentence,
	state: "aligned",
	start: timeOn(track, index),
	end: timeOn(track, index + 1),
});

export const passageTimelineOf = (passages: Passages): Timeline =>
	passages.plan.flatMap(({ sentences, spoken }, passage): Timeline => {
		const track = trackOfPassage(passage);
		const held = passages.loaded[passage];

		if (!spoken) {
			return sentences.map((sentence) => ({ sentence, state: "unaligned" }));
		}

		return held === undefined
			? sentences.map((sentence, index) => pendingEntry(track, sentence, index))
			: held.timeline.map((entry) =>
					entry.start === undefined || entry.end === undefined
						? entry
						: {
								...entry,
								start: timeOn(track, entry.start),
								end: timeOn(track, entry.end),
							}
				);
	});

export const spokenAfter = ({ plan }: Passages, passage: number): number =>
	plan.findIndex(({ spoken }, index) => spoken && index > passage);

const spokenBefore = ({ plan }: Passages, passage: number): number =>
	plan.findLastIndex(({ spoken }, index) => spoken && index < passage);

const aheadOf = (
	passages: Passages,
	passage: number
): ReadonlyArray<number> => {
	const ahead: Array<number> = [];
	let next = passage;

	while (next !== -1 && ahead.length < LOADED_AHEAD) {
		ahead.push(next);
		next = spokenAfter(passages, next);
	}

	return ahead;
};

export const passageToLoad = (
	passages: Passages,
	time: number
): number | undefined =>
	aheadOf(passages, passageOn(time)).find(
		(passage) =>
			passages.loaded[passage] === undefined && passages.made.includes(passage)
	);

export const withoutDistant = (
	passages: Passages,
	time: number,
	track: number
): Passages => {
	const place = passageOn(time);
	const ahead = new Set(aheadOf(passages, place));

	return {
		...passages,
		loaded: Object.fromEntries(
			Object.entries(passages.loaded).filter(([key]) => {
				const passage = Number(key);

				return (
					ahead.has(passage) ||
					passage === track - 1 ||
					(passage < place && place - passage <= LOADED_BEHIND)
				);
			})
		),
	};
};

const secondsOf = ({ loaded }: Passages, passage: number): number =>
	loaded[passage]?.seconds ?? 0;

export const skippedTo = (
	passages: Passages,
	time: number,
	seconds: number
): number => {
	let passage = passageOn(time);
	let within = withinTrack(time) + seconds;

	while (within < 0) {
		const before = spokenBefore(passages, passage);

		if (before === -1 || !passages.made.includes(before)) {
			within = 0;
			break;
		}

		passage = before;
		within =
			passages.loaded[before] === undefined
				? 0
				: within + secondsOf(passages, before);
	}

	while (within >= secondsOf(passages, passage)) {
		const after = spokenAfter(passages, passage);

		if (passages.loaded[passage] === undefined || after === -1) {
			within = secondsOf(passages, passage);
			break;
		}

		within -= secondsOf(passages, passage);
		passage = after;
	}

	return timeOn(trackOfPassage(passage), within);
};

export const passageUrlIn = (room: Room): string | undefined => {
	const { phase } = room.speech;

	return SpeechPhase.guards.Underway(phase)
		? phase.passages.loaded[phase.track - 1]?.url
		: undefined;
};

export const passageUrlsIn = (room: Room): ReadonlyArray<string> =>
	Option.match(passagesIn(room), {
		onNone: () => [],
		onSome: ({ loaded }) => Object.values(loaded).map(({ url }) => url),
	});

export const firstSentenceAt = (
	passages: Passages,
	sentence: Sentence
): Sentence =>
	passages.plan.find(({ sentences }) => sentences.includes(sentence))
		?.sentences[0] ?? sentence;
