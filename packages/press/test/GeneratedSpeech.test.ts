import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { ReaderId } from "@prosody/domain/Reader.id";
import { SpeechWorkId } from "@prosody/domain/Reading/Speech";
import type { SpeechRequest } from "@prosody/domain/Reading/Speech";
import {
	Effect,
	Fiber,
	FileSystem,
	Layer,
	Option,
	Path,
	Queue,
	Ref,
} from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { CpuTurns } from "../src/CpuTurns.ts";
import { GeneratedSpeech, SpeechLimits } from "../src/GeneratedSpeech.ts";
import type { SpeechBounds } from "../src/GeneratedSpeech.ts";
import { PersonalImports } from "../src/PersonalImports.ts";
import { CopiesFolder } from "../src/ReadingCopies.ts";
import { answerSpeech } from "../src/SpeechAnswers.ts";
import { SpeechText } from "../src/SpeechText.ts";
import {
	shared,
	sharedSection,
	StubAudio,
	StubEngine,
	Voice,
	writeSharedCopy,
} from "./SpeechStand.ts";

const alice = ReaderId.make("u-alice");

const bob = ReaderId.make("u-bob");

const ESSAY = "First sentence here. Second one follows.\n\nThird closes it.";

const bounds: SpeechBounds = {
	maxWorkBytes: 1000,
	maxReaderBytes: 1_000_000,
	maxHostBytes: 1_000_000,
	maxWaiting: 3,
	maxStarts: 2,
	stallMs: 60_000,
	turnPassages: 2,
	listeningMs: 30_000,
};

const standWith = (limits: Partial<SpeechBounds> = {}) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;

			const root = yield* fs.makeTempDirectoryScoped({
				prefix: "prosody-speech-",
			});

			const base = Layer.mergeAll(
				NodeServices.layer,
				Digest.layerWebCrypto,
				SecureRandom.layerWebCrypto,
				Layer.succeed(CopiesFolder, root),
				Layer.succeed(SpeechLimits, { ...bounds, ...limits })
			);

			const parts = Layer.mergeAll(
				SpeechText.layer,
				StubEngine,
				StubAudio,
				CpuTurns.layer,
				PersonalImports.layer
			).pipe(Layer.provideMerge(Voice.layer), Layer.provideMerge(base));

			return GeneratedSpeech.layer.pipe(Layer.provideMerge(parts));
		})
	).pipe(Layer.provide(NodeServices.layer));

const savedImport = Effect.fn("savedImport")(function* (reader: ReaderId) {
	const imports = yield* PersonalImports;

	const staged = yield* imports.stage({
		reader,
		format: "text",
		kind: "note",
		text: ESSAY,
		title: "Essay",
		byline: null,
		language: "en",
		source: null,
		retryKey: null,
	});

	yield* imports.prepare({ ...staged, reader, attempt: 1 });

	return {
		reader,
		work: SpeechWorkId.make(staged.work),
		importId: staged.importId,
		personal: staged.work,
		uploadId: staged.uploadId,
	};
});

const contentsOf = Effect.fn("contentsOf")(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;
	const found: Record<string, string> = {};

	for (const name of (yield* fs.readDirectory(folder, {
		recursive: true,
	})).toSorted()) {
		const target = path.join(folder, name);

		if ((yield* fs.stat(target)).type === "File") {
			found[name] = yield* fs.readFileString(target);
		}
	}

	return found;
});

const speechRoot = Effect.gen(function* () {
	const path = yield* Path.Path;

	return path.join(yield* CopiesFolder, ".private", "speech");
});

const filesOf = Effect.fn("filesOf")(function* ({
	reader,
	work,
}: SpeechRequest) {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;
	const folder = path.join(yield* speechRoot, reader, work);

	return (yield* fs.exists(folder))
		? Object.keys(yield* contentsOf(folder))
		: [];
});

const stagedNow = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;
	const folder = path.join(yield* speechRoot, ".making");

	return (yield* fs.exists(folder)) ? yield* fs.readDirectory(folder) : [];
});

const fileOf = Effect.fn("fileOf")(function* (
	{ reader, work }: SpeechRequest,
	...names: ReadonlyArray<string>
) {
	const path = yield* Path.Path;

	return path.join(yield* speechRoot, reader, work, ...names);
});

