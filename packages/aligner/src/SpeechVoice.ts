import { availableParallelism } from "node:os";

import {
	Config,
	Context,
	Effect,
	FileSystem,
	Layer,
	Path,
	Queue,
	Schema,
	Semaphore,
	Stream,
} from "effect";
import type { Scope } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { phonemesOf, speechParts, splitPhonemes } from "./SpeechPhonemes.ts";
import { isSpeakable, sayable } from "./SpeechWords.ts";

export const VOICE = "af_heart";

export const VOICE_SAMPLE_RATE = 24_000;

const MOST_TOKENS = 250;

const MOST_SAMPLES = 60 * VOICE_SAMPLE_RATE;

const MOST_THREADS = 4;

const PATIENCE = "3 minutes";

const QUIET = 0.01;

const AUDIBLE = 0.02;

const LEAD = 0.05 * VOICE_SAMPLE_RATE;

const TRAIL = 0.1 * VOICE_SAMPLE_RATE;

const FEWEST_PER_TOKEN = 0.02 * VOICE_SAMPLE_RATE;

const MOST_PER_TOKEN = 0.25 * VOICE_SAMPLE_RATE;

const ALLOWANCE = 2 * VOICE_SAMPLE_RATE;

const TokenizerJson = Schema.fromJsonString(
	Schema.Struct({
		model: Schema.Struct({
			vocab: Schema.Record(Schema.String, Schema.Int),
		}),
	})
);

export class VoiceFailed extends Schema.TaggedError<VoiceFailed>()(
	"VoiceFailed",
	{ reason: Schema.String }
) {}

export interface Voice {
	readonly speak: (text: string) => Stream.Stream<Float32Array, VoiceFailed>;
}

const failed = (reason: string) => new VoiceFailed({ reason });

const MISSING = "the voice is not installed";

const STOPPED = "the voice stopped before it finished";

export const clipOf = Effect.fnUntraced(function* (
	samples: Float32Array,
	tokens: number
): Effect.fn.Return<Float32Array, VoiceFailed> {
	let peak = 0;
	let first = -1;
	let last = -1;

	for (const [index, sample] of samples.entries()) {
		if (!Number.isFinite(sample)) {
			return yield* failed("the voice produced broken audio");
		}

		const loudness = Math.abs(sample);
		peak = Math.max(peak, loudness);

		if (loudness > QUIET) {
			first = first === -1 ? index : first;
			last = index;
		}
	}

	if (peak < AUDIBLE) {
		return yield* failed("the voice left a sentence silent");
	}

	const voiced = last - first + 1;

	if (
		voiced < tokens * FEWEST_PER_TOKEN ||
		voiced > tokens * MOST_PER_TOKEN + ALLOWANCE
	) {
		return yield* failed("the voice did not read a whole sentence");
	}

	return samples.slice(
		Math.max(0, first - LEAD),
		Math.min(samples.length, last + 1 + TRAIL)
	);
});

export class SpeechVoice extends Context.Service<
	SpeechVoice,
	{
		readonly open: Effect.Effect<Voice, VoiceFailed, Scope.Scope>;
	}
