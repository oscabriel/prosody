import { BunServices } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { Audio } from "@prosody/aligner/Audio";
import {
	SpeechVoice,
	VOICE_SAMPLE_RATE,
	VoiceFailed,
} from "@prosody/aligner/SpeechVoice";
import { Timeline } from "@prosody/domain/Reading/Copy";
import { SpeechPassage } from "@prosody/domain/Reading/Speech";
import {
	Deferred,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	Ref,
	Schema,
	Stream,
} from "effect";

import { SpeechEngine } from "../src/SpeechEngine.ts";

const TimelineJson = Schema.fromJsonString(Timeline);

const PassageJson = Schema.fromJsonString(SpeechPassage);

const PLENTY = 10 * 1024 * 1024;

const tone = (seconds: number) =>
	Float32Array.from(
		{ length: Math.round(seconds * VOICE_SAMPLE_RATE) },
		(_, index) =>
			0.4 * Math.sin((2 * Math.PI * 220 * index) / VOICE_SAMPLE_RATE)
	);

const voiceThat = (
	speak: (text: string) => Stream.Stream<Float32Array, VoiceFailed>
) =>
	Layer.succeed(
		SpeechVoice,
		SpeechVoice.of({ open: Effect.succeed({ speak }) })
	);

const engineWith = (
	speak: (text: string) => Stream.Stream<Float32Array, VoiceFailed>
) => SpeechEngine.make.pipe(Effect.provide([voiceThat(speak), Audio.layer]));

const reading = (text: string) => {
	if (text === "***") {
		return Stream.empty;
	}

	return text === "long"
		? Stream.make(tone(1), tone(0.5))
		: Stream.make(tone(0.75));
};

const loudest = (samples: Float32Array) => {
	let peak = 0;

	for (const sample of samples) {
		peak = Math.max(peak, Math.abs(sample));
	}

	return peak;
};

const freshFolder = Effect.flatMap(FileSystem.FileSystem, (fs) =>
	fs.makeTempDirectoryScoped({ prefix: "prosody-speech-" })
);

const alone = {
	wanted: Effect.succeedNone,
	progress: () => Effect.void,
	mayGoOn: Effect.succeed(true),
	maxBytes: PLENTY,
};

