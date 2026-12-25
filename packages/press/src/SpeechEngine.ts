import { Audio, SAMPLE_RATE } from "@prosody/aligner/Audio";
import type { MarkedSentence } from "@prosody/aligner/MarkedSections";
import type { Entry } from "@prosody/aligner/Overlay";
import { buildSpeechTimeline } from "@prosody/aligner/SpeechTimeline";
import type { SpeechClip } from "@prosody/aligner/SpeechTimeline";
import {
	SpeechVoice,
	VOICE,
	VOICE_SAMPLE_RATE,
} from "@prosody/aligner/SpeechVoice";
import type { Voice, VoiceFailed } from "@prosody/aligner/SpeechVoice";
import { latinShare } from "@prosody/aligner/SpeechWords";
import { Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import {
	passageAudio,
	passageTimeline,
	SPEECH_AUDIO,
	SPEECH_PLAN,
	SPEECH_TIMELINE,
	SpeechPassage,
	SpeechPlan,
} from "@prosody/domain/Reading/Speech";
import type { Cause } from "effect";
import {
	Context,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	Option,
	Path,
	Queue,
	Schema,
	Semaphore,
	Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
	madeOf,
	nextPassage,
	passagesOf,
	sectionOf,
} from "./SpeechPassages.ts";
import type { Passage } from "./SpeechPassages.ts";

const TimelineJson = Schema.fromJsonString(Timeline);

const PlanJson = Schema.fromJsonString(SpeechPlan);

const PassageJson = Schema.fromJsonString(SpeechPassage);

export const WHOLE = "whole";

const AUDIO_DRAFT = "passage.partial.m4a";

const TIMELINE_DRAFT = "passage.partial.json";

const PLAN_DRAFT = "plan.partial.json";

const DRAFTS = [AUDIO_DRAFT, TIMELINE_DRAFT, PLAN_DRAFT];

const BITRATE = "64k";

const MAKER = `${VOICE} ${BITRATE} 1`;

const FEWEST_BYTES_PER_LETTER = 150;

const SENTENCE_PAUSE = 0.3 * VOICE_SAMPLE_RATE;

const SECTION_PAUSE = 0.9 * VOICE_SAMPLE_RATE;

const PIECE_PAUSE = 0.1 * VOICE_SAMPLE_RATE;

const FRAME = 1024;

const PRIMING = 1024;

const MOST_DRIFT = 0.1;

export class SpeechFailed extends Schema.TaggedError<SpeechFailed>()(
	"SpeechFailed",
	{ reason: Schema.String }
) {}

export interface SpeechJob {
	readonly sentences: ReadonlyArray<MarkedSentence>;
	readonly directory: string;
	readonly maxBytes: number;
	readonly wanted: Effect.Effect<Option.Option<string>>;
	readonly progress: (done: number) => Effect.Effect<void>;
	readonly mayGoOn: Effect.Effect<boolean>;
}

const failed = (reason: string) => new SpeechFailed({ reason });

const refuseIf = (refused: boolean, reason: string) =>
	refused ? Effect.fail(failed(reason)) : Effect.void;

const TOO_LARGE = "its audio would be too large to keep";

const UNWRITTEN = "its audio could not be written";

const UNMATCHED = "its audio could not be matched to its text";

const heard = ({ reason }: VoiceFailed) => failed(reason);

const bytesOf = (samples: Float32Array): Uint8Array =>
	new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);

export const framesIn = (adts: Uint8Array): Option.Option<number> => {
	let at = 0;
	let frames = 0;

	while (at + 7 <= adts.length) {
		const [sync = 0, layout = 0, , high = 0, middle = 0, low = 0] =
			adts.subarray(at, at + 6);

		const length = (high % 4) * 2048 + middle * 8 + Math.floor(low / 32);

		if (sync !== 0xff || layout < 0xf0 || length < 7) {
			return Option.none();
		}

		at += length;
		frames += 1;
	}

	return at === adts.length && frames > 0 ? Option.some(frames) : Option.none();
};

const pauseAfter = (
	sentences: ReadonlyArray<MarkedSentence>,
	passages: ReadonlyArray<Passage>,
	index: number
) => {
	const following = passages.findIndex(
		({ spoken }, other) => spoken && other > index
	);

	const sectionAt = (passage: number) =>
		sectionOf(sentences[passages[passage]?.first ?? 0]?.key ?? "");

	if (following === -1) {
		return 0;
	}

	return sectionAt(following) === sectionAt(index)
		? SENTENCE_PAUSE
		: SECTION_PAUSE;
};

const onDisk = <A, E, R>(work: Effect.Effect<A, E, R>) =>
	work.pipe(
		Effect.tapError((cause) => Effect.logWarning(UNWRITTEN, cause)),
		Effect.mapError(() => failed(UNWRITTEN))
	);