>()("@prosody/aligner/SpeechVoice", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

		const settings = Effect.gen(function* () {
			const model = yield* Config.String("PROSODY_SPEECH_MODEL");

			const tokenizer = yield* Schema.decodeEffect(TokenizerJson)(
				yield* fs.readFileString(path.join(model, "tokenizer.json"))
			);

			return {
				model,
				program: yield* Config.String("PROSODY_SPEECH_VOICE"),
				threads: yield* Config.Int("PROSODY_SPEECH_THREADS").pipe(
					Config.withDefault(Math.min(MOST_THREADS, availableParallelism()))
				),
				vocabulary: new Map(Object.entries(tokenizer.model.vocab)),
			};
		}).pipe(
			Effect.tapError((cause) => Effect.logWarning(MISSING, cause)),
			Effect.mapError(() => failed(MISSING))
		);

		const phonemize = Effect.fnUntraced(function* (words: string) {
			const ipa = yield* spawner
				.string(
					ChildProcess.make(
						"espeak-ng",
						["-q", "--ipa", "--tie=^", "-v", "en-us", "--stdin"],
						{
							stdin: {
								stream: Stream.make(new TextEncoder().encode(words.trim())),
							},
							stderr: "ignore",
							killSignal: "SIGKILL",
						}
					)
				)
				.pipe(
					Effect.tapError((error) =>
						Effect.logWarning("espeak-ng did not answer", error)
					),
					Effect.mapError(() => failed(MISSING))
				);

			const sounds = phonemesOf(ipa);

			return sounds === ""
				? yield* failed("the voice could not pronounce a sentence")
				: sounds;
		});

		const phonemesIn = Effect.fnUntraced(function* (text: string) {
			const said = sayable(text);

			if (!isSpeakable(said)) {
				return "";
			}

			const sounds = yield* Effect.forEach(
				speechParts(said),
				(part) => {
					if (part.kind === "marks") {
						return Effect.succeed(part.text);
					}

					if (!isSpeakable(part.text)) {
						return Effect.succeed(" ");
					}

					return Effect.map(
						phonemize(part.text),
						(spoken) =>
							`${/^\s/u.test(part.text) ? " " : ""}${spoken}${/\s$/u.test(part.text) ? " " : ""}`
					);
				},
				{ concurrency: 4 }
			);

			return sounds.join("").replaceAll(/\s+/gu, " ").trim();
		});

		const open = Effect.gen(function* () {
			const { model, program, threads, vocabulary } = yield* settings;
			const requests = yield* Queue.bounded<Uint8Array>(1);
			const turn = yield* Semaphore.make(1);

			const child = yield* spawner
				.spawn(
					ChildProcess.make("bun", [program, model, VOICE, String(threads)], {
						stdin: { stream: Stream.fromQueue(requests) },
						stderr: "inherit",
						killSignal: "SIGKILL",
					})
				)
				.pipe(
					Effect.tapError((cause) => Effect.logWarning(MISSING, cause)),
					Effect.mapError(() => failed(MISSING))
				);

			const pull = yield* Stream.toPull(child.stdout);
			let held: Uint8Array = new Uint8Array(0);

			const take = Effect.fnUntraced(function* (wanted: number) {
				const parts = [held];
				let { length } = held;

				while (length < wanted) {
					const chunks = yield* pull.pipe(
						Effect.tapError((cause) => Effect.logWarning(STOPPED, cause)),
						Effect.mapError(() => failed(STOPPED))
					);

					for (const chunk of chunks) {
						parts.push(chunk);
						length += chunk.length;
					}
				}

				const joined = new Uint8Array(length);
				let at = 0;

				for (const part of parts) {
					joined.set(part, at);
					at += part.length;
				}

				held = joined.slice(wanted);

				return joined.slice(0, wanted);
			});

			const synthesize = Effect.fnUntraced(
				function* (phonemes: string) {
					const tokens = Array.from(phonemes, (sound) =>
						vocabulary.get(sound)
					).filter((token) => token !== undefined);

					if (tokens.length === 0) {
						return yield* failed("the voice could not pronounce a sentence");
					}

					yield* Queue.offer(
						requests,
						new TextEncoder().encode(`${tokens.join(" ")}\n`)
					);

					const header = yield* take(Uint32Array.BYTES_PER_ELEMENT);
					const [samples = 0] = new Uint32Array(header.buffer);

					if (samples === 0 || samples > MOST_SAMPLES) {
						return yield* failed("the voice did not read a whole sentence");
					}

					const body = yield* take(samples * Float32Array.BYTES_PER_ELEMENT);

					return yield* clipOf(new Float32Array(body.buffer), tokens.length);
				},
				Effect.timeoutOrElse({
					duration: PATIENCE,
					orElse: () => Effect.fail(failed("the voice stopped answering")),
				}),
				(work) => turn.withPermit(work)
			);

			const speak = (text: string) =>
				Stream.unwrap(
					Effect.map(phonemesIn(text), (phonemes) =>
						Stream.mapEffect(
							Stream.fromIterable(
								phonemes === "" ? [] : splitPhonemes(phonemes, MOST_TOKENS)
							),
							synthesize
						)
					)
				);

			return { speak };
		}).pipe(Effect.withSpan("SpeechVoice.open"));

		return { open };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
