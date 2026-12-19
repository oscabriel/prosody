import { BunServices } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { ImportDisplayMeta } from "@prosody/domain/Import/ImportMeta";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import { Effect, FileSystem, Layer, Path, Schema } from "effect";
import { Digest, SecureRandom } from "effect/crypto";

import { Pending, PendingFolder } from "../src/Pending.ts";
import {
	ImportLimits,
	PersonalImports,
	PRIVATE_ROOT,
} from "../src/PersonalImports.ts";
import type { PrivateStorageLimits } from "../src/PersonalImports.ts";
import { pressRuntime } from "../src/PressRuntime.ts";
import { CopiesFolder } from "../src/ReadingCopies.ts";

const alice = ReaderId.make("u-alice");

const bob = ReaderId.make("u-bob");

const makeEnv = (limits?: Partial<PrivateStorageLimits>) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;

			const root = yield* fs.makeTempDirectoryScoped({
				prefix: "prosody-imports-",
			});

			const base = Layer.mergeAll(
				BunServices.layer,
				Digest.layerWebCrypto,
				SecureRandom.layerWebCrypto,
				Layer.succeed(CopiesFolder, root),
				Layer.succeed(PendingFolder, `${root}/.pending`),
				Layer.succeed(ImportLimits, {
					maxImportBytes: limits?.maxImportBytes ?? 2 * 1024 * 1024,
					maxReaderBytes: limits?.maxReaderBytes ?? 50 * 1024 * 1024,
					maxHostBytes: limits?.maxHostBytes ?? 1024 * 1024 * 1024,
					stagingTtlMs: limits?.stagingTtlMs ?? 24 * 60 * 60 * 1000,
				})
			);

			return Layer.mergeAll(PersonalImports.layer, Pending.layer).pipe(
				Layer.provideMerge(base)
			);
		})
	).pipe(Layer.provide(BunServices.layer));

const ESSAY = [
	"# Notes",
	"",
	"First sentence of a personal essay. Second sentence follows cleanly.",
	"",
	"<script>alert('xss')</script>",
].join("\n");

layer(BunServices.layer)("the press runtime", (test) => {
	test.effect(
		"prepares a queued import after the press finishes registering handlers",
		() =>
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem;

				const root = yield* fs.makeTempDirectoryScoped({
					prefix: "prosody-runtime-",
				});

				const { personalImports: imports } = yield* pressRuntime.pipe(
					Effect.provideService(CopiesFolder, root)
				);

				const staged = yield* imports.stage({
					reader: alice,
					format: "markdown",
					kind: "article",
					text: ESSAY,
					title: null,
					byline: null,
					language: "en",
					source: null,
					retryKey: "after-registration",
				});

				const prepared = yield* imports.prepare({
					...staged,
					reader: alice,
					attempt: 1,
				});

				assert.strictEqual(prepared.sentences, staged.preview.sentences);
			})
	);
});

