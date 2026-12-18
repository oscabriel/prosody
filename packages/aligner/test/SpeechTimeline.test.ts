import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { assert, describe, it, layer } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, Stream } from "effect";
import { strToU8, zipSync } from "fflate";

import { Acoustic } from "../src/Acoustic.ts";
import { Aligner } from "../src/Aligner.ts";
import { Audio } from "../src/Audio.ts";
import type { Document } from "../src/Document.ts";
import type { Emissions } from "../src/Emissions.ts";
import { open } from "../src/Epub.ts";
import { fromMarkdown } from "../src/Markdown.ts";
import { markDocument, markSections } from "../src/MarkedSections.ts";
import type { MarkedSentence } from "../src/MarkedSections.ts";
import type { Entry } from "../src/Overlay.ts";
import {
	buildSpeechTimeline,
	validateTimelineEntries,
} from "../src/SpeechTimeline.ts";
import type { SpeechClip } from "../src/SpeechTimeline.ts";
import { SpotCheck } from "../src/SpotCheck.ts";

const PlatformLayer = Layer.mergeAll(BunFileSystem.layer, BunPath.layer);

const unused = (name: string) => Effect.die(`${name} is not stubbed`);

const sectionOf = (key: string): string => key.split("#")[0] ?? "";

const sentenceAt = (
	entries: ReadonlyArray<Entry>,
	time: number
): string | undefined => {
	const aligned = entries.filter(
		(entry) =>
			entry.state === "aligned" &&
			entry.start !== undefined &&
			entry.end !== undefined
	);

	let low = 0;
	let high = aligned.length - 1;
	let found: Entry | undefined;

	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		const entry = aligned[middle];

		if (entry !== undefined && (entry.start ?? Infinity) <= time) {
			found = entry;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}

	return found?.sentence;
};

const startOf = (
	entries: ReadonlyArray<Entry>,
	sentence: string
): number | undefined => {
	const at = entries.findIndex((entry) => entry.sentence === sentence);

	if (at === -1) {
		return undefined;
	}

	return entries
		.slice(at)
		.find((entry) => entry.start !== undefined && entry.end !== undefined)
		?.start;
};

interface FakeVoiceResult {
	readonly clips: ReadonlyArray<SpeechClip>;
	readonly sampleBounds: ReadonlyArray<readonly [number, number] | undefined>;
	readonly totalSamples: number;
}

const pauseAfterOf = (
	isLast: boolean,
	crossesSection: boolean,
	gapSamples: number,
	sectionBreakSamples: number
): number => {
	if (isLast) {
		return 0;
	}

	return crossesSection ? sectionBreakSamples : gapSamples;
};

const fakeVoice = (
	sentences: ReadonlyArray<MarkedSentence>,
	options: {
		readonly baseSamples: number;
		readonly stepSamples: number;
		readonly gapSamples: number;
		readonly sectionBreakSamples: number;
		readonly silentKeys?: ReadonlySet<string> | undefined;
	}
): FakeVoiceResult => {
	const silentKeys = options.silentKeys ?? new Set<string>();

	const lastSpokenIndex = sentences.findLastIndex(
		(sentence) => !silentKeys.has(sentence.key)
	);

	const clips: Array<SpeechClip> = [];
	const sampleBounds: Array<readonly [number, number] | undefined> = [];
	let cursor = 0;

	for (const [index, sentence] of sentences.entries()) {
		if (silentKeys.has(sentence.key)) {
			clips.push({ samples: 0, silent: true });
			sampleBounds.push(undefined);
			continue;
		}

		const samples = options.baseSamples + index * options.stepSamples;
		const next = sentences[index + 1];

		const crossesSection =
			next !== undefined && sectionOf(next.key) !== sectionOf(sentence.key);

		const pauseAfter = pauseAfterOf(
			index >= lastSpokenIndex,
			crossesSection,
			options.gapSamples,
			options.sectionBreakSamples
		);

		clips.push({ samples, pauseAfter });
		sampleBounds.push([cursor, cursor + samples] as const);
		cursor += samples + pauseAfter;
	}

	return { clips, sampleBounds, totalSamples: cursor };
};

