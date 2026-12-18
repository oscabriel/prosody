import { Effect, Schema } from "effect";

import type { MarkedSentence } from "./MarkedSections.ts";
import type { Entry } from "./Overlay.ts";

export interface SpeechClip {
	readonly samples: number;
	readonly silent?: boolean | undefined;
	readonly pauseAfter?: number | undefined;
}

export interface SpeechTimelineInput {
	readonly sentences: ReadonlyArray<MarkedSentence>;
	readonly clips: ReadonlyArray<SpeechClip>;
	readonly sampleRate: number;
	readonly gapSamples?: number | undefined;
	readonly leadingSamples?: number | undefined;
	readonly expectedTotalSamples?: number | undefined;
}

export interface SpeechTimeline {
	readonly entries: ReadonlyArray<Entry>;
	readonly totalSamples: number;
	readonly duration: number;
	readonly sampleRate: number;
	readonly spoken: number;
	readonly silent: number;
}

export class InvalidSpeechTimeline extends Schema.TaggedError<InvalidSpeechTimeline>()(
	"InvalidSpeechTimeline",
	{ reason: Schema.String }
) {}

const isNonNegativeInt = (value: number): boolean =>
	Number.isInteger(value) && value >= 0;

const isPositiveInt = (value: number): boolean =>
	Number.isInteger(value) && value > 0;

export const validateTimelineEntries = Effect.fnUntraced(function* (
	entries: ReadonlyArray<Entry>
): Effect.fn.Return<ReadonlyArray<Entry>, InvalidSpeechTimeline> {
	if (entries.length === 0) {
		return yield* new InvalidSpeechTimeline({
			reason: "timeline has no entries",
		});
	}

	const seen = new Set<string>();
	let previousEnd = 0;
	let aligned = 0;

	for (const [index, entry] of entries.entries()) {
		if (entry.sentence.trim() === "") {
			return yield* new InvalidSpeechTimeline({
				reason: `entry ${index} has an empty sentence key`,
			});
		}

		if (seen.has(entry.sentence)) {
			return yield* new InvalidSpeechTimeline({
				reason: `duplicate sentence key "${entry.sentence}"`,
			});
		}

		seen.add(entry.sentence);

		if (entry.state === "unaligned") {
			if (entry.start !== undefined || entry.end !== undefined) {
				return yield* new InvalidSpeechTimeline({
					reason: `silent entry "${entry.sentence}" must not carry timing bounds`,
				});
			}

			continue;
		}

		if (
			entry.start === undefined ||
			entry.end === undefined ||
			!Number.isFinite(entry.start) ||
			!Number.isFinite(entry.end)
		) {
			return yield* new InvalidSpeechTimeline({
				reason: `aligned entry "${entry.sentence}" has missing or non-finite bounds`,
			});
		}

		if (entry.start < 0 || entry.end <= entry.start) {
			return yield* new InvalidSpeechTimeline({
				reason: `aligned entry "${entry.sentence}" has invalid bounds [${entry.start}, ${entry.end}]`,
			});
		}

		if (entry.start < previousEnd) {
			return yield* new InvalidSpeechTimeline({
				reason: `aligned entry "${entry.sentence}" overlaps previous end (${entry.start} < ${previousEnd})`,
			});
		}

		previousEnd = entry.end;
		aligned += 1;
	}

	if (aligned === 0) {
		return yield* new InvalidSpeechTimeline({
			reason: "timeline has no spoken entries",
		});
	}

	return entries;
});

interface ValidatedParams {
	readonly gapSamples: number;
	readonly leadingSamples: number;
	readonly lastSpokenIndex: number;
}

