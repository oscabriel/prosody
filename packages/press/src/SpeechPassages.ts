import type { MarkedSentence } from "@prosody/aligner/MarkedSections";
import { isSpeakable, sayable } from "@prosody/aligner/SpeechWords";
import { passageAudio } from "@prosody/domain/Reading/Speech";

export interface Passage {
	readonly first: number;
	readonly count: number;
	readonly spoken: boolean;
}

const LETTERS = 500;

export const sectionOf = (key: string): string => key.split("#")[0] ?? "";

export const passagesOf = (
	sentences: ReadonlyArray<MarkedSentence>
): ReadonlyArray<Passage> => {
	const passages: Array<Passage> = [];
	let section: string | undefined;
	let first = 0;
	let letters = 0;
	let spoken = false;

	const close = (end: number) => {
		if (end > first) {
			passages.push({ first, count: end - first, spoken });
		}

		first = end;
		letters = 0;
		spoken = false;
	};

	for (const [index, { key, text }] of sentences.entries()) {
		const said = sayable(text);
		const isSpoken = isSpeakable(said);
		const own = isSpoken ? said.length : 0;

		const isFull = spoken && isSpoken && letters + own > LETTERS;

		if (sectionOf(key) !== section || isFull) {
			close(index);
			section = sectionOf(key);
		}

		letters += own;
		spoken ||= isSpoken;
	}

	close(sentences.length);

	return passages;
};

export const nextPassage = (
	passages: ReadonlyArray<Passage>,
	made: ReadonlySet<number>,
	wanted: number
): number => {
	const isUnmade = ({ spoken }: Passage, index: number) =>
		spoken && !made.has(index);

	const ahead = passages.findIndex(
		(passage, index) =>
			passage.first + passage.count > wanted && isUnmade(passage, index)
	);

	return ahead === -1 ? passages.findIndex(isUnmade) : ahead;
};

export const madeOf = (names: ReadonlyArray<string>): ReadonlyArray<number> => {
	const held = new Set(names);

	return names
		.flatMap((name) => {
			const passage = Number(/^(?<at>\d+)\.json$/u.exec(name)?.groups?.at);

			return held.has(passageAudio(passage)) ? [passage] : [];
		})
		.toSorted((one, other) => one - other);
};