layer(makeEnv())("PersonalImports in the press", (test) => {
	test.effect(
		"stages, prepares safe XHTML, stores originals separately and builds contents and metadata",
		() =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const root = yield* CopiesFolder;

				const staged = yield* imports.stage({
					reader: alice,
					format: "markdown",
					kind: "article",
					text: ESSAY,
					title: null,
					byline: "Ada Lovelace",
					language: "en",
					source: "example.com",
					retryKey: "save-1",
				});

				assert.match(staged.work, /^w-p[0-9a-f]{12}$/u);
				assert.strictEqual(staged.preview.title, "Notes");
				assert.isAbove(staged.preview.sentences, 2);

				const prepared = yield* imports.prepare({
					importId: staged.importId,
					reader: alice,
					work: staged.work,
					uploadId: staged.uploadId,
					format: staged.format,
					kind: staged.kind,
					attempt: 1,
					bytes: staged.bytes,
					digest: staged.digest,
				});

				assert.strictEqual(prepared.sections, 1);
				assert.strictEqual(prepared.sentences, staged.preview.sentences);

				const copyDir = path.join(
					root,
					PRIVATE_ROOT,
					"copies",
					alice,
					staged.work
				);

				const originalFile = path.join(
					root,
					PRIVATE_ROOT,
					"originals",
					alice,
					staged.work,
					"source.md"
				);

				assert.isTrue(yield* fs.exists(originalFile));

				const contents = yield* Schema.decodeEffect(
					Schema.fromJsonString(Contents)
				)(yield* fs.readFileString(path.join(copyDir, "contents.json")));

				assert.isNull(contents.audio);
				assert.strictEqual(contents.sections.length, 1);
				assert.strictEqual(contents.sections[0]?.title, "Notes");

				const meta = yield* Schema.decodeEffect(
					Schema.fromJsonString(ImportDisplayMeta)
				)(yield* fs.readFileString(path.join(copyDir, "meta.json")));

				assert.strictEqual(meta.title, "Notes");
				assert.strictEqual(meta.byline, "Ada Lovelace");
				assert.strictEqual(meta.revision, prepared.revision);

				const xhtml = yield* fs.readFileString(
					path.join(copyDir, "text", "section-1.xhtml")
				);

				assert.notInclude(xhtml, "<script>");
				assert.include(xhtml, 'id="ps-1"');
			})
	);

	test.effect(
		"deduplicates retries per reader and keeps different readers isolated",
		() =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;

				const first = yield* imports.stage({
					reader: alice,
					format: "text",
					kind: "note",
					text: "A quick private thought.",
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: "retry-abc",
				});

				const repeat = yield* imports.stage({
					reader: alice,
					format: "text",
					kind: "note",
					text: "A quick private thought.",
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: "retry-abc",
				});

				assert.deepStrictEqual(repeat, first);

				const conflict = yield* Effect.flip(
					imports.stage({
						reader: alice,
						format: "text",
						kind: "note",
						text: "Different content on same retry key.",
						title: null,
						byline: null,
						language: null,
						source: null,
						retryKey: "retry-abc",
					})
				);

				assert.strictEqual(conflict._tag, "RetryKeyConflict");

				const bobsCopy = yield* imports.stage({
					reader: bob,
					format: "text",
					kind: "note",
					text: "A quick private thought.",
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: "retry-abc",
				});

				assert.notStrictEqual(bobsCopy.work, first.work);
				assert.notStrictEqual(bobsCopy.uploadId, first.uploadId);
			})
	);

	test.effect(
		"reclaims files idempotently, cancels pending work and isolates account cleanup",
		() =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const root = yield* CopiesFolder;

				const aliceStaged = yield* imports.stage({
					reader: alice,
					format: "text",
					kind: "note",
					text: "Alice private note.",
					title: "Secret Note",
					byline: null,
					language: null,
					source: null,
					retryKey: "alice-reclaim-key",
				});

				const bobStaged = yield* imports.stage({
					reader: bob,
					format: "text",
					kind: "note",
					text: "Bob private note.",
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: null,
				});

				yield* imports.prepare({
					importId: aliceStaged.importId,
					reader: alice,
					work: aliceStaged.work,
					uploadId: aliceStaged.uploadId,
					format: aliceStaged.format,
					kind: aliceStaged.kind,
					attempt: 1,
					bytes: aliceStaged.bytes,
					digest: aliceStaged.digest,
				});

				yield* imports.prepare({
					importId: bobStaged.importId,
					reader: bob,
					work: bobStaged.work,
					uploadId: bobStaged.uploadId,
					format: bobStaged.format,
					kind: bobStaged.kind,
					attempt: 1,
					bytes: bobStaged.bytes,
					digest: bobStaged.digest,
				});

				yield* imports.reclaim({
					importId: aliceStaged.importId,
					reader: alice,
					work: aliceStaged.work,
					uploadId: aliceStaged.uploadId,
				});

				const aliceCopy = path.join(
					root,
					PRIVATE_ROOT,
					"copies",
					alice,
					aliceStaged.work
				);

				const bobCopy = path.join(
					root,
					PRIVATE_ROOT,
					"copies",
					bob,
					bobStaged.work
				);

				const aliceRetriesDir = path.join(root, PRIVATE_ROOT, "retries", alice);

				const aliceRetryFiles = yield* fs
					.readDirectory(aliceRetriesDir)
					.pipe(Effect.orElseSucceed((): Array<string> => []));

				const remainingText = yield* Effect.forEach(
					aliceRetryFiles,
					(name) => fs.readFileString(path.join(aliceRetriesDir, name)),
					{ concurrency: 1 }
				);

				assert.isFalse(yield* fs.exists(aliceCopy));
				assert.isFalse(
					remainingText.some(
						(content) =>
							content.includes(aliceStaged.work) ||
							content.includes("Secret Note")
					)
				);
				assert.isTrue(yield* fs.exists(bobCopy));

				const restaged = yield* imports.stage({
					reader: alice,
					format: "text",
					kind: "note",
					text: "Alice private note.",
					title: "Secret Note",
					byline: null,
					language: null,
					source: null,
					retryKey: "alice-reclaim-key",
				});

				assert.notStrictEqual(restaged.work, aliceStaged.work);

				const latePrepare = yield* Effect.flip(
					imports.prepare({
						importId: aliceStaged.importId,
						reader: alice,
						work: aliceStaged.work,
						uploadId: aliceStaged.uploadId,
						format: aliceStaged.format,
						kind: aliceStaged.kind,
						attempt: 2,
						bytes: aliceStaged.bytes,
						digest: aliceStaged.digest,
					})
				);

				assert.strictEqual(latePrepare._tag, "ImportUnmade");

				yield* imports.reclaimReader(bob);
				assert.isFalse(yield* fs.exists(bobCopy));
			})
	);

	test.effect("queues personal import requests in Pending on disk", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;
			const pending = yield* Pending;

			const staged = yield* imports.stage({
				reader: alice,
				format: "text",
				kind: "note",
				text: "Queued note.",
				title: null,
				byline: null,
				language: null,
				source: null,
				retryKey: null,
			});

			const request = {
				importId: staged.importId,
				reader: alice,
				work: staged.work,
				uploadId: staged.uploadId,
				format: staged.format,
				kind: staged.kind,
				attempt: 1,
				bytes: staged.bytes,
				digest: staged.digest,
			};

			yield* pending.enqueue(request);
			yield* pending.done(request);
		})
	);
});