const validateParams = Effect.fnUntraced(function* (
	input: SpeechTimelineInput
): Effect.fn.Return<ValidatedParams, InvalidSpeechTimeline> {
	if (!isPositiveInt(input.sampleRate)) {
		return yield* new InvalidSpeechTimeline({
			reason: `sample rate must be a positive integer, got ${input.sampleRate}`,
		});
	}

	const gapSamples = input.gapSamples ?? 0;

	if (!isNonNegativeInt(gapSamples)) {
		return yield* new InvalidSpeechTimeline({
			reason: `gap samples must be a non-negative integer, got ${gapSamples}`,
		});
	}

	const leadingSamples = input.leadingSamples ?? 0;

	if (!isNonNegativeInt(leadingSamples)) {
		return yield* new InvalidSpeechTimeline({
			reason: `leading samples must be a non-negative integer, got ${leadingSamples}`,
		});
	}

	if (
		input.expectedTotalSamples !== undefined &&
		!isNonNegativeInt(input.expectedTotalSamples)
	) {
		return yield* new InvalidSpeechTimeline({
			reason: `expected total samples must be a non-negative integer, got ${input.expectedTotalSamples}`,
		});
	}

	if (input.sentences.length === 0) {
		return yield* new InvalidSpeechTimeline({
			reason: "cannot build a timeline with no sentences",
		});
	}

	if (input.sentences.length !== input.clips.length) {
		return yield* new InvalidSpeechTimeline({
			reason: `expected ${input.sentences.length} clips to match sentences, got ${input.clips.length}`,
		});
	}

	const lastSpokenIndex = input.clips.findLastIndex(
		(clip) => clip.silent !== true
	);

	if (lastSpokenIndex === -1) {
		return yield* new InvalidSpeechTimeline({
			reason: "cannot build a timeline with no spoken clips",
		});
	}

	return { gapSamples, leadingSamples, lastSpokenIndex };
});

export const buildSpeechTimeline = Effect.fnUntraced(function* (
	input: SpeechTimelineInput
): Effect.fn.Return<SpeechTimeline, InvalidSpeechTimeline> {
	const { gapSamples, leadingSamples, lastSpokenIndex } =
		yield* validateParams(input);

	const entries: Array<Entry> = [];
	let cursor = leadingSamples;
	let spoken = 0;
	let silent = 0;

	for (const [index, sentence] of input.sentences.entries()) {
		const clip = input.clips[index];

		if (clip === undefined) {
			return yield* new InvalidSpeechTimeline({
				reason: `missing clip for sentence "${sentence.key}"`,
			});
		}

		if (clip.pauseAfter !== undefined && !isNonNegativeInt(clip.pauseAfter)) {
			return yield* new InvalidSpeechTimeline({
				reason: `clip pauseAfter for "${sentence.key}" must be a non-negative integer`,
			});
		}

		if (clip.silent === true) {
			if (!isNonNegativeInt(clip.samples)) {
				return yield* new InvalidSpeechTimeline({
					reason: `silent clip for "${sentence.key}" must have non-negative integer samples`,
				});
			}

			cursor += clip.samples + (clip.pauseAfter ?? 0);
			entries.push({ sentence: sentence.key, state: "unaligned" });
			silent += 1;
			continue;
		}

		if (!isPositiveInt(clip.samples)) {
			return yield* new InvalidSpeechTimeline({
				reason: `spoken clip for "${sentence.key}" must have positive integer samples`,
			});
		}

		const startSample = cursor;
		const endSample = cursor + clip.samples;
		const start = startSample / input.sampleRate;
		const end = endSample / input.sampleRate;

		entries.push({
			sentence: sentence.key,
			state: "aligned",
			start,
			end,
		});

		const pause = clip.pauseAfter ?? (index < lastSpokenIndex ? gapSamples : 0);

		cursor = endSample + pause;
		spoken += 1;
	}

	if (
		input.expectedTotalSamples !== undefined &&
		cursor !== input.expectedTotalSamples
	) {
		return yield* new InvalidSpeechTimeline({
			reason: `expected ${input.expectedTotalSamples} total samples, counted ${cursor}`,
		});
	}

	yield* validateTimelineEntries(entries);

	return {
		entries,
		totalSamples: cursor,
		duration: cursor / input.sampleRate,
		sampleRate: input.sampleRate,
		spoken,
		silent,
	};
});