layer(BunServices.layer)("SpeechEngine", (test) => {
	test.effect(
		"writes audio and a timeline counted from the samples it spoke",
		() =>
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem;
				const audio = yield* Audio.make;
				const engine = yield* engineWith(reading);
				const directory = yield* freshFolder;
				const done = yield* Ref.make<ReadonlyArray<number>>([]);

				yield* fs.writeFileString(`${directory}/7.m4a`, "stale");
				yield* fs.writeFileString(`${directory}/7.json`, "stale");

				const isDone = yield* engine.render({
					...alone,
					sentences: [
						{ key: "one.xhtml#ps-1", text: "short" },
						{ key: "one.xhtml#ps-2", text: "***" },
						{ key: "one.xhtml#ps-3", text: "long" },
						{ key: "two.xhtml#ps-1", text: "short" },
						{ key: "two.xhtml#ps-2", text: "***" },
					],
					directory,
					progress: (count) => Ref.update(done, (all) => [...all, count]),
				});

				assert.isTrue(isDone);
				assert.deepStrictEqual(yield* Ref.get(done), [1, 2, 3, 4, 5, 5, 5]);
				assert.sameMembers(yield* fs.readDirectory(directory), [
					"plan.json",
					"0.m4a",
					"0.json",
					"1.m4a",
					"1.json",
					"whole",
				]);

				const first = yield* Schema.decodeEffect(PassageJson)(
					yield* fs.readFileString(`${directory}/0.json`)
				);

				assert.closeTo(first.seconds, 3.55, 0.001);
				assert.deepStrictEqual(
					first.timeline.map(({ sentence, state, start, end }) => [
						String(sentence),
						state,
						start,
						end,
					]),
					[
						["one.xhtml#ps-1", "aligned", 0, 0.75],
						["one.xhtml#ps-2", "unaligned", undefined, undefined],
						["one.xhtml#ps-3", "aligned", 1.05, 2.65],
					]
				);

				const timeline = yield* Schema.decodeEffect(TimelineJson)(
					yield* fs.readFileString(`${directory}/whole/timeline.json`)
				);

				assert.deepStrictEqual(
					timeline.map(({ state }) => state),
					["aligned", "unaligned", "aligned", "aligned", "unaligned"]
				);

				const whole = `${directory}/whole/voice.m4a`;
				const probed = yield* audio.probe(whole);

				assert.strictEqual(probed.codec, "aac");
				assert.strictEqual(probed.profile, "LC");

				for (const { start, end } of timeline) {
					if (start === undefined || end === undefined) {
						continue;
					}

					assert.isAbove(
						loudest(yield* audio.clip(whole, start + 0.01, start + 0.05)),
						0.3
					);
					assert.isAbove(
						loudest(yield* audio.clip(whole, end - 0.05, end - 0.01)),
						0.3
					);
					assert.isBelow(
						loudest(yield* audio.clip(whole, end + 0.05, end + 0.09)),
						0.02
					);
				}
			})
	);

	test.effect("starts where it is wanted and never makes a passage twice", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const directory = yield* freshFolder;
			const spoken = yield* Ref.make<ReadonlyArray<string>>([]);
			const wanted = yield* Ref.make("c#ps-1");

			const engine = yield* engineWith((text) =>
				Stream.unwrap(
					Effect.as(
						Ref.update(spoken, (all) => [...all, text]),
						Stream.make(tone(0.75))
					)
				)
			);

			const job = {
				...alone,
				directory,
				sentences: ["a", "b", "c", "d"].map((name) => ({
					key: `${name}#ps-1`,
					text: `Section ${name}`,
				})),
				wanted: Effect.asSome(Ref.get(wanted)),
			};

			assert.isFalse(
				yield* engine.render({ ...job, mayGoOn: Effect.succeed(false) })
			);
			assert.deepStrictEqual(yield* Ref.get(spoken), ["Section c"]);
			assert.sameMembers(yield* fs.readDirectory(directory), [
				"plan.json",
				"2.m4a",
				"2.json",
			]);

			yield* Ref.set(wanted, "b#ps-1");

			assert.isTrue(yield* engine.render(job));
			assert.deepStrictEqual(yield* Ref.get(spoken), [
				"Section c",
				"Section b",
				"Section d",
				"Section a",
			]);
		})
	);

	test.effect("keeps only whole passages when it is interrupted", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const directory = yield* freshFolder;
			const reached = yield* Deferred.make<boolean>();

			const engine = yield* engineWith((text) =>
				text === "stuck"
					? Stream.fromEffect(
							Effect.andThen(Deferred.succeed(reached, true), Effect.never)
						)
					: reading(text)
			);

			const running = yield* Effect.forkChild(
				engine.render({
					...alone,
					sentences: [
						{ key: "a#ps-1", text: "short" },
						{ key: "b#ps-1", text: "stuck" },
					],
					directory,
				})
			);

			yield* Deferred.await(reached);
			yield* Fiber.interrupt(running);

			assert.sameMembers(yield* fs.readDirectory(directory), [
				"plan.json",
				"0.m4a",
				"0.json",
			]);

			yield* engine.render({
				...alone,
				sentences: [{ key: "a#ps-1", text: "short" }],
				directory,
			});

			assert.isTrue(yield* fs.exists(`${directory}/whole/voice.m4a`));
		})
	);

	const refusals: ReadonlyArray<{
		readonly name: string;
		readonly texts: ReadonlyArray<string>;
		readonly reason: RegExp;
		readonly maxBytes?: number;
		readonly sameKey?: boolean;
	}> = [
		{ name: "no sentences", texts: [], reason: /no text/u },
		{ name: "only marks", texts: ["***"], reason: /no words/u },
		{ name: "another alphabet", texts: ["привет"], reason: /only English/u },
		{
			name: "repeated sentence keys",
			texts: ["short", "short"],
			reason: /told apart/u,
			sameKey: true,
		},
		{ name: "a voice that fails", texts: ["broken"], reason: /^voice broke$/u },
		{
			name: "text far over the limit",
			texts: ["word ".repeat(1000)],
			reason: /too large/u,
			maxBytes: 1000,
		},
		{
			name: "audio over the limit",
			texts: Array.from({ length: 30 }, () => "long"),
			reason: /too large/u,
			maxBytes: 40_000,
		},
	];

	for (const { name, texts, reason, maxBytes, sameKey } of refusals) {
		test.effect(`refuses ${name} and finishes nothing`, () =>
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem;
				const directory = yield* freshFolder;

				const engine = yield* engineWith((text) =>
					text === "broken"
						? Stream.fail(new VoiceFailed({ reason: "voice broke" }))
						: reading(text)
				);

				const refused = yield* Effect.flip(
					engine.render({
						...alone,
						sentences: texts.map((text, index) => ({
							key: `a#ps-${sameKey === true ? 1 : index + 1}`,
							text,
						})),
						directory,
						maxBytes: maxBytes ?? PLENTY,
					})
				);

				assert.match(refused.reason, reason);
				assert.isFalse(yield* fs.exists(`${directory}/whole`));
			})
		);
	}
});
