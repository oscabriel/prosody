import { assert, describe, it } from "@effect/vitest";
import { SpeechVersion } from "@prosody/domain/Reading/Speech";

import {
	firstSentenceAt,
	passageTimelineOf,
	passageToLoad,
	skippedTo,
	spokenAfter,
	withoutDistant,
} from "../src/Passages.ts";
import type { Passages } from "../src/SpeechModel.ts";
import { timeOn } from "../src/Tracks.ts";
import { at } from "./SpeechRoom.ts";

const PASSAGES = 8;

const SILENT = 2;

const sentencesOf = (passage: number) => [
	at("ch1.xhtml", `ps-${passage}a`),
	at("ch1.xhtml", `ps-${passage}b`),
];

const heard = (passage: number): Passages["loaded"][string] => {
	const [first, second] = sentencesOf(passage);

	return {
		url: `blob:${passage}`,
		seconds: 10,
		timeline:
			first === undefined || second === undefined
				? []
				: [
						{ sentence: first, state: "aligned", start: 0.5, end: 4 },
						{ sentence: second, state: "aligned", start: 4.5, end: 9.5 },
					],
	};
};

const passagesWith = (
	made: ReadonlyArray<number>,
	loaded: ReadonlyArray<number>
): Passages => ({
	version: SpeechVersion.make("1111111111111111"),
	made,
	plan: Array.from({ length: PASSAGES }, (_, passage) => ({
		sentences: sentencesOf(passage),
		spoken: passage !== SILENT,
	})),
	loaded: Object.fromEntries(
		loaded.map((passage) => [passage, heard(passage)])
	),
});

const loadedIn = ({ loaded }: Passages): ReadonlyArray<string> =>
	Object.keys(loaded);

describe("the timeline of unfinished narration", () => {
	it("gives every spoken sentence a time in its own passage", () => {
		const timeline = passageTimelineOf(passagesWith([0], [0]));

		assert.deepStrictEqual(
			timeline.slice(0, 6).map(({ start }) => start),
			[
				timeOn(1, 0.5),
				timeOn(1, 4.5),
				timeOn(2, 0),
				timeOn(2, 1),
				undefined,
				undefined,
			]
		);
	});

	it("passes over a passage with nothing to say", () => {
		const passages = passagesWith([], []);

		assert.strictEqual(spokenAfter(passages, 1), 3);
		assert.strictEqual(spokenAfter(passages, 7), -1);
	});

	it("names a passage by its first sentence", () => {
		const passages = passagesWith([], []);

		assert.strictEqual(
			firstSentenceAt(passages, at("ch1.xhtml", "ps-3b")),
			at("ch1.xhtml", "ps-3a")
		);
		assert.strictEqual(
			firstSentenceAt(passages, at("ch9.xhtml", "ps-1")),
			at("ch9.xhtml", "ps-1")
		);
	});
});

describe("choosing the next passage to load", () => {
	it("takes the one being heard, then the two after it", () => {
		const made = [0, 1, 3, 4, 5];

		assert.strictEqual(passageToLoad(passagesWith(made, []), timeOn(2, 0)), 1);
		assert.strictEqual(passageToLoad(passagesWith(made, [1]), timeOn(2, 0)), 3);
		assert.strictEqual(
			passageToLoad(passagesWith(made, [1, 3]), timeOn(2, 0)),
			4
		);
		assert.isUndefined(
			passageToLoad(passagesWith(made, [1, 3, 4]), timeOn(2, 0))
		);
	});

	it("leaves out what is not made yet", () => {
		assert.isUndefined(passageToLoad(passagesWith([0], [0]), timeOn(1, 0)));
		assert.strictEqual(
			passageToLoad(passagesWith([0, 3], [0]), timeOn(1, 0)),
			3
		);
	});

	it("lets go of passages far from the place, but not the one in the player", () => {
		const all = [0, 1, 3, 4, 5, 6, 7];

		assert.deepStrictEqual(
			loadedIn(withoutDistant(passagesWith(all, all), timeOn(5, 0), 5)),
			["3", "4", "5", "6"]
		);
		assert.deepStrictEqual(
			loadedIn(withoutDistant(passagesWith(all, all), timeOn(8, 0), 1)),
			["0", "5", "6", "7"]
		);
	});
});

describe("skipping through unfinished narration", () => {
	const passages = passagesWith([0, 1, 3, 4], [0, 1, 3]);

	it("stays inside a passage when there is room", () => {
		assert.strictEqual(skippedTo(passages, timeOn(1, 2), 5), timeOn(1, 7));
		assert.strictEqual(skippedTo(passages, timeOn(1, 7), -5), timeOn(1, 2));
	});

	it("crosses into the next or previous spoken passage", () => {
		assert.strictEqual(skippedTo(passages, timeOn(2, 8), 5), timeOn(4, 3));
		assert.strictEqual(skippedTo(passages, timeOn(4, 3), -5), timeOn(2, 8));
	});

	it("goes to the start of a passage it does not have", () => {
		assert.strictEqual(skippedTo(passages, timeOn(4, 8), 30), timeOn(5, 0));
	});

	it("stops at either end", () => {
		const last = passagesWith([7], [7]);

		assert.strictEqual(skippedTo(passages, timeOn(1, 3), -15), timeOn(1, 0));
		assert.strictEqual(skippedTo(last, timeOn(8, 3), 30), timeOn(8, 10));
		assert.strictEqual(skippedTo(last, timeOn(8, 3), -15), timeOn(8, 0));
	});
});