const multiChapterEpubBytes = zipSync({
	"META-INF/container.xml": strToU8(
		'<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
	),
	"OEBPS/content.opf": strToU8(
		[
			'<package xmlns="http://www.idpf.org/2007/opf" version="3.0">',
			'<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Three Parts</dc:title></metadata>',
			"<manifest>",
			'<item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>',
			'<item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>',
			'<item id="ch3" href="Text/ch3.xhtml" media-type="application/xhtml+xml"/>',
			"</manifest>",
			"<spine>",
			'<itemref idref="ch1"/>',
			'<itemref idref="ch2"/>',
			'<itemref idref="ch3"/>',
			"</spine>",
			"</package>",
		].join("")
	),
	"OEBPS/Text/ch1.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head><body><p>Alpha one. Beta two.</p></body></html>'
	),
	"OEBPS/Text/ch2.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Two</title></head><body><p>Gamma three. Delta four. Epsilon five.</p></body></html>'
	),
	"OEBPS/Text/ch3.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Three</title></head><body><p>Zeta six. Eta seven.</p></body></html>'
	),
});

interface SyntheticAudio {
	readonly tokenByWord: ReadonlyMap<string, number>;
	readonly emissions: Emissions;
}

const syntheticEmissions = (
	groups: ReadonlyArray<ReadonlyArray<string>>
): SyntheticAudio => {
	const words = [...new Set(groups.flat())];
	const vocabulary = words.map((word) => `▁${word}`);
	const tokenByWord = new Map(words.map((word, index) => [word, index]));
	const frames: Array<number> = [-1, -1];

	for (const group of groups) {
		for (const word of group) {
			const id = tokenByWord.get(word) ?? 0;

			frames.push(id, id, -1);
		}

		frames.push(-1, -1, -1);
	}

	const kept = 2;
	const ids = new Uint16Array(frames.length * kept);
	const scores = new Float32Array(frames.length * kept);
	const blank = new Float32Array(frames.length);

	for (const [frameIndex, token] of frames.entries()) {
		const sure = token === -1 ? 0 : token;

		ids[frameIndex * kept] = sure;
		ids[frameIndex * kept + 1] = (sure + 1) % vocabulary.length;
		scores[frameIndex * kept] = token === -1 ? -6 : -0.05;
		scores[frameIndex * kept + 1] = -7;
		blank[frameIndex] = token === -1 ? -0.05 : -4;
	}

	const secondsPerFrame = 0.08;
	const secondsPerLoudness = 0.01;
	const totalSeconds = frames.length * secondsPerFrame;
	const loudnessLength = Math.round(totalSeconds / secondsPerLoudness);

	const loudness = Float32Array.from({ length: loudnessLength }, (_, step) => {
		const frame = Math.min(
			frames.length - 1,
			Math.floor((step * secondsPerLoudness) / secondsPerFrame)
		);

		return (frames[frame] ?? -1) === -1 ? -70 : -18;
	});

	return {
		tokenByWord,
		emissions: {
			frames: frames.length,
			secondsPerFrame,
			kept,
			ids,
			scores,
			blank,
			loudness,
			secondsPerLoudness,
			tracks: [totalSeconds],
			vocabulary,
		},
	};
};