const interruptedAfterMove = Effect.fn("interruptedAfterMove")(function* (
	about: SpeechRequest
) {
	const speech = yield* GeneratedSpeech;
	const voice = yield* Voice;
	const fs = yield* FileSystem.FileSystem;
	const record = yield* fileOf(about, "speech.json");

	yield* speech.start(about);

	const running = yield* Effect.forkChild(speech.runNext);

	yield* Queue.take(voice.started);

	const unpublished = yield* fs.readFileString(record);

	yield* Queue.offer(voice.verdicts, "finish");
	yield* Fiber.join(running);

	const { version } = yield* speech.status(about);

	yield* fs.writeFileString(record, unpublished);

	return version ?? "";
});

const generateAs = Effect.fn("generateAs")(function* (request: SpeechRequest) {
	const speech = yield* GeneratedSpeech;
	const voice = yield* Voice;

	yield* speech.start(request);
	yield* Queue.offer(voice.verdicts, "finish");
	yield* speech.runNext;
	yield* Queue.take(voice.started);

	return yield* speech.status(request);
});

layer(standWith({ maxWaiting: 1 }), { buildPerTest: true })(
	"a short speech queue",
	(test) => {
		test.effect("turns a reader away without holding up another", () =>
			Effect.gen(function* () {
				const speech = yield* GeneratedSpeech;
				const first = yield* savedImport(alice);
				const second = yield* savedImport(alice);
				const other = yield* savedImport(bob);

				yield* speech.start(first);

				const busy = yield* Effect.flip(speech.start(second));

				assert.strictEqual(busy._tag, "TooManyWaiting");
				assert.strictEqual((yield* speech.start(other)).state, "queued");

				yield* speech.remove(first);
				yield* speech.runNext;

				assert.strictEqual((yield* generateAs(other)).state, "ready");
				assert.strictEqual((yield* speech.start(second)).state, "queued");
			})
		);
	}
);

layer(standWith({ maxReaderBytes: 300 }), { buildPerTest: true })(
	"a small speech store",
	(test) => {
		test.effect("refuses new speech until some is removed", () =>
			Effect.gen(function* () {
				const speech = yield* GeneratedSpeech;
				const first = yield* savedImport(alice);
				const second = yield* savedImport(alice);

				assert.strictEqual((yield* generateAs(first)).state, "ready");

				const full = yield* Effect.flip(speech.start(second));

				assert.strictEqual(full._tag, "SpeechStorageFull");

				yield* speech.remove(first);

				assert.strictEqual((yield* speech.start(second)).state, "queued");
			})
		);
	}
);

const writePassages = Effect.fn("writePassages")(function* (
	directory: string,
	passages: ReadonlyArray<number>
) {
	const fs = yield* FileSystem.FileSystem;

	yield* fs.writeFileString(`${directory}/plan.json`, "{}");

	for (const passage of passages) {
		yield* fs.writeFileString(`${directory}/${passage}.m4a`, "sound");
		yield* fs.writeFileString(`${directory}/${passage}.json`, "{}");
	}
});

const interruptedMidway = Effect.fn("interruptedMidway")(function* (
	speech: GeneratedSpeech["Service"],
	passages: ReadonlyArray<number>
) {
	const voice = yield* Voice;
	const running = yield* Effect.forkChild(speech.runNext);
	const rendering = yield* Queue.take(voice.started);

	if (passages.length > 0) {
		yield* writePassages(rendering.directory, passages);
		yield* Queue.offer(voice.steps, passages.length);
		yield* Queue.take(voice.stepped);
		yield* rendering.mayGoOn;
	}

	yield* Fiber.interrupt(running);

	return rendering.directory;
});