layer(
	makeEnv({ maxImportBytes: 200, maxReaderBytes: 600, maxHostBytes: 10_000 })
)("PersonalImports storage bounds and quotas", (test) => {
	test.effect("enforces size bounds, empty rejection and storage quotas", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;

			const empty = yield* Effect.flip(
				imports.stage({
					reader: alice,
					format: "text",
					kind: "note",
					text: "   \n\t  ",
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: null,
				})
			);

			assert.strictEqual(empty._tag, "InvalidImport");

			const oversized = yield* Effect.flip(
				imports.stage({
					reader: alice,
					format: "text",
					kind: "note",
					text: "x".repeat(300),
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: null,
				})
			);

			assert.strictEqual(oversized._tag, "ImportTooLarge");

			yield* imports.stage({
				reader: alice,
				format: "text",
				kind: "note",
				text: "Sentence one fits inside the reader budget cleanly.",
				title: null,
				byline: null,
				language: null,
				source: null,
				retryKey: null,
			});

			const overQuota = yield* Effect.flip(
				imports.stage({
					reader: alice,
					format: "text",
					kind: "note",
					text: "A second sentence pushes Alice past her tight quota.",
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: null,
				})
			);

			assert.strictEqual(overQuota._tag, "QuotaExceeded");
		})
	);
});

layer(makeEnv({ stagingTtlMs: 0 }))("PersonalImports expiry", (test) => {
	test.effect("expires abandoned staged uploads past their TTL", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;

			yield* imports.stage({
				reader: alice,
				format: "text",
				kind: "note",
				text: "Abandoned draft.",
				title: null,
				byline: null,
				language: null,
				source: null,
				retryKey: null,
			});

			const expired = yield* imports.expireAbandoned;

			assert.strictEqual(expired, 1);
		})
	);
});
