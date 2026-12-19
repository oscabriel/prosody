import type {
	Chapter,
	Contents,
	Entry,
	Timeline,
} from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";

export interface Aligned {
	readonly sentence: Sentence;
	readonly start: number;
	readonly end: number;
}

const isAligned = (entry: Entry): entry is Entry & Aligned =>
	entry.start !== undefined && entry.end !== undefined;

const alignedCache = new WeakMap<Timeline, ReadonlyArray<Aligned>>();

export const alignedOf = (timeline: Timeline): ReadonlyArray<Aligned> => {
	const cached = alignedCache.get(timeline);

	if (cached !== undefined) {
		return cached;
	}

	const aligned = timeline
		.filter(isAligned)
		.toSorted((a, b) => a.start - b.start);

	alignedCache.set(timeline, aligned);

	return aligned;
};

export const sectionOf = (sentence: string): string =>
	sentence.split("#")[0] ?? "";

export const spanOf = (sentence: string): string =>
	sentence.split("#")[1] ?? "";

export const indexOf = (contents: Contents, path: string): number =>
	contents.sections.findIndex((section) => section.path === path);

const SEEK_PRECISION = 0.000001;

export const sentenceAt = (
	aligned: ReadonlyArray<Aligned>,
	time: number
): Sentence | undefined => {
	const through = time + SEEK_PRECISION + Math.abs(time) * Number.EPSILON;

	let low = 0;
	let high = aligned.length - 1;
	let found: Aligned | undefined;

	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		const entry = aligned[middle];

		if (entry !== undefined && entry.start <= through) {
			found = entry;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}

	return found?.sentence;
};

export const startOf = (
	timeline: Timeline,
	sentence: string
): number | undefined => {
	const at = timeline.findIndex((entry) => entry.sentence === sentence);

	if (at === -1) {
		return undefined;
	}

	return timeline.slice(at).find(isAligned)?.start;
};

export const spokenNear = (
	timeline: Timeline,
	sentence: string
): Sentence | undefined => {
	const path = sectionOf(sentence);

	const section = timeline.filter(
		(entry) => sectionOf(entry.sentence) === path
	);

	const at = section.findIndex((entry) => entry.sentence === sentence);

	if (at === -1) {
		return undefined;
	}

	for (let by = 0; by < section.length; by += 1) {
		for (const entry of [section[at + by], section[at - by]]) {
			if (entry !== undefined && isAligned(entry)) {
				return entry.sentence;
			}
		}
	}

	return undefined;
};

export const firstOn = (
	timeline: Timeline,
	path: string
): Sentence | undefined =>
	timeline.find((entry) => sectionOf(entry.sentence) === path)?.sentence;

export const chapterAt = (
	chapters: ReadonlyArray<Chapter>,
	time: number
): number =>
	Math.max(
		0,
		chapters.findLastIndex((chapter) => chapter.start <= time)
	);

export const sentenceOf = (path: string, span: string): Sentence =>
	Sentence.make(`${path}#${span}`);

export interface Stretch {
	readonly start: number;
	readonly end: number;
}

const stretchCache = new WeakMap<
	ReadonlyArray<Aligned>,
	ReadonlyMap<string, Stretch>
>();

const stretchesOf = (
	aligned: ReadonlyArray<Aligned>
): ReadonlyMap<string, Stretch> => {
	const cached = stretchCache.get(aligned);

	if (cached !== undefined) {
		return cached;
	}

	const stretches = new Map<string, Stretch>();

	for (const { sentence, start, end } of aligned) {
		const path = sectionOf(sentence);
		const known = stretches.get(path);

		stretches.set(
			path,
			known === undefined
				? { start, end }
				: {
						start: Math.min(known.start, start),
						end: Math.max(known.end, end),
					}
		);
	}

	stretchCache.set(aligned, stretches);

	return stretches;
};

export const sectionBounds = (
	aligned: ReadonlyArray<Aligned>,
	path: string
): Stretch | undefined => stretchesOf(aligned).get(path);

export const sectionDuration = (
	aligned: ReadonlyArray<Aligned>,
	path: string
): number => {
	const bounds = sectionBounds(aligned, path);

	return bounds === undefined ? 0 : bounds.end - bounds.start;
};

export const bookDuration = (aligned: ReadonlyArray<Aligned>): number => {
	let latest = 0;

	for (const stretch of stretchesOf(aligned).values()) {
		latest = Math.max(latest, stretch.end);
	}

	return latest;
};

export const matchesTime = (
	aligned: ReadonlyArray<Aligned>,
	sentence: Sentence,
	time: number
): boolean =>
	time >= 0 &&
	time <= bookDuration(aligned) &&
	sentenceAt(aligned, time) === sentence;

export const lengthOf = (stretch: Stretch): number =>
	Math.max(0, stretch.end - stretch.start);

export const timeIn = (stretch: Stretch, time: number): number =>
	Math.min(lengthOf(stretch), Math.max(0, time - stretch.start));