layer(standWith(), { buildPerTest: true })(
	"speech made in passages",
	(test) => {
		test.effect("offers finished passages and keeps them over a restart", () =>
			Effect.gen(function* () {
				const first = yield* GeneratedSpeech;
				const voice = yield* Voice;
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const about = yield* savedImport(alice);

				assert.notProperty(yield* first.start(about), "making");

				const directory = yield* interruptedMidway(first, [2, 0]);
				const stray = path.join(yield* speechRoot, ".making", "stray");

				yield* fs.writeFileString(`${directory}/1.m4a`, "half");
				yield* fs.makeDirectory(stray);

				const second = yield* GeneratedSpeech.make;

				yield* second.resume;

				assert.isFalse(yield* fs.exists(stray));

				const queued = yield* second.status(about);

				assert.strictEqual(queued.state, "queued");
				assert.strictEqual(queued.done, 2);
				assert.deepStrictEqual(queued.making?.made, [0, 2]);
				assert.strictEqual(queued.making?.version, path.basename(directory));

				const running = yield* Effect.forkChild(second.runNext);
				const rendering = yield* Queue.take(voice.started);

				assert.strictEqual(rendering.directory, directory);
				assert.isTrue(yield* fs.exists(`${directory}/0.json`));

				yield* Queue.offer(voice.verdicts, "finish");
				yield* Fiber.join(running);

				const ready = yield* second.status(about);

				assert.strictEqual(ready.state, "ready");
				assert.strictEqual(ready.version, queued.making?.version);
				assert.notProperty(ready, "making");
				assert.deepStrictEqual(yield* stagedNow, []);
			})
		);

		test.effect(
			"counts only restarts that made nothing against the limit",
			() =>
				Effect.gen(function* () {
					const about = yield* savedImport(alice);

					yield* (yield* GeneratedSpeech).start(about);

					for (const passages of [[], [0], [], [0, 1], []]) {
						const speech = yield* GeneratedSpeech.make;

						yield* speech.resume;
						yield* interruptedMidway(speech, passages);
					}

					const last = yield* GeneratedSpeech.make;

					yield* last.resume;
					yield* interruptedMidway(last, []);

					const spent = yield* GeneratedSpeech.make;

					yield* spent.resume;
					yield* spent.runNext;

					assert.strictEqual((yield* spent.status(about)).state, "failed");
					assert.deepStrictEqual(yield* stagedNow, []);
				})
		);

		test.effect("shares its time between waiting works", () =>
			Effect.gen(function* () {
				const speech = yield* GeneratedSpeech;
				const voice = yield* Voice;
				const hers = yield* savedImport(alice);
				const his = yield* savedImport(bob);

				yield* speech.start(hers);

				const running = yield* Effect.forkChild(speech.runNext);
				const first = yield* Queue.take(voice.started);

				yield* writePassages(first.directory, [0]);

				assert.isTrue(yield* first.mayGoOn);
				assert.isTrue(yield* first.mayGoOn);

				yield* speech.start(his);

				assert.isFalse(yield* first.mayGoOn);

				yield* Queue.offer(voice.verdicts, "rest");
				yield* Fiber.join(running);

				const resting = yield* speech.status(hers);

				assert.strictEqual(resting.state, "queued");
				assert.deepStrictEqual(resting.making?.made, [0]);

				for (const about of [his, hers]) {
					yield* Queue.offer(voice.verdicts, "finish");
					yield* speech.runNext;
					yield* Queue.take(voice.started);

					assert.strictEqual((yield* speech.status(about)).state, "ready");
				}
			})
		);

		test.effect("goes first to someone who is listening", () =>
			Effect.gen(function* () {
				const speech = yield* GeneratedSpeech;
				const voice = yield* Voice;
				const hers = yield* savedImport(alice);
				const his = yield* savedImport(bob);

				yield* speech.start(hers);

				const running = yield* Effect.forkChild(speech.runNext);
				const first = yield* Queue.take(voice.started);

				yield* speech.start(his);

				assert.deepStrictEqual(yield* first.wanted, Option.none());
				assert.isTrue(yield* first.mayGoOn);

				yield* speech.want(his, "text/one.xhtml#ps-2");

				assert.isFalse(yield* first.mayGoOn);

				yield* speech.want(hers, "text/one.xhtml#ps-3");

				assert.deepStrictEqual(
					yield* first.wanted,
					Option.some("text/one.xhtml#ps-3")
				);

				yield* TestClock.adjust("31 seconds");
				yield* speech.want(his, "text/one.xhtml#ps-2");
				yield* speech.start(yield* savedImport(alice));
				yield* Queue.offer(voice.verdicts, "rest");
				yield* Fiber.join(running);
				yield* Queue.offer(voice.verdicts, "finish");
				yield* speech.runNext;

				assert.strictEqual((yield* speech.status(his)).state, "ready");
				assert.strictEqual((yield* speech.status(hers)).state, "queued");
			})
		);

		test.effect("throws passages away with the request that made them", () =>
			Effect.gen(function* () {
				const speech = yield* GeneratedSpeech;
				const voice = yield* Voice;
				const about = yield* savedImport(alice);

				yield* speech.start(about);

				const running = yield* Effect.forkChild(speech.runNext);
				const { directory } = yield* Queue.take(voice.started);

				yield* writePassages(directory, [0]);
				yield* Queue.offer(voice.verdicts, "rest");
				yield* Fiber.join(running);

				assert.lengthOf(yield* stagedNow, 1);

				yield* speech.remove(about);

				assert.deepStrictEqual(yield* stagedNow, []);
				assert.strictEqual((yield* speech.status(about)).state, "none");

				yield* speech.runNext;

				assert.strictEqual(yield* Queue.size(voice.started), 0);
			})
		);
	}
);