export class SpeechEngine extends Context.Service<
	SpeechEngine,
	{
		readonly render: (job: SpeechJob) => Effect.Effect<boolean, SpeechFailed>;
	}
>()("@prosody/press/SpeechEngine", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
		const audio = yield* Audio;
		const voices = yield* SpeechVoice;
		const turn = yield* Semaphore.make(1);

		const clear = (directory: string, files: ReadonlyArray<string>) =>
			Effect.forEach(
				files,
				(file) =>
					fs.remove(path.join(directory, file), {
						recursive: true,
						force: true,
					}),
				{ concurrency: 1, discard: true }
			);

		const check = Effect.fnUntraced(function* (job: SpeechJob) {
			const { sentences, maxBytes } = job;
			const keys = new Set(sentences.map(({ key }) => key));

			yield* refuseIf(sentences.length === 0, "it has no text to read aloud");

			yield* refuseIf(
				keys.size !== sentences.length || keys.has(""),
				"its sentences could not be told apart"
			);

			yield* refuseIf(
				latinShare(sentences.map(({ text }) => text)) < 0.5,
				"this voice reads only English"
			);

			const letters = sentences.reduce(
				(total, { text }) => total + (text.match(/\p{L}/gu)?.length ?? 0),
				0
			);

			yield* refuseIf(letters * FEWEST_BYTES_PER_LETTER > maxBytes, TOO_LARGE);
		});

		const encode = (
			input: ReadonlyArray<string>,
			output: ReadonlyArray<string>,
			fed: Queue.Dequeue<Uint8Array, Cause.Done>,
			file: string
		) =>
			Effect.scoped(
				Effect.gen(function* () {
					const ffmpeg = yield* spawner.spawn(
						ChildProcess.make(
							"ffmpeg",
							[
								"-v",
								"error",
								"-y",
								...input,
								"-i",
								"pipe:0",
								...output,
								"-movflags",
								"+faststart",
								file,
							],
							{
								stdin: { stream: Stream.fromQueue(fed) },
								stdout: "ignore",
								stderr: "inherit",
								killSignal: "SIGKILL",
							}
						)
					);

					const exitCode = yield* ffmpeg.exitCode;

					if (exitCode !== 0) {
						yield* Effect.logWarning("ffmpeg stopped", { exitCode });
					}

					yield* refuseIf(exitCode !== 0, UNWRITTEN);
				})
			).pipe(
				Effect.catchTag("PlatformError", (cause) => onDisk(Effect.fail(cause)))
			);

		const feeding = <A>(
			input: ReadonlyArray<string>,
			output: ReadonlyArray<string>,
			file: string,
			feed: (
				write: (bytes: Uint8Array) => Effect.Effect<void>
			) => Effect.Effect<A, SpeechFailed>
		) =>
			Effect.scoped(
				Effect.gen(function* () {
					const queue = yield* Queue.bounded<Uint8Array, Cause.Done>(2);

					const encoding = yield* Effect.forkScoped(
						encode(input, output, queue, file)
					);

					const fed = yield* Effect.raceFirst(
						feed((bytes) => Effect.asVoid(Queue.offer(queue, bytes))),
						Effect.andThen(Fiber.join(encoding), Effect.fail(failed(UNWRITTEN)))
					);

					yield* Queue.end(queue);
					yield* Fiber.join(encoding);

					return fed;
				})
			);

		const speak = Effect.fnUntraced(function* (
			voice: Voice,
			sentences: ReadonlyArray<MarkedSentence>,
			endPause: number,
			progress: (done: number) => Effect.Effect<void>,
			write: (bytes: Uint8Array) => Effect.Effect<void>
		) {
			const spoken = new Map<number, number>();
			let lastSpoken: number | undefined;
			let total = 0;

			const writeSamples = Effect.fnUntraced(function* (samples: Float32Array) {
				if (samples.length > 0) {
					yield* write(bytesOf(samples));
					total += samples.length;
				}
			});

			const keep = Effect.fnUntraced(function* (
				index: number,
				piece: Float32Array
			) {
				const before = spoken.get(index);
				const isFirst = before === undefined;
				const between = isFirst ? SENTENCE_PAUSE : PIECE_PAUSE;
				const pause = lastSpoken === undefined ? 0 : between;

				yield* writeSamples(new Float32Array(pause));
				yield* writeSamples(piece);
				spoken.set(
					index,
					isFirst ? piece.length : before + pause + piece.length
				);
				lastSpoken = index;
			});

			yield* Effect.forEach(
				sentences,
				({ text }, index) =>
					voice.speak(text).pipe(
						Stream.mapError(heard),
						Stream.runForEach((piece) => keep(index, piece)),
						Effect.andThen(progress(index + 1))
					),
				{ concurrency: 1, discard: true }
			);

			yield* writeSamples(new Float32Array(endPause));

			const clips = sentences.map((_, index): SpeechClip => {
				const samples = spoken.get(index);

				return samples === undefined
					? { samples: 0, silent: true }
					: {
							samples,
							pauseAfter: index === lastSpoken ? endPause : SENTENCE_PAUSE,
						};
			});

			return yield* buildSpeechTimeline({
				sentences,
				clips,
				sampleRate: VOICE_SAMPLE_RATE,
				expectedTotalSamples: total,
			}).pipe(Effect.mapError(() => failed(UNMATCHED)));
		});

		const verify = Effect.fnUntraced(function* (file: string, seconds: number) {
			const probed = yield* onDisk(audio.probe(file));

			const bytes = yield* onDisk(
				audio.samples(file).pipe(
					Stream.runFold(
						() => 0,
						(count, chunk) => count + chunk.length
					)
				)
			);

			const decoded = bytes / Float32Array.BYTES_PER_ELEMENT / SAMPLE_RATE;

			const isWhole =
				probed.codec === "aac" &&
				Math.abs(probed.seconds - seconds) <= MOST_DRIFT &&
				Math.abs(decoded - seconds) <= MOST_DRIFT;

			if (!isWhole) {
				yield* Effect.logWarning("the voice's audio is the wrong length", {
					codec: probed.codec,
					expected: seconds,
					stated: probed.seconds,
					decoded,
				});
			}

			yield* refuseIf(!isWhole, "its finished audio did not match its text");
		});

		const sizeOf = (file: string) =>
			onDisk(Effect.map(fs.stat(file), ({ size }) => Number(size)));

		const plan = Effect.fnUntraced(function* (
			{ directory, sentences }: SpeechJob,
			passages: ReadonlyArray<Passage>
		) {
			const file = path.join(directory, SPEECH_PLAN);

			const next = yield* Schema.encodeEffect(PlanJson)({
				maker: MAKER,
				passages: passages.map(({ first, count, spoken }) => ({
					sentences: sentences
						.slice(first, first + count)
						.map(({ key }) => Sentence.make(key)),
					spoken,
				})),
			});

			const held = yield* fs
				.readFileString(file)
				.pipe(Effect.orElseSucceed(() => ""));

			const names = yield* fs.readDirectory(directory);

			if (held === next) {
				yield* clear(directory, [...DRAFTS, WHOLE]);

				return new Set(madeOf(names));
			}

			const draft = path.join(directory, PLAN_DRAFT);

			yield* clear(directory, names);
			yield* fs.writeFileString(draft, next);
			yield* fs.rename(draft, file);

			return new Set<number>();
		}, onDisk);

		const record = Effect.fnUntraced(function* (
			voice: Voice,
			job: SpeechJob,
			index: number,
			passage: Passage,
			pause: number,
			before: number
		) {
			const at = (file: string) => path.join(job.directory, file);
			const { first, count } = passage;

			const spoken = yield* feeding(
				["-f", "f32le", "-ar", String(VOICE_SAMPLE_RATE), "-ac", "1"],
				["-c:a", "aac", "-b:a", BITRATE],
				at(AUDIO_DRAFT),
				(write) =>
					speak(
						voice,
						job.sentences.slice(first, first + count),
						pause,
						(done) => job.progress(before + done),
						write
					)
			);

			yield* verify(at(AUDIO_DRAFT), spoken.duration);

			const written = yield* onDisk(
				Schema.encodeEffect(PassageJson)({
					seconds: spoken.duration,
					timeline: spoken.entries.map((entry) => ({
						...entry,
						sentence: Sentence.make(entry.sentence),
					})),
				})
			);

			yield* onDisk(fs.writeFileString(at(TIMELINE_DRAFT), written));
			yield* onDisk(fs.rename(at(AUDIO_DRAFT), at(passageAudio(index))));
			yield* onDisk(fs.rename(at(TIMELINE_DRAFT), at(passageTimeline(index))));
		});

		const adtsOf = Effect.fnUntraced(function* (file: string) {
			const handle = yield* spawner.spawn(
				ChildProcess.make(
					"ffmpeg",
					[
						"-v",
						"error",
						"-ignore_editlist",
						"1",
						"-i",
						file,
						"-c",
						"copy",
						"-f",
						"adts",
						"pipe:1",
					],
					{ stderr: "inherit" }
				)
			);

			const chunks = yield* Stream.runCollect(handle.stdout);

			yield* refuseIf((yield* handle.exitCode) !== 0, UNWRITTEN);

			return new Uint8Array(Buffer.concat(chunks));
		}, Effect.scoped);

		const join = Effect.fnUntraced(function* (
			{ directory, sentences, progress, maxBytes }: SpeechJob,
			passages: ReadonlyArray<Passage>
		) {
			const at = (file: string) => path.join(directory, file);
			const audioFile = path.join(directory, WHOLE, SPEECH_AUDIO);
			const timelineFile = path.join(directory, WHOLE, SPEECH_TIMELINE);
			const entries: Array<Entry> = [];
			let frames = 0;

			const append = Effect.fnUntraced(function* (
				{ first, count, spoken }: Passage,
				index: number,
				write: (bytes: Uint8Array) => Effect.Effect<void>
			) {
				if (!spoken) {
					entries.push(
						...sentences
							.slice(first, first + count)
							.map(
								({ key }) => ({ sentence: key, state: "unaligned" }) as const
							)
					);

					return yield* Effect.void;
				}

				const { timeline } = yield* onDisk(
					Effect.flatMap(
						fs.readFileString(at(passageTimeline(index))),
						Schema.decodeEffect(PassageJson)
					)
				);

				const adts = yield* onDisk(adtsOf(at(passageAudio(index))));
				const counted = framesIn(adts);

				if (Option.isNone(counted)) {
					return yield* failed(UNWRITTEN);
				}

				const offset = (frames * FRAME + PRIMING) / VOICE_SAMPLE_RATE;

				entries.push(
					...timeline.map(({ sentence, state, start, end }) =>
						start === undefined || end === undefined
							? { sentence, state }
							: { sentence, state, start: offset + start, end: offset + end }
					)
				);
				frames += counted.value;
				yield* write(adts);

				return yield* progress(sentences.length);
			});

			yield* onDisk(fs.makeDirectory(at(WHOLE), { recursive: true }));

			yield* feeding(["-f", "aac"], ["-c", "copy"], audioFile, (write) =>
				Effect.forEach(
					passages,
					(passage, index) => append(passage, index, write),
					{ concurrency: 1, discard: true }
				)
			);

			yield* verify(audioFile, (frames * FRAME) / VOICE_SAMPLE_RATE);

			const timeline = yield* onDisk(
				Schema.encodeEffect(TimelineJson)(
					entries.map((entry) => ({
						...entry,
						sentence: Sentence.make(entry.sentence),
					}))
				)
			);

			yield* onDisk(fs.writeFileString(timelineFile, timeline));

			const bytes = (yield* sizeOf(audioFile)) + (yield* sizeOf(timelineFile));

			yield* refuseIf(bytes > maxBytes, TOO_LARGE);
			yield* Effect.annotateCurrentSpan({ passages: passages.length, bytes });
		});

		const readAloud = Effect.fnUntraced(function* (
			job: SpeechJob,
			passages: ReadonlyArray<Passage>
		) {
			const at = (file: string) => path.join(job.directory, file);
			const made = yield* plan(job, passages);

			const indexes = new Map(
				job.sentences.map(({ key }, index) => [key, index] as const)
			);

			const opened = yield* Effect.cached(
				voices.open.pipe(Effect.mapError(heard))
			);

			let bytes = 0;

			for (const index of made) {
				bytes += yield* sizeOf(at(passageAudio(index)));
			}

			const next = Effect.map(job.wanted, (sentence) =>
				nextPassage(
					passages,
					made,
					Option.match(sentence, {
						onNone: () => 0,
						onSome: (key) => indexes.get(key) ?? 0,
					})
				)
			);

			let index = yield* next;

			while (index !== -1) {
				const passage = passages[index];

				if (passage === undefined) {
					return yield* failed(UNMATCHED);
				}

				const before = passages
					.filter(({ spoken }, other) => made.has(other) || !spoken)
					.reduce((total, { count }) => total + count, 0);

				yield* record(
					yield* opened,
					job,
					index,
					passage,
					pauseAfter(job.sentences, passages, index),
					before
				);

				made.add(index);
				bytes += yield* sizeOf(at(passageAudio(index)));
				yield* refuseIf(bytes > job.maxBytes, TOO_LARGE);

				const isWelcome = yield* job.mayGoOn;

				index = yield* next;

				if (index !== -1 && !isWelcome) {
					return false;
				}
			}

			yield* join(job, passages);

			return true;
		}, Effect.scoped);

		const render = Effect.fn("SpeechEngine.render")(
			function* (job: SpeechJob) {
				yield* check(job);

				const passages = passagesOf(job.sentences);

				yield* refuseIf(
					!passages.some(({ spoken }) => spoken),
					"it has no words to read aloud"
				);

				return yield* readAloud(job, passages).pipe(
					Effect.onError(() =>
						clear(job.directory, [...DRAFTS, WHOLE]).pipe(
							Effect.tapError((cause) =>
								Effect.logWarning("unfinished speech was left", cause)
							),
							Effect.ignore
						)
					)
				);
			},
			(work) => turn.withPermit(work)
		);

		return { render };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide([Audio.layer, SpeechVoice.layer])
	);
}
