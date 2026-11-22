import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";

import { Book } from "./Model.ts";
import type { Room } from "./Model.ts";
import type { Spot } from "./Steps.ts";
import {
	alignedOf,
	bookDuration,
	indexOf,
	sectionOf,
	spanOf,
} from "./Timeline.ts";

const PRECISION = 10_000;

const part = (of: number, whole: number): number | null =>
	whole > 0
		? Math.round(Math.min(1, Math.max(0, of / whole)) * PRECISION) / PRECISION
		: null;

const ORDINAL = /(?<ordinal>\d+)$/u;

const ordinalOf = (sentence: string): number =>
	Number(ORDINAL.exec(spanOf(sentence))?.groups?.ordinal ?? Number.NaN);

const throughSections = (
	contents: Contents,
	sentence: string
): number | null => {
	const section = indexOf(contents, sectionOf(sentence));
	const ordinal = ordinalOf(sentence);
	const counts = contents.sections.map((entry) => entry.sentences);

	if (section === -1 || !Number.isFinite(ordinal) || counts.includes(0)) {
		return null;
	}

	const before = counts
		.slice(0, section)
		.reduce((sum, count) => sum + count, 0);

	const whole = counts.reduce((sum, count) => sum + count, 0);

	return part(before + Math.min(ordinal, counts[section] ?? 0), whole);
};

const throughText = (
	contents: Contents,
	timeline: Timeline,
	sentence: string
): number | null => {
	const spoken = timeline.findIndex((entry) => entry.sentence === sentence);

	return spoken === -1
		? throughSections(contents, sentence)
		: part(spoken + 1, timeline.length);
};

const lengthOf = (contents: Contents, timeline: Timeline): number =>
	contents.chapters.at(-1)?.end ?? bookDuration(alignedOf(timeline));

export const progressOf = (room: Room, spot: Spot): number | null =>
	Book.match(room.book, {
		Open: ({ contents, timeline }) => {
			if (spot.page !== null) {
				return part(spot.page, contents.pictures.length);
			}

			if (spot.sentence !== null) {
				return throughText(contents, timeline, spot.sentence);
			}

			return spot.time === null
				? null
				: part(spot.time, lengthOf(contents, timeline));
		},
		Opening: () => null,
		Unmade: () => null,
		Failed: () => null,
	});
