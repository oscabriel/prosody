import { assert, describe, it } from "@effect/vitest";

import { isSpeakable, latinShare, sayable } from "../src/SpeechWords.ts";

describe("words for speech", () => {
	it.each([
		["Dr. Smith met Mrs. Jones.", "Doctor Smith met Missus Jones."],
		["St. John arrived.", "Saint John arrived."],
		["It cost $5.", "It cost five dollars ."],
		[
			"It cost $1,234.50 today.",
			"one thousand two hundred thirty four dollars and fifty cents today.",
		],
		["About £1 each.", "one pound each."],
		["It was $0.99 then.", "It was ninety nine cents then."],
		["Over 1,234 people", "Over one thousand two hundred thirty four people"],
		["A $2.5 million grant.", "A two point five million dollars grant."],
		["Pi is 3.14, roughly.", "three point one four , roughly."],
		["In 1984 it rained.", "In nineteen eighty four it rained."],
		["At 3:45 we left.", "At three forty five we left."],
		["Use Node.js v1.2.3 now.", "Node dot js"],
		["Run 2.0.1 today.", "two point zero point one today."],
		["See https://www.example.com/a/b?c=d.", "See example dot com."],
		["Up 5% & rising", "five percent and rising"],
		["The 21st of May", "The twenty first of May"],
		["From 1914–1918 it raged.", "nineteen fourteen to nineteen eighteen"],
		["Wait... what?", "Wait… what?"],
		["He paused - then ran.", "He paused—then ran."],
		["J. R. R. Tolkien wrote.", "J R R Tolkien wrote."],
		["A.I. at 5 p.m. today", "eigh I at five P M today"],
		[
			"It raised €3bn and $5k.",
			"three billion euros and five thousand dollars",
		],
		["He lives in the U.S.", "U S."],
	])("says %s", (written, said) => {
		assert.include(sayable(written), said);
	});

	it("keeps no character the voice would trip over", () => {
		const said = sayable("**Bold** `code` <b> 🎉 你好 naïve [[x]] a_b\u00ADc");

		assert.notMatch(said, /[*`<>_[\]🎉你好\u00AD]/u);
		assert.include(said, "naïve");
	});

	it.each(["***", "—", "🎉", "你好。", "", "“…”"])(
		"finds nothing to say in %s",
		(written) => {
			assert.isFalse(isSpeakable(sayable(written)));
		}
	);

	it("measures how much of a text is in the Latin alphabet", () => {
		assert.strictEqual(latinShare(["naïve café"]), 1);
		assert.strictEqual(latinShare(["123", "***"]), 1);
		assert.strictEqual(latinShare(["привет"]), 0);
		assert.isBelow(latinShare(["Hi, это статья о чтении"]), 0.5);
	});
});
