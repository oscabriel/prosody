import { BunServices } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { Audio } from "@prosody/aligner/Audio";
import {
	SpeechVoice,
	VOICE_SAMPLE_RATE,
	VoiceFailed,
} from "@prosody/aligner/SpeechVoice";
import { Timeline } from "@prosody/domain/Reading/Copy";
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

const freshFolder = Effect.flatMap(FileSystem.FileSystem, (fs) =>
	fs.makeTempDirectoryScoped({ prefix: "prosody-speech-" })
);

const quietly = () => Effect.void;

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

				yield* fs.writeFileString(`${directory}/voice.m4a`, "stale");
				yield* fs.writeFileString(`${directory}/voice.partial.m4a`, "stale");

				yield* engine.render({
					sentences: [
						{ key: "one.xhtml#ps-1", text: "short" },
						{ key: "one.xhtml#ps-2", text: "***" },
						{ key: "one.xhtml#ps-3", text: "long" },
						{ key: "two.xhtml#ps-1", text: "short" },
						{ key: "two.xhtml#ps-2", text: "***" },
					],
					directory,
					progress: (count) => Ref.update(done, (all) => [...all, count]),
					maxBytes: PLENTY,
				});

				assert.deepStrictEqual(yield* Ref.get(done), [1, 2, 3, 4, 5]);
				assert.sameMembers(yield* fs.readDirectory(directory), [
					"voice.m4a",
					"timeline.json",
				]);

				const timeline = yield* Schema.decodeEffect(TimelineJson)(
					yield* fs.readFileString(`${directory}/timeline.json`)
				);

				assert.deepStrictEqual(
					timeline.map(({ sentence, state, start, end }) => [
						String(sentence),
						state,
						start,
						end,
					]),
					[
						["one.xhtml#ps-1", "aligned", 0, 0.75],
						["one.xhtml#ps-2", "unaligned", undefined, undefined],
						["one.xhtml#ps-3", "aligned", 1.05, 2.65],
						["two.xhtml#ps-1", "aligned", 3.55, 4.3],
						["two.xhtml#ps-2", "unaligned", undefined, undefined],
					]
				);

				const probed = yield* audio.probe(`${directory}/voice.m4a`);

				assert.strictEqual(probed.codec, "aac");
				assert.strictEqual(probed.profile, "LC");
				assert.closeTo(probed.seconds, 4.3, 0.05);
			})
	);

	test.effect("leaves nothing behind when it is interrupted", () =>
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
					sentences: [
						{ key: "a#ps-1", text: "short" },
						{ key: "a#ps-2", text: "stuck" },
					],
					directory,
					progress: quietly,
					maxBytes: PLENTY,
				})
			);

			yield* Deferred.await(reached);
			yield* Fiber.interrupt(running);

			assert.deepStrictEqual(yield* fs.readDirectory(directory), []);

			yield* engine.render({
				sentences: [{ key: "a#ps-1", text: "short" }],
				directory,
				progress: quietly,
				maxBytes: PLENTY,
			});

			assert.lengthOf(yield* fs.readDirectory(directory), 2);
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
		test.effect(`refuses ${name} and keeps no files`, () =>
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
						sentences: texts.map((text, index) => ({
							key: `a#ps-${sameKey === true ? 1 : index + 1}`,
							text,
						})),
						directory,
						progress: quietly,
						maxBytes: maxBytes ?? PLENTY,
					})
				);

				assert.match(refused.reason, reason);
				assert.deepStrictEqual(yield* fs.readDirectory(directory), []);
			})
		);
	}
});
