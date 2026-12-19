import { assert, describe, it } from "@effect/vitest";

import {
	phonemesOf,
	speechParts,
	splitPhonemes,
} from "../src/SpeechPhonemes.ts";

const bare = (text: string) => text.replaceAll(/\s/gu, "");

describe("speech phonemes", () => {
	it("separates words from marks without losing a character", () => {
		const text = "“Well,” she said—quietly. Don't go!";
		const parts = speechParts(text);

		assert.strictEqual(parts.map((part) => part.text).join(""), text);
		assert.deepStrictEqual(
			parts.filter(({ kind }) => kind === "words").map((part) => part.text),
			["Well", " she said", "quietly", " Don't go"]
		);
	});

	it("turns espeak's sounds into the ones the voice learned", () => {
		assert.strictEqual(phonemesOf("həlˈo^ʊ wˈɜːld\n"), "həlˈO wˈɜɹld");
		assert.strictEqual(
			phonemesOf("bˈʌʔn̩ lˈɪɾə^l bˈɛɾɚ"),
			"bˈʌtᵊn lˈɪTᵊl bˈɛTəɹ"
		);
		assert.strictEqual(phonemesOf("(fr)bɔ̃ʒˈuʁ(en-us) d^ʒˈʌmp"), "bɔʒˈuʁ ʤˈʌmp");
	});

	it("leaves a short sentence whole", () => {
		assert.deepStrictEqual(splitPhonemes("həlˈO.", 250), ["həlˈO."]);
		assert.deepStrictEqual(splitPhonemes("…", 250), []);
	});

	it.each([
		["clauses", "wˈʌn tˈu θɹˈi, ".repeat(60)],
		["words", "wˈʌn ".repeat(200)],
		["one unbroken run", "ə".repeat(1201)],
		["one sound too many", `${"wˈʌn ".repeat(50)}.`],
	])("splits %s within the limit and keeps every sound", (_, phonemes) => {
		const pieces = splitPhonemes(phonemes, 250);

		assert.isAbove(pieces.length, 1);
		assert.strictEqual(bare(pieces.join("")), bare(phonemes));

		for (const piece of pieces) {
			assert.isAtMost(piece.length, 250);
			assert.isAtLeast(piece.length, 40);
		}
	});

	it("prefers to breathe at a full stop, then at a comma", () => {
		const stop = `${"wˈʌn ".repeat(25)}tˈu. ${"wˈʌn, ".repeat(25)}`;

		assert.match(splitPhonemes(stop, 250)[0] ?? "", /tˈu\.$/u);
		assert.match(splitPhonemes("wˈʌn tˈu, ".repeat(40), 250)[0] ?? "", /,$/u);
	});
});
