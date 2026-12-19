import { Audio, SAMPLE_RATE } from "@prosody/aligner/Audio";
import { buildSpeechTimeline } from "@prosody/aligner/SpeechTimeline";
import type { SpeechClip } from "@prosody/aligner/SpeechTimeline";
import { SpeechVoice, VOICE_SAMPLE_RATE } from "@prosody/aligner/SpeechVoice";
import type { VoiceFailed } from "@prosody/aligner/SpeechVoice";
import { latinShare } from "@prosody/aligner/SpeechWords";
import { Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { SPEECH_AUDIO, SPEECH_TIMELINE } from "@prosody/domain/Reading/Speech";
import type { Cause } from "effect";
import {
	Context,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	Path,
	Queue,
	Schema,
	Semaphore,
	Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const TimelineJson = Schema.fromJsonString(Timeline);

const AUDIO_DRAFT = "voice.partial.m4a";

const TIMELINE_DRAFT = "timeline.partial.json";

const EVERY_FILE = [SPEECH_TIMELINE, SPEECH_AUDIO, TIMELINE_DRAFT, AUDIO_DRAFT];

const BITRATE = "64k";

const FEWEST_BYTES_PER_LETTER = 150;

const SENTENCE_PAUSE = 0.3 * VOICE_SAMPLE_RATE;

const SECTION_PAUSE = 0.9 * VOICE_SAMPLE_RATE;

const PIECE_PAUSE = 0.1 * VOICE_SAMPLE_RATE;

const MOST_DRIFT = 0.1;

export class SpeechFailed extends Schema.TaggedError<SpeechFailed>()(
	"SpeechFailed",
	{ reason: Schema.String }
) {}

export interface SpeechJob {
	readonly sentences: ReadonlyArray<{
		readonly key: string;
		readonly text: string;
	}>;
	readonly directory: string;
	readonly progress: (done: number) => Effect.Effect<void>;
	readonly maxBytes: number;
}

const failed = (reason: string) => new SpeechFailed({ reason });

const refuseIf = (refused: boolean, reason: string) =>
	refused ? Effect.fail(failed(reason)) : Effect.void;

const TOO_LARGE = "its audio would be too large to keep";

const UNWRITTEN = "its audio could not be written";

const heard = ({ reason }: VoiceFailed) => failed(reason);

const sectionOf = (key: string): string => key.split("#")[0] ?? "";

const bytesOf = (samples: Float32Array): Uint8Array =>
	new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);

const onDisk = <A, E, R>(work: Effect.Effect<A, E, R>) =>
	work.pipe(
		Effect.tapError((cause) => Effect.logWarning(UNWRITTEN, cause)),
		Effect.mapError(() => failed(UNWRITTEN))
	);

export class SpeechEngine extends Context.Service<
	SpeechEngine,
	{
		readonly render: (job: SpeechJob) => Effect.Effect<void, SpeechFailed>;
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
				(file) => fs.remove(path.join(directory, file), { force: true }),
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

		const encode = (pcm: Queue.Dequeue<Uint8Array, Cause.Done>, file: string) =>
			Effect.scoped(
				Effect.gen(function* () {
					const ffmpeg = yield* spawner.spawn(
						ChildProcess.make(
							"ffmpeg",
							[
								"-v",
								"error",
								"-y",
								"-f",
								"f32le",
								"-ar",
								String(VOICE_SAMPLE_RATE),
								"-ac",
								"1",
								"-i",
								"pipe:0",
								"-c:a",
								"aac",
								"-b:a",
								BITRATE,
								"-movflags",
								"+faststart",
								file,
							],
							{
								stdin: { stream: Stream.fromQueue(pcm) },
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

		const record = Effect.fnUntraced(function* (job: SpeechJob, file: string) {
			const { sentences, maxBytes, progress } = job;
			const pcm = yield* Queue.bounded<Uint8Array, Cause.Done>(2);
			const encoding = yield* Effect.forkScoped(encode(pcm, file));

			const voice = yield* voices.open.pipe(Effect.mapError(heard));
			const spoken = new Map<number, number>();
			const pauses = new Map<number, number>();
			let lastSpoken: number | undefined;
			let total = 0;

			const write = Effect.fnUntraced(function* (samples: Float32Array) {
				if (samples.length > 0) {
					yield* Queue.offer(pcm, bytesOf(samples));
					total += samples.length;
				}
			});

			const withinLimit = Effect.gen(function* () {
				const size = yield* fs.stat(file).pipe(
					Effect.map((info) => Number(info.size)),
					Effect.orElseSucceed(() => 0)
				);

				yield* refuseIf(size > maxBytes, TOO_LARGE);
			});

			const pauseBefore = (index: number): number => {
				const previous = lastSpoken;

				if (previous === undefined) {
					return 0;
				}

				const pause =
					sectionOf(sentences[previous]?.key ?? "") ===
					sectionOf(sentences[index]?.key ?? "")
						? SENTENCE_PAUSE
						: SECTION_PAUSE;

				pauses.set(previous, pause);

				return pause;
			};

			const keep = Effect.fnUntraced(function* (
				index: number,
				piece: Float32Array
			) {
				const before = spoken.get(index);
				const pause = before === undefined ? pauseBefore(index) : PIECE_PAUSE;

				yield* write(new Float32Array(pause));
				yield* write(piece);
				spoken.set(
					index,
					before === undefined ? piece.length : before + pause + piece.length
				);
				lastSpoken = index;
				yield* withinLimit;
			});

			const read = Effect.forEach(
				sentences,
				({ text }, index) =>
					voice.speak(text).pipe(
						Stream.mapError(heard),
						Stream.runForEach((piece) => keep(index, piece)),
						Effect.andThen(progress(index + 1))
					),
				{ concurrency: 1, discard: true }
			);

			yield* Effect.raceFirst(
				read,
				Effect.andThen(Fiber.join(encoding), Effect.fail(failed(UNWRITTEN)))
			);
			yield* Queue.end(pcm);
			yield* Fiber.join(encoding);

			const clips = sentences.map((_, index): SpeechClip => {
				const samples = spoken.get(index);

				return samples === undefined
					? { samples: 0, silent: true }
					: { samples, pauseAfter: pauses.get(index) ?? 0 };
			});

			return yield* buildSpeechTimeline({
				sentences,
				clips,
				sampleRate: VOICE_SAMPLE_RATE,
				expectedTotalSamples: total,
			}).pipe(
				Effect.mapError(() =>
					failed(
						spoken.size === 0
							? "it has no words to read aloud"
							: "its audio could not be matched to its text"
					)
				)
			);
		}, Effect.scoped);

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

		const render = Effect.fn("SpeechEngine.render")(
			function* (job: SpeechJob) {
				const { directory, maxBytes } = job;
				const at = (file: string) => path.join(directory, file);

				yield* check(job);
				yield* onDisk(clear(directory, EVERY_FILE));

				yield* Effect.gen(function* () {
					const spoken = yield* record(job, at(AUDIO_DRAFT));

					yield* verify(at(AUDIO_DRAFT), spoken.duration);

					const timeline = yield* onDisk(
						Schema.encodeEffect(TimelineJson)(
							spoken.entries.map((entry) => ({
								...entry,
								sentence: Sentence.make(entry.sentence),
							}))
						)
					);

					yield* onDisk(fs.writeFileString(at(TIMELINE_DRAFT), timeline));

					const { size } = yield* onDisk(fs.stat(at(AUDIO_DRAFT)));

					const written =
						Number(size) + new TextEncoder().encode(timeline).length;

					yield* refuseIf(written > maxBytes, TOO_LARGE);

					yield* onDisk(fs.rename(at(AUDIO_DRAFT), at(SPEECH_AUDIO)));
					yield* onDisk(fs.rename(at(TIMELINE_DRAFT), at(SPEECH_TIMELINE)));
					yield* Effect.annotateCurrentSpan({
						spoken: spoken.spoken,
						silent: spoken.silent,
						seconds: spoken.duration,
						bytes: written,
					});
				}).pipe(
					Effect.onError(() =>
						clear(directory, EVERY_FILE).pipe(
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
