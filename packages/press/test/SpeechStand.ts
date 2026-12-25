import { Audio, SAMPLE_RATE } from "@prosody/aligner/Audio";
import { markDocument } from "@prosody/aligner/MarkedSections";
import { fromPlainText } from "@prosody/aligner/PlainText";
import { Contents } from "@prosody/domain/Reading/Copy";
import { SpeechWorkId } from "@prosody/domain/Reading/Speech";
import {
	Context,
	Effect,
	FileSystem,
	Layer,
	Path,
	Queue,
	Ref,
	Schema,
} from "effect";
import type { Option } from "effect";

import { CopiesFolder } from "../src/ReadingCopies.ts";
import { SpeechEngine, SpeechFailed, WHOLE } from "../src/SpeechEngine.ts";

export type Verdict =
	| "finish"
	| "fail"
	| "skip-one"
	| "too-long"
	| "die"
	| "rest";

export interface Rendering {
	readonly directory: string;
	readonly keys: ReadonlyArray<string>;
	readonly maxBytes: number;
	readonly wanted: Effect.Effect<Option.Option<string>>;
	readonly mayGoOn: Effect.Effect<boolean>;
}

export class Voice extends Context.Service<
	Voice,
	{
		readonly started: Queue.Queue<Rendering>;
		readonly verdicts: Queue.Queue<Verdict>;
		readonly steps: Queue.Queue<number>;
		readonly stepped: Queue.Queue<number>;
		readonly interrupted: Ref.Ref<number>;
		readonly seconds: Ref.Ref<number>;
	}
>()("@prosody/press/test/Voice", {
	make: Effect.gen(function* () {
		return {
			started: yield* Queue.unbounded<Rendering>(),
			verdicts: yield* Queue.unbounded<Verdict>(),
			steps: yield* Queue.unbounded<number>(),
			stepped: yield* Queue.unbounded<number>(),
			interrupted: yield* Ref.make(0),
			seconds: yield* Ref.make(0),
		};
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

const encodeTimeline = Schema.encodeEffect(
	Schema.fromJsonString(
		Schema.Array(
			Schema.Struct({
				sentence: Schema.String,
				state: Schema.String,
				start: Schema.Finite,
				end: Schema.Finite,
			})
		)
	)
);

export const StubEngine = Layer.unwrap(
	Effect.gen(function* () {
		const voice = yield* Voice;
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;

		const engine = SpeechEngine.of({
			render: ({ sentences, directory, progress, maxBytes, wanted, mayGoOn }) =>
				Effect.gen(function* () {
					yield* Queue.offer(voice.started, {
						directory,
						keys: sentences.map(({ key }) => key),
						maxBytes,
						wanted,
						mayGoOn,
					});

					const steps = Effect.forever(
						Effect.flatMap(Queue.take(voice.steps), (done) =>
							Effect.andThen(progress(done), Queue.offer(voice.stepped, done))
						)
					);

					const verdict = yield* Effect.raceFirst(
						Queue.take(voice.verdicts),
						steps
					);

					if (verdict === "fail") {
						return yield* new SpeechFailed({ reason: "the voice went hoarse" });
					}

					if (verdict === "rest") {
						return false;
					}

					if (verdict === "die") {
						return yield* Effect.die("engine defect");
					}

					const spoken =
						verdict === "skip-one" ? sentences.slice(1) : sentences;

					yield* Ref.set(
						voice.seconds,
						verdict === "too-long" ? spoken.length + 60 : spoken.length
					);

					const whole = path.join(directory, WHOLE);

					yield* fs.makeDirectory(whole, { recursive: true });
					yield* fs.writeFileString(path.join(whole, "voice.m4a"), "voice");
					yield* fs.writeFileString(path.join(whole, "scratch.wav"), "raw");
					yield* fs.writeFileString(
						path.join(whole, "timeline.json"),
						yield* encodeTimeline(
							spoken.map(({ key }, index) => ({
								sentence: key,
								state: "aligned",
								start: index,
								end: index + 1,
							}))
						)
					);

					return true;
				}).pipe(
					Effect.onInterrupt(() =>
						Ref.update(voice.interrupted, (count) => count + 1)
					),
					Effect.catchTags({
						PlatformError: ({ message }) =>
							Effect.fail(new SpeechFailed({ reason: message })),
						SchemaError: ({ message }) =>
							Effect.fail(new SpeechFailed({ reason: message })),
					})
				),
		});

		return Layer.succeed(SpeechEngine, engine);
	})
);

export const StubAudio = Layer.unwrap(
	Effect.gen(function* () {
		const { seconds } = yield* Voice;
		const fs = yield* FileSystem.FileSystem;

		const audio = Audio.of({
			probe: () =>
				Effect.map(Ref.get(seconds), (found) => ({
					codec: "aac",
					profile: "LC",
					seconds: found,
				})),
			chapters: () => Effect.die("unexpected chapters"),
			samples: () => {
				throw new Error("unexpected samples");
			},
			clip: (file, from, to) =>
				Effect.map(
					fs.readFileString(file),
					(data) =>
						new Float32Array(
							data === "voice" ? Math.round((to - from) * SAMPLE_RATE) : 0
						)
				),
		});

		return Layer.succeed(Audio, audio);
	})
);

export const sharedSection = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;
	const folder = path.join(yield* CopiesFolder, shared, "text");

	const names = yield* fs.readDirectory(folder, { recursive: true });

	return path.join(folder, names.find((name) => name.endsWith("html")) ?? "");
});

const encodeContents = Schema.encodeEffect(Schema.fromJsonString(Contents));

export const shared = SpeechWorkId.make("w-0123456789ab");

export const writeSharedCopy = Effect.fn("writeSharedCopy")(function* (
	text: string,
	options: { readonly audio: string | null; readonly touched: number }
) {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;
	const folder = path.join(yield* CopiesFolder, shared);
	const marked = markDocument(fromPlainText(text, {}));

	for (const [section, markup] of marked.markups) {
		const target = path.join(folder, "text", section);

		yield* fs.makeDirectory(path.dirname(target), { recursive: true });
		yield* fs.writeFileString(target, markup);
	}

	const contents = path.join(folder, "contents.json");

	yield* fs.writeFileString(
		contents,
		yield* encodeContents({
			audio: options.audio,
			sections: [...marked.sections],
			chapters: [],
			cover: null,
			pictures: [],
			headings: [],
			assets: [],
			synced: true,
		})
	);
	yield* fs.utimes(contents, options.touched, options.touched);

	return marked.sentences;
});
