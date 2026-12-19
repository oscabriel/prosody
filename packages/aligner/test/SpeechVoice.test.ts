import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import { clipOf, VOICE_SAMPLE_RATE } from "../src/SpeechVoice.ts";

const tone = (seconds: number, quiet: number) => {
	const edge = Math.round(quiet * VOICE_SAMPLE_RATE);
	const voiced = Math.round(seconds * VOICE_SAMPLE_RATE);

	return Float32Array.from({ length: voiced + 2 * edge }, (_, index) =>
		index >= edge && index < edge + voiced ? 0.5 : 0
	);
};

describe("a spoken clip", () => {
	it.effect("trims the quiet around speech to a fixed margin", () =>
		Effect.gen(function* () {
			const clip = yield* clipOf(tone(1, 0.4), 15);

			assert.strictEqual(clip.length, 27_600);
		})
	);

	it.effect.each([
		["nothing", new Float32Array(0), 10],
		["silence", new Float32Array(VOICE_SAMPLE_RATE), 10],
		["a broken sample", Float32Array.of(0.5, Number.NaN), 1],
		["speech cut short", tone(1, 0.4), 200],
		["speech that runs on", tone(20, 0.4), 10],
	] as const)("refuses %s", ([, samples, tokens]) =>
		Effect.gen(function* () {
			const refused = yield* Effect.flip(clipOf(samples, tokens));

			assert.strictEqual(refused._tag, "VoiceFailed");
		})
	);
});