layer(standWith(), { buildPerTest: true })("generated speech", (test) => {
	test.effect("reads a private import aloud and repeats no work", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const about = yield* savedImport(alice);

			const copy = path.join(
				yield* CopiesFolder,
				".private",
				"copies",
				alice,
				about.work
			);

			const before = yield* contentsOf(copy);

			assert.strictEqual((yield* speech.status(about)).state, "none");

			const queued = yield* speech.start(about);

			assert.deepStrictEqual(queued, {
				state: "queued",
				done: 0,
				total: 3,
				version: null,
				reason: null,
			});

			const running = yield* Effect.forkChild(speech.runNext);
			const rendering = yield* Queue.take(voice.started);

			assert.lengthOf(rendering.keys, 3);
			assert.strictEqual(rendering.maxBytes, 1000);

			yield* Queue.offer(voice.steps, 2);
			yield* Queue.take(voice.stepped);

			const midway = yield* speech.start(about);

			assert.strictEqual(midway.state, "running");
			assert.strictEqual(midway.done, 2);

			yield* Queue.offer(voice.verdicts, "finish");
			yield* Fiber.join(running);

			const ready = yield* speech.status(about);

			assert.strictEqual(ready.state, "ready");
			assert.strictEqual(ready.done, 3);
			assert.match(ready.version ?? "", /^[0-9a-f]{16}$/u);
			assert.deepStrictEqual(yield* speech.start(about), ready);
			assert.strictEqual(yield* Queue.size(voice.started), 0);
			assert.sameMembers(yield* filesOf(about), [
				"speech.json",
				`${ready.version}/voice.m4a`,
				`${ready.version}/timeline.json`,
			]);
			assert.deepStrictEqual(yield* stagedNow, []);
			assert.deepStrictEqual(yield* contentsOf(copy), before);
			assert.strictEqual(
				(yield* speech.status({ reader: bob, work: about.work })).state,
				"none"
			);

			const refusal = yield* Effect.flip(
				speech.start({ reader: bob, work: about.work })
			);

			assert.strictEqual(refusal._tag, "SpeechTextMissing");
			assert.isTrue(yield* fs.exists(copy));
		})
	);

	test.effect("keeps each reader's speech for a shared book apart", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const path = yield* Path.Path;
			const folder = path.join(yield* CopiesFolder, shared);

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });

			const before = yield* contentsOf(folder);
			const hers = yield* generateAs({ reader: alice, work: shared });
			const his = yield* generateAs({ reader: bob, work: shared });

			assert.strictEqual(hers.state, "ready");
			assert.strictEqual(his.state, "ready");
			assert.notStrictEqual(hers.version, his.version);

			yield* speech.remove({ reader: alice, work: shared });

			assert.deepStrictEqual(
				yield* filesOf({ reader: alice, work: shared }),
				[]
			);
			assert.deepStrictEqual(
				yield* speech.status({ reader: bob, work: shared }),
				his
			);
			assert.deepStrictEqual(yield* contentsOf(folder), before);
		})
	);

	test.effect("keeps a finished voice when a recording arrives", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });

			const ready = yield* generateAs(about);

			yield* writeSharedCopy(ESSAY, { audio: "book.m4b", touched: 2000 });

			assert.deepStrictEqual(yield* speech.status(about), ready);

			const refusal = yield* Effect.flip(
				speech.start({ reader: bob, work: shared })
			);

			assert.strictEqual(refusal._tag, "Unspeakable");
		})
	);

	test.effect("drops a voice whose text has changed", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });

			const ready = yield* generateAs(about);

			yield* writeSharedCopy(`${ESSAY} More.`, { audio: null, touched: 2000 });

			assert.strictEqual((yield* speech.status(about)).state, "none");
			assert.notInclude(yield* filesOf(about), `${ready.version}/voice.m4a`);

			yield* speech.start(about);

			const running = yield* Effect.forkChild(speech.runNext);

			yield* Queue.take(voice.started);
			yield* writeSharedCopy("Other words now.", {
				audio: null,
				touched: 3000,
			});
			yield* Queue.offer(voice.verdicts, "finish");
			yield* Fiber.join(running);

			const failed = yield* speech.status(about);

			assert.strictEqual(failed.state, "failed");
			assert.include(failed.reason ?? "", "changed");
			assert.deepStrictEqual(yield* filesOf(about), ["speech.json"]);
		})
	);

	test.effect("stops at once when cancelled and can start afresh", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = yield* savedImport(alice);

			yield* speech.start(about);

			const running = yield* Effect.forkChild(speech.runNext);

			yield* Queue.take(voice.started);

			assert.strictEqual((yield* speech.remove(about)).state, "none");

			yield* Fiber.join(running);

			assert.strictEqual(yield* Ref.get(voice.interrupted), 1);
			assert.deepStrictEqual(yield* stagedNow, []);
			assert.deepStrictEqual(yield* filesOf(about), []);
			assert.strictEqual((yield* speech.remove(about)).state, "none");
			assert.strictEqual((yield* generateAs(about)).state, "ready");
		})
	);

	test.effect("skips a queued request that was cancelled", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = yield* savedImport(alice);

			yield* speech.start(about);
			yield* speech.remove(about);
			yield* speech.runNext;

			assert.strictEqual(yield* Queue.size(voice.started), 0);
			assert.strictEqual((yield* speech.status(about)).state, "none");
		})
	);

	test.effect("picks up interrupted work after a restart, within limits", () =>
		Effect.gen(function* () {
			const first = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = yield* savedImport(alice);

			yield* first.start(about);

			const interrupted = yield* Effect.forkChild(first.runNext);

			yield* Queue.take(voice.started);
			yield* Fiber.interrupt(interrupted);

			const second = yield* GeneratedSpeech.make;

			assert.strictEqual((yield* second.status(about)).state, "queued");

			yield* second.resume;

			const again = yield* Effect.forkChild(second.runNext);

			yield* Queue.take(voice.started);
			yield* Fiber.interrupt(again);

			const third = yield* GeneratedSpeech.make;

			yield* third.resume;
			yield* third.runNext;

			const spent = yield* third.status(about);

			assert.strictEqual(spent.state, "failed");
			assert.include(spent.reason ?? "", "interrupted");

			yield* third.start(about);
			yield* Queue.offer(voice.verdicts, "finish");
			yield* third.runNext;

			assert.strictEqual((yield* third.status(about)).state, "ready");
		})
	);

	test.effect("refuses a queued request once its text has changed", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });
			yield* speech.start(about);
			yield* writeSharedCopy("Other words now.", {
				audio: null,
				touched: 2000,
			});
			yield* speech.runNext;

			const failed = yield* speech.status(about);

			assert.strictEqual(failed.state, "failed");
			assert.include(failed.reason ?? "", "changed");
			assert.strictEqual(yield* Queue.size(voice.started), 0);
			assert.strictEqual((yield* generateAs(about)).state, "ready");
		})
	);

	test.effect("gives way to a recording that arrives while it waits", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });
			yield* speech.start(about);
			yield* writeSharedCopy(ESSAY, { audio: "book.m4b", touched: 2000 });
			yield* speech.runNext;

			const failed = yield* speech.status(about);

			assert.strictEqual(failed.state, "failed");
			assert.include(failed.reason ?? "", "recording");
			assert.strictEqual(yield* Queue.size(voice.started), 0);
		})
	);

	test.effect("gives way to a recording that arrives while it reads", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });
			yield* speech.start(about);

			const running = yield* Effect.forkChild(speech.runNext);

			yield* Queue.take(voice.started);
			yield* writeSharedCopy(ESSAY, { audio: "book.m4b", touched: 2000 });
			yield* Queue.offer(voice.verdicts, "finish");
			yield* Fiber.join(running);

			const failed = yield* speech.status(about);

			assert.strictEqual(failed.state, "failed");
			assert.include(failed.reason ?? "", "recording");
			assert.deepStrictEqual(yield* filesOf(about), ["speech.json"]);
		})
	);

	test.effect("notices new text under an unchanged list of contents", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const fs = yield* FileSystem.FileSystem;
			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });

			const ready = yield* generateAs(about);
			const section = yield* sharedSection;
			const markup = yield* fs.readFileString(section);
			const { mtime } = yield* fs.stat(section);
			const modified = Option.getOrThrow(mtime);

			yield* fs.writeFileString(
				`${section}.new`,
				markup.replace('id="ps-1">First', 'id="ps-1">Final')
			);
			yield* fs.utimes(`${section}.new`, modified, modified);
			yield* fs.rename(`${section}.new`, section);

			assert.strictEqual((yield* speech.status(about)).state, "none");
			assert.notInclude(yield* filesOf(about), `${ready.version}/voice.m4a`);
		})
	);

	test.effect("refuses a book whose own ids pass for sentence markers", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const fs = yield* FileSystem.FileSystem;

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });

			const section = yield* sharedSection;
			const markup = yield* fs.readFileString(section);

			yield* fs.writeFileString(
				section,
				markup.replace(
					'id="ps-1">First',
					'id="ps-1"><span id="ps-2">First</span>'
				)
			);

			const refusal = yield* Effect.flip(
				speech.start({ reader: alice, work: shared })
			);

			assert.strictEqual(refusal._tag, "Unspeakable");
		})
	);

	test.effect("adopts a finished voice whose record was never written", () =>
		Effect.gen(function* () {
			const voice = yield* Voice;
			const about = yield* savedImport(alice);
			const version = yield* interruptedAfterMove(about);
			const second = yield* GeneratedSpeech.make;

			yield* second.resume;

			const adopted = yield* second.status(about);

			assert.strictEqual(adopted.state, "ready");
			assert.strictEqual(adopted.version, version);
			assert.strictEqual(yield* Queue.size(voice.started), 0);
		})
	);

	for (const [damage, file, content] of [
		["no audio", "voice.m4a", null],
		["empty audio", "voice.m4a", ""],
		["truncated audio with an intact duration", "voice.m4a", "vo"],
		["no timeline", "timeline.json", null],
		["a broken timeline", "timeline.json", "[{"],
	] as const) {
		const harm = Effect.fn("harm")(function* (
			about: SpeechRequest,
			version: string
		) {
			const fs = yield* FileSystem.FileSystem;
			const target = yield* fileOf(about, version, file);

			yield* content === null
				? fs.remove(target)
				: fs.writeFileString(target, content);
		});

		test.effect(`makes an unrecorded voice again when it has ${damage}`, () =>
			Effect.gen(function* () {
				const voice = yield* Voice;
				const about = yield* savedImport(alice);

				yield* harm(about, yield* interruptedAfterMove(about));

				const second = yield* GeneratedSpeech.make;

				yield* second.resume;

				assert.strictEqual((yield* second.status(about)).state, "queued");
				assert.deepStrictEqual(yield* filesOf(about), ["speech.json"]);

				yield* Queue.offer(voice.verdicts, "finish");
				yield* second.runNext;

				assert.strictEqual((yield* second.status(about)).state, "ready");
			})
		);

		test.effect(`withdraws a published voice when it has ${damage}`, () =>
			Effect.gen(function* () {
				const about = yield* savedImport(alice);
				const { version } = yield* generateAs(about);

				yield* harm(about, version ?? "");

				const second = yield* GeneratedSpeech.make;

				yield* second.resume;

				assert.strictEqual((yield* second.status(about)).state, "none");
				assert.deepStrictEqual(yield* filesOf(about), ["speech.json"]);
				assert.strictEqual((yield* second.start(about)).state, "queued");
			})
		);
	}

	test.effect("withdraws a voice whose audio no longer fits its timeline", () =>
		Effect.gen(function* () {
			const voice = yield* Voice;
			const about = yield* savedImport(alice);

			yield* generateAs(about);
			yield* Ref.set(voice.seconds, 0);

			const second = yield* GeneratedSpeech.make;

			yield* second.resume;

			assert.strictEqual((yield* second.status(about)).state, "none");
		})
	);

	test.effect("withdraws a voice as soon as its audio goes missing", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const fs = yield* FileSystem.FileSystem;
			const about = yield* savedImport(alice);
			const { version } = yield* generateAs(about);

			yield* fs.remove(yield* fileOf(about, version ?? "", "voice.m4a"));

			assert.strictEqual((yield* speech.status(about)).state, "none");
			assert.strictEqual((yield* speech.start(about)).state, "queued");
		})
	);

	test.effect("does not adopt a finished voice for text that has changed", () =>
		Effect.gen(function* () {
			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });
			yield* interruptedAfterMove(about);
			yield* writeSharedCopy("Other words now.", {
				audio: null,
				touched: 2000,
			});

			const second = yield* GeneratedSpeech.make;

			yield* second.resume;

			assert.deepStrictEqual(yield* filesOf(about), ["speech.json"]);

			yield* second.runNext;

			assert.strictEqual((yield* second.status(about)).state, "failed");
		})
	);

	test.effect(
		"does not adopt an unfinished voice after a recording arrives",
		() =>
			Effect.gen(function* () {
				const about = { reader: alice, work: shared };

				yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });
				yield* interruptedAfterMove(about);
				yield* writeSharedCopy(ESSAY, {
					audio: "book.m4b",
					touched: 2000,
				});

				const second = yield* GeneratedSpeech.make;

				yield* second.resume;

				assert.deepStrictEqual(yield* filesOf(about), ["speech.json"]);

				yield* second.runNext;

				assert.strictEqual((yield* second.status(about)).state, "failed");
			})
	);

	test.effect("keeps a voice through a restart while its text is away", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const about = { reader: alice, work: shared };
			const contents = path.join(yield* CopiesFolder, shared, "contents.json");

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });

			const ready = yield* generateAs(about);

			yield* fs.rename(contents, `${contents}.away`);

			const second = yield* GeneratedSpeech.make;

			yield* second.resume;

			assert.strictEqual((yield* second.status(about)).state, "none");

			yield* fs.rename(`${contents}.away`, contents);

			assert.deepStrictEqual(yield* second.status(about), ready);
		})
	);

	test.effect("publishes nothing it cannot vouch for", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = yield* savedImport(alice);

			for (const [verdict, reason] of [
				["fail", "hoarse"],
				["skip-one", "leaves out"],
				["too-long", "does not match"],
				["die", "unexpectedly"],
			] as const) {
				yield* speech.start(about);
				yield* Queue.offer(voice.verdicts, verdict);
				yield* speech.runNext;

				const failed = yield* speech.status(about);

				assert.strictEqual(failed.state, "failed", verdict);
				assert.isNull(failed.version);
				assert.include(failed.reason ?? "", reason);
				assert.deepStrictEqual(yield* filesOf(about), ["speech.json"]);
				assert.deepStrictEqual(yield* stagedNow, []);
			}
		})
	);

	test.effect("gives up on a voice that stops responding", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const about = yield* savedImport(alice);

			yield* speech.start(about);

			const running = yield* Effect.forkChild(speech.runNext);

			yield* Queue.take(voice.started);
			yield* TestClock.adjust("59 seconds");
			yield* Queue.offer(voice.steps, 1);
			yield* Queue.take(voice.stepped);
			yield* TestClock.adjust("1 second");

			assert.strictEqual((yield* speech.status(about)).state, "running");

			yield* TestClock.adjust("60 seconds");
			yield* Fiber.join(running);

			assert.include(
				(yield* speech.status(about)).reason ?? "",
				"stopped responding"
			);
			assert.strictEqual(yield* Ref.get(voice.interrupted), 1);
		})
	);

	test.effect("lets an alignment go first between sentences", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const turns = yield* CpuTurns;
			const about = yield* savedImport(alice);
			const order = yield* Queue.unbounded<string>();
			const finish = yield* Queue.unbounded<true>();

			yield* speech.start(about);

			const running = yield* Effect.forkChild(speech.runNext);

			yield* Queue.take(voice.started);

			const aligning = yield* Effect.forkChild(
				turns.first(
					Effect.andThen(
						Queue.offer(order, "aligning"),
						Effect.andThen(Queue.take(finish), Queue.offer(order, "aligned"))
					)
				),
				{ startImmediately: true }
			);

			assert.strictEqual(yield* Queue.size(order), 0);

			yield* Queue.offer(voice.steps, 1);

			assert.strictEqual(yield* Queue.take(order), "aligning");
			assert.strictEqual(yield* Queue.size(voice.stepped), 0);

			yield* TestClock.adjust("10 minutes");

			assert.strictEqual((yield* speech.status(about)).state, "running");

			yield* Queue.offer(finish, true);
			yield* Fiber.join(aligning);

			assert.strictEqual(yield* Queue.take(voice.stepped), 1);

			yield* Queue.offer(voice.verdicts, "finish");
			yield* Fiber.join(running);

			assert.strictEqual((yield* speech.status(about)).state, "ready");
		})
	);

	test.effect("recovers the next reader even if cleanup cannot finish", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const bobs = yield* savedImport(bob);
			const removed = path.join(yield* CopiesFolder, ".private", "removed");

			yield* speech.start(yield* savedImport(alice));
			yield* speech.start(bobs);
			yield* fs.makeDirectory(removed, { recursive: true });
			yield* fs.writeFileString(path.join(removed, alice), "blocked");

			const second = yield* GeneratedSpeech.make;

			yield* second.resume;
			yield* Queue.offer(voice.verdicts, "finish");
			yield* second.runNext;

			assert.strictEqual((yield* second.status(bobs)).state, "ready");
		})
	);

	test.effect("forgets a removed reader and refuses their late requests", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const kept = yield* savedImport(alice);
			const busy = yield* savedImport(alice);

			yield* generateAs(kept);
			yield* speech.start(busy);

			const running = yield* Effect.forkChild(speech.runNext);

			yield* Queue.take(voice.started);
			yield* speech.removeReader(alice);
			yield* Fiber.join(running);

			assert.isFalse(yield* fs.exists(path.join(yield* speechRoot, alice)));

			const late = yield* Effect.flip(speech.start(kept));

			assert.strictEqual(late._tag, "SpeechTextMissing");
		})
	);

	test.effect("does not read the text again on each poll", () =>
		Effect.gen(function* () {
			const reads = yield* Ref.make(0);
			const texts = yield* SpeechText;
			const voice = yield* Voice;

			const speech = yield* GeneratedSpeech.make.pipe(
				Effect.provideService(
					SpeechText,
					SpeechText.of({
						stamp: texts.stamp,
						read: (request) =>
							Effect.andThen(
								Ref.update(reads, (count) => count + 1),
								texts.read(request)
							),
					})
				)
			);

			const about = { reader: alice, work: shared };

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 1000 });
			yield* speech.start(about);
			yield* Queue.offer(voice.verdicts, "finish");
			yield* speech.runNext;
			yield* Ref.set(reads, 0);
			yield* Effect.repeat(speech.status(about), { times: 5 });

			assert.strictEqual(yield* Ref.get(reads), 0);

			yield* writeSharedCopy(ESSAY, { audio: null, touched: 2000 });
			yield* Effect.repeat(speech.status(about), { times: 5 });

			assert.strictEqual(yield* Ref.get(reads), 1);
		})
	);

	test.effect("answers the server in statuses and refusals", () =>
		Effect.gen(function* () {
			const speech = yield* GeneratedSpeech;
			const voice = yield* Voice;

			const ask = Effect.fn("ask")(function* (method: string, path: string) {
				const response = yield* Effect.provideService(
					answerSpeech,
					HttpServerRequest.HttpServerRequest,
					HttpServerRequest.fromWeb(
						new Request(`http://localhost${path}`, { method })
					)
				);

				const body = yield* Effect.promise(
					async () => await HttpServerResponse.toWeb(response).text()
				);

				return { status: response.status, body };
			});

			const about = yield* savedImport(alice);
			const queued = yield* ask("POST", `/speech/${alice}/${about.work}`);

			assert.strictEqual(queued.status, 200);
			assert.include(queued.body, '"state":"queued"');

			const heard = yield* ask(
				"GET",
				`/speech/${alice}/${about.work}?from=text%2Fone.xhtml%23ps-2`
			);

			assert.strictEqual(heard.body, queued.body);

			const running = yield* Effect.forkChild(speech.runNext);
			const { wanted } = yield* Queue.take(voice.started);

			assert.deepStrictEqual(yield* wanted, Option.some("text/one.xhtml#ps-2"));

			const removed = yield* ask("DELETE", `/speech/${alice}/${about.work}`);

			yield* Fiber.join(running);

			assert.include(removed.body, '"state":"none"');

			for (const [method, path, status] of [
				["POST", `/speech/${bob}/${about.work}`, 404],
				["GET", `/speech/${alice}/../${about.work}`, 404],
				["GET", `/speech/${alice}/w-1`, 404],
				["GET", `/speech/${alice}/${about.work}/more`, 404],
				["PUT", `/speech/${alice}/${about.work}`, 405],
			] as const) {
				assert.strictEqual((yield* ask(method, path)).status, status, path);
			}
		})
	);
});