describe("SpeechTimeline builder and validator", () => {
	const sampleSentences: ReadonlyArray<MarkedSentence> = [
		{ key: "s1.xhtml#ps-1", text: "First." },
		{ key: "s1.xhtml#ps-2", text: "Second." },
		{ key: "s1.xhtml#ps-3", text: "Third." },
	];

	it.effect(
		"builds exact non-overlapping bounds on a single sample clock",
		() =>
			Effect.gen(function* () {
				const built = yield* buildSpeechTimeline({
					sentences: sampleSentences,
					clips: [
						{ samples: 24_000 },
						{ samples: 12_000 },
						{ samples: 36_000 },
					],
					sampleRate: 24_000,
					gapSamples: 2400,
					leadingSamples: 1200,
					expectedTotalSamples: 78_000,
				});

				assert.strictEqual(built.spoken, 3);
				assert.strictEqual(built.silent, 0);
				assert.strictEqual(built.totalSamples, 78_000);
				assert.strictEqual(built.duration, 3.25);
				assert.deepStrictEqual(built.entries, [
					{
						sentence: "s1.xhtml#ps-1",
						state: "aligned",
						start: 0.05,
						end: 1.05,
					},
					{
						sentence: "s1.xhtml#ps-2",
						state: "aligned",
						start: 1.15,
						end: 1.65,
					},
					{
						sentence: "s1.xhtml#ps-3",
						state: "aligned",
						start: 1.75,
						end: 3.25,
					},
				]);
			})
	);

	it.effect("keeps explicit silent markers as unaligned entries in order", () =>
		Effect.gen(function* () {
			const built = yield* buildSpeechTimeline({
				sentences: sampleSentences,
				clips: [
					{ samples: 24_000 },
					{ samples: 4800, silent: true },
					{ samples: 24_000 },
				],
				sampleRate: 24_000,
				gapSamples: 2400,
			});

			assert.strictEqual(built.spoken, 2);
			assert.strictEqual(built.silent, 1);
			assert.strictEqual(built.totalSamples, 55_200);
			assert.deepStrictEqual(built.entries, [
				{ sentence: "s1.xhtml#ps-1", state: "aligned", start: 0, end: 1 },
				{ sentence: "s1.xhtml#ps-2", state: "unaligned" },
				{ sentence: "s1.xhtml#ps-3", state: "aligned", start: 1.3, end: 2.3 },
			]);
		})
	);

	it.effect(
		"rejects invalid inputs, empty clips, all-silent timelines, and length mismatches",
		() =>
			Effect.gen(function* () {
				const invalidCases = [
					buildSpeechTimeline({
						sentences: [],
						clips: [],
						sampleRate: 24_000,
					}),
					buildSpeechTimeline({
						sentences: sampleSentences,
						clips: [{ samples: 24_000 }],
						sampleRate: 24_000,
					}),
					buildSpeechTimeline({
						sentences: sampleSentences,
						clips: [{ samples: 24_000 }, { samples: 0 }, { samples: 24_000 }],
						sampleRate: 24_000,
					}),
					buildSpeechTimeline({
						sentences: sampleSentences,
						clips: [
							{ samples: 0, silent: true },
							{ samples: 0, silent: true },
							{ samples: 0, silent: true },
						],
						sampleRate: 24_000,
					}),
					buildSpeechTimeline({
						sentences: sampleSentences,
						clips: [
							{ samples: 24_000 },
							{ samples: 24_000 },
							{ samples: 24_000 },
						],
						sampleRate: 0,
					}),
					buildSpeechTimeline({
						sentences: sampleSentences,
						clips: [
							{ samples: 24_000 },
							{ samples: 24_000 },
							{ samples: 24_000 },
						],
						sampleRate: 24_000,
						expectedTotalSamples: 70_000,
					}),
					buildSpeechTimeline({
						sentences: [
							{ key: "dup#ps-1", text: "One." },
							{ key: "dup#ps-1", text: "Two." },
						],
						clips: [{ samples: 12_000 }, { samples: 12_000 }],
						sampleRate: 24_000,
					}),
				];

				for (const attempt of invalidCases) {
					const error = yield* Effect.flip(attempt);

					assert.strictEqual(error._tag, "InvalidSpeechTimeline");
				}
			})
	);

	it.effect(
		"rejects overlapping, inverted, or malformed entries in validateTimelineEntries",
		() =>
			Effect.gen(function* () {
				const badEntries: ReadonlyArray<ReadonlyArray<Entry>> = [
					[],
					[{ sentence: "a#ps-1", state: "unaligned" }],
					[{ sentence: "a#ps-1", state: "unaligned", start: 0, end: 1 }],
					[{ sentence: "a#ps-1", state: "aligned", start: 1, end: 1 }],
					[{ sentence: "a#ps-1", state: "aligned", start: 2, end: 1 }],
					[
						{ sentence: "a#ps-1", state: "aligned", start: 0, end: 2 },
						{ sentence: "a#ps-2", state: "aligned", start: 1.5, end: 3 },
					],
				];

				for (const entries of badEntries) {
					const error = yield* Effect.flip(validateTimelineEntries(entries));

					assert.strictEqual(error._tag, "InvalidSpeechTimeline");
				}
			})
	);
});

const SAMPLE_RATE = 24_000;

