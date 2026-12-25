import { assert, describe, it } from "@effect/vitest";

import { madeOf, nextPassage, passagesOf } from "../src/SpeechPassages.ts";

const sentence = (section: string, at: number, letters: number) => ({
	key: `${section}#ps-${at}`,
	text: letters === 0 ? "***" : "a".repeat(letters),
});

describe("speech passages", () => {
	it("cover every sentence once, in order, inside one section", () => {
		const sentences = [
			sentence("one", 1, 0),
			sentence("one", 2, 300),
			sentence("one", 3, 150),
			sentence("one", 4, 100),
			sentence("one", 5, 0),
			sentence("one", 6, 900),
			sentence("one", 7, 10),
			sentence("two", 1, 0),
			sentence("three", 1, 5),
		];

		assert.deepStrictEqual(passagesOf(sentences), [
			{ first: 0, count: 3, spoken: true },
			{ first: 3, count: 2, spoken: true },
			{ first: 5, count: 1, spoken: true },
			{ first: 6, count: 1, spoken: true },
			{ first: 7, count: 1, spoken: false },
			{ first: 8, count: 1, spoken: true },
		]);
	});

	it("go on from the wanted sentence before filling in what came before", () => {
		const passages = [
			{ first: 0, count: 2, spoken: true },
			{ first: 2, count: 2, spoken: true },
			{ first: 4, count: 1, spoken: false },
			{ first: 5, count: 2, spoken: true },
		];

		assert.strictEqual(nextPassage(passages, new Set(), 3), 1);
		assert.strictEqual(nextPassage(passages, new Set([1]), 3), 3);
		assert.strictEqual(nextPassage(passages, new Set([1, 3]), 3), 0);
		assert.strictEqual(nextPassage(passages, new Set([0, 1, 3]), 3), -1);
	});

	it("count as made once both files are there", () => {
		assert.deepStrictEqual(
			madeOf([
				"plan.json",
				"10.json",
				"10.m4a",
				"2.m4a",
				"2.json",
				"3.m4a",
				"4.json",
				"passage.partial.json",
				"whole",
			]),
			[2, 10]
		);
	});
});