describe("fake voice seeking on text-only EPUB and Markdown essay", () => {
	it.effect(
		"seeks to exact sample timestamps on a text-only EPUB copy at first, middle, last, and across chapters",
		() =>
			Effect.gen(function* () {
				const book = open(multiChapterEpubBytes);
				const marked = markSections(book);

				assert.strictEqual(marked.sentences.length, 7);

				const voice = fakeVoice(marked.sentences, {
					baseSamples: 24_000,
					stepSamples: 6000,
					gapSamples: 2400,
					sectionBreakSamples: 12_000,
				});

				const timeline = yield* buildSpeechTimeline({
					sentences: marked.sentences,
					clips: voice.clips,
					sampleRate: SAMPLE_RATE,
					expectedTotalSamples: voice.totalSamples,
				});

				for (const index of [0, 2, 3, 5, 6]) {
					const sentence = marked.sentences[index];
					const bounds = voice.sampleBounds[index];

					assert.isDefined(sentence);
					assert.isDefined(bounds);

					if (sentence === undefined || bounds === undefined) {
						continue;
					}

					const [startSample, endSample] = bounds;
					const expectedStart = startSample / SAMPLE_RATE;

					const expectedMid =
						Math.floor((startSample + endSample) / 2) / SAMPLE_RATE;

					assert.strictEqual(
						startOf(timeline.entries, sentence.key),
						expectedStart
					);
					assert.strictEqual(
						sentenceAt(timeline.entries, expectedStart),
						sentence.key
					);
					assert.strictEqual(
						sentenceAt(timeline.entries, expectedMid),
						sentence.key
					);
				}

				const ch2Start = voice.sampleBounds[2]?.[0] ?? 0;

				assert.strictEqual(
					sentenceAt(timeline.entries, (ch2Start - 1) / SAMPLE_RATE),
					"OEBPS/Text/ch1.xhtml#ps-2"
				);
				assert.strictEqual(
					sentenceAt(timeline.entries, ch2Start / SAMPLE_RATE),
					"OEBPS/Text/ch2.xhtml#ps-1"
				);

				const ch3Start = voice.sampleBounds[5]?.[0] ?? 0;

				assert.strictEqual(
					sentenceAt(timeline.entries, (ch3Start - 1) / SAMPLE_RATE),
					"OEBPS/Text/ch2.xhtml#ps-3"
				);
				assert.strictEqual(
					sentenceAt(timeline.entries, ch3Start / SAMPLE_RATE),
					"OEBPS/Text/ch3.xhtml#ps-1"
				);
			})
	);

	it.effect(
		"seeks accurately across sections and silent passages on an imported Markdown essay",
		() =>
			Effect.gen(function* () {
				const partOne = fromMarkdown(
					"# Notes\n\nFirst insight. Second insight.",
					{ path: "part-1.xhtml" }
				);

				const partTwo = fromMarkdown(
					"## References\n\nPrimary source. Closing thought.",
					{ path: "part-2.xhtml" }
				);

				const essay: Document = {
					title: "Notes",
					sections: [...partOne.sections, ...partTwo.sections],
					skipUnread: false,
				};

				const marked = markDocument(essay);

				assert.deepStrictEqual(marked.sections, [
					{ path: "part-1.xhtml", title: "Notes", sentences: 3 },
					{ path: "part-2.xhtml", title: "References", sentences: 3 },
				]);

				const silentKeys = new Set(["part-2.xhtml#ps-1"]);

				const voice = fakeVoice(marked.sentences, {
					baseSamples: 24_000,
					stepSamples: 4800,
					gapSamples: 2400,
					sectionBreakSamples: 12_000,
					silentKeys,
				});

				const timeline = yield* buildSpeechTimeline({
					sentences: marked.sentences,
					clips: voice.clips,
					sampleRate: SAMPLE_RATE,
					expectedTotalSamples: voice.totalSamples,
				});

				assert.strictEqual(timeline.spoken, 5);
				assert.strictEqual(timeline.silent, 1);
				assert.deepStrictEqual(timeline.entries[3], {
					sentence: "part-2.xhtml#ps-1",
					state: "unaligned",
				});

				const [firstBounds, , middleBounds, , afterSilentBounds, lastBounds] =
					voice.sampleBounds;

				assert.strictEqual(
					sentenceAt(timeline.entries, (firstBounds?.[0] ?? 0) / SAMPLE_RATE),
					"part-1.xhtml#ps-1"
				);
				assert.strictEqual(
					sentenceAt(timeline.entries, (middleBounds?.[0] ?? 0) / SAMPLE_RATE),
					"part-1.xhtml#ps-3"
				);
				assert.strictEqual(
					sentenceAt(
						timeline.entries,
						(afterSilentBounds?.[0] ?? 0) / SAMPLE_RATE
					),
					"part-2.xhtml#ps-2"
				);
				assert.strictEqual(
					sentenceAt(timeline.entries, (lastBounds?.[0] ?? 0) / SAMPLE_RATE),
					"part-2.xhtml#ps-3"
				);
				assert.strictEqual(
					startOf(timeline.entries, "part-2.xhtml#ps-1"),
					(afterSilentBounds?.[0] ?? 0) / SAMPLE_RATE
				);
			})
	);
});

const { tokenByWord: pairedTokens, emissions: pairedEmissions } =
	syntheticEmissions([
		["alpha", "one"],
		["beta", "two"],
		["gamma", "three"],
		["delta", "four"],
		["epsilon", "five"],
		["zeta", "six"],
		["eta", "seven"],
	]);

const PairedAlignLayer = Layer.effect(Aligner, Aligner.make).pipe(
	Layer.provide(
		Layer.mergeAll(
			PlatformLayer,
			Layer.succeed(Audio, {
				probe: () =>
					Effect.succeed({
						codec: "aac",
						profile: "LC",
						seconds: pairedEmissions.tracks[0] ?? 0,
					}),
				chapters: () => unused("Audio.chapters"),
				samples: () => Stream.die("Audio.samples is not stubbed"),
				clip: () => unused("Audio.clip"),
			}),
			Layer.succeed(Acoustic, {
				listen: () => Effect.succeed(pairedEmissions),
				tokensOf: (words) =>
					Effect.succeed(
						words.map((word) => {
							const token = pairedTokens.get(word);

							return token === undefined ? [] : [token];
						})
					),
			}),
			Layer.succeed(SpotCheck, {
				listen: (sightings) =>
					Effect.succeed({
						checked: sightings.length,
						heard: sightings.length,
					}),
			})
		)
	),
	Layer.provideMerge(PlatformLayer)
);

layer(PairedAlignLayer)("fake voice seeking on a paired copy", (t) => {
	t.effect(
		"reuses identical sentence IDs between a paired recording and a generated fake voice",
		() =>
			Effect.scoped(
				Effect.gen(function* () {
					const fs = yield* FileSystem.FileSystem;
					const path = yield* Path.Path;
					const aligner = yield* Aligner;

					const root = yield* fs.makeTempDirectoryScoped({
						prefix: "prosody-paired-voice-",
					});

					const epubPath = path.join(root, "book.epub");
					const audioPath = path.join(root, "book.m4b");

					yield* fs.writeFile(epubPath, multiChapterEpubBytes);
					yield* fs.writeFile(audioPath, new Uint8Array([1, 2, 3, 4]));

					const aligned = yield* aligner.align({
						audio: [audioPath],
						epub: epubPath,
						copy: path.join(root, "reading.epub"),
						timeline: path.join(root, "timeline.json"),
					});

					const marked = markSections(open(multiChapterEpubBytes));

					const voice = fakeVoice(marked.sentences, {
						baseSamples: 18_000,
						stepSamples: 3000,
						gapSamples: 2400,
						sectionBreakSamples: 9600,
					});

					const generated = yield* buildSpeechTimeline({
						sentences: marked.sentences,
						clips: voice.clips,
						sampleRate: SAMPLE_RATE,
						expectedTotalSamples: voice.totalSamples,
					});

					assert.deepStrictEqual(
						generated.entries.map((entry) => entry.sentence),
						aligned.entries.map((entry) => entry.sentence)
					);

					const firstKey = "OEBPS/Text/ch1.xhtml#ps-1";
					const middleKey = "OEBPS/Text/ch2.xhtml#ps-2";
					const lastKey = "OEBPS/Text/ch3.xhtml#ps-2";

					assert.strictEqual(
						startOf(generated.entries, firstKey),
						(voice.sampleBounds[0]?.[0] ?? 0) / SAMPLE_RATE
					);
					assert.strictEqual(
						startOf(generated.entries, middleKey),
						(voice.sampleBounds[3]?.[0] ?? 0) / SAMPLE_RATE
					);
					assert.strictEqual(
						startOf(generated.entries, lastKey),
						(voice.sampleBounds[6]?.[0] ?? 0) / SAMPLE_RATE
					);
					assert.strictEqual(
						sentenceAt(
							generated.entries,
							startOf(generated.entries, middleKey) ?? -1
						),
						middleKey
					);
				})
			)
	);
});
