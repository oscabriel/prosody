import { BunServices } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { ImportDisplayMeta } from "@prosody/domain/Import/ImportMeta";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import {
	Effect,
	FileSystem,
	Layer,
	Option,
	Path,
	Result,
	Schema,
} from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { Base64 } from "effect/encoding";

import { Covers } from "../src/Covers.ts";
import { aboutOf, Pages } from "../src/Pages.ts";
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
				Layer.mergeAll(Pages.layer, Covers.layer).pipe(
					Layer.provide(BunServices.layer)
				),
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

const PDF_LINES = [
	"The river bends twice before it reaches the old mill.",
	"Herons wait there in the early morning for the light.",
];

const PDF_TEXT = `BT /F1 12 Tf 72 700 Td 14 TL ${PDF_LINES.map((line) => `(${line}) Tj T*`).join(" ")} ET`;

const PDF = [
	"%PDF-1.4",
	"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
	"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
	"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
	`4 0 obj << /Length ${PDF_TEXT.length} >> stream`,
	PDF_TEXT,
	"endstream endobj",
	"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
	"6 0 obj << /Author <FEFF0041006400610020005200ED006F0073> >> endobj",
	"trailer << /Root 1 0 R /Info 6 0 R >>",
	"%%EOF",
].join("\n");

const SHEETS = Array.from({ length: 301 }, (_, index) => index + 10);

const LONG_PDF = PDF.replace(
	"[3 0 R] /Count 1 ",
	`[${SHEETS.map((sheet) => `${sheet} 0 R`).join(" ")}] /Count 301 `
).replace(
	"trailer",
	`${SHEETS.map((sheet) => `${sheet} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj`).join("\n")}\ntrailer`
);

const pdfFrom = (reader: ReaderId, pdf: string) => ({
	reader,
	format: "pdf" as const,
	kind: "document" as const,
	text: "",
	title: null,
	byline: null,
	language: null,
	source: null,
	retryKey: null,
	file: Base64.encode(new TextEncoder().encode(pdf)),
});

const ESSAY = [
	"# Notes",
	"",
	"First sentence of a personal essay. Second sentence follows cleanly.",
	"",
	"<script>alert('xss')</script>",
].join("\n");

const ARTICLE = [
	"<p>Every morning I walk the river path. The herons hold their places.</p>",
	'<figure><img src="images/1.png" alt="A mill wheel" onerror="run()">',
	"<figcaption>The wheel at Barrow.</figcaption></figure>",
	'<p>A <img src="https://example.com/missing.png" alt="heron"> stood still.</p>',
	"<script>run()</script>",
].join("");

const PICTURE = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
	0x52, 0, 0, 0, 4, 0, 0, 0, 3, 8, 6, 0, 0, 0, 0, 0, 0, 0,
]);

const LARGE_PICTURE = new Uint8Array(25_000);

LARGE_PICTURE.set(PICTURE);

const illustrated = (reader: ReaderId, retryKey: string | null = null) => ({
	reader,
	format: "html" as const,
	kind: "article" as const,
	text: ARTICLE,
	title: "On Walking Slowly",
	byline: "Clara Reed",
	language: "en",
	source: "https://example.com/essay",
	retryKey,
	images: [{ path: "images/1.png", base64: Base64.encode(LARGE_PICTURE) }],
});

const bytesUnder = Effect.fnUntraced(function* (areas: ReadonlyArray<string>) {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;
	const root = yield* CopiesFolder;
	let total = 0;

	for (const area of areas) {
		const folder = path.join(root, PRIVATE_ROOT, area);

		const names = yield* fs
			.readDirectory(folder, { recursive: true })
			.pipe(Effect.orElseSucceed((): Array<string> => []));

		for (const name of names) {
			const info = yield* fs.stat(path.join(folder, name));

			total += info.type === "File" ? Number(info.size) : 0;
		}
	}

	return total;
});

const EVERYTHING = ["staging", "originals", "copies", "retries"];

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
		"saves an article with its images and opens it without the publisher",
		() =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const root = yield* CopiesFolder;
				const source = `https://example.com/essay?${"token=1&".repeat(60)}`;

				const article = {
					reader: alice,
					format: "html" as const,
					kind: "article" as const,
					text: ARTICLE,
					title: "On Walking Slowly",
					byline: "Clara Reed",
					language: "en",
					source,
					retryKey: "article-1",
					images: [{ path: "images/1.png", base64: Base64.encode(PICTURE) }],
					missingImages: 1,
				};

				const staged = yield* imports.stage(article);

				assert.strictEqual(staged.preview.title, "On Walking Slowly");
				assert.strictEqual(staged.preview.byline, "Clara Reed");
				assert.strictEqual(staged.preview.source, source.slice(0, 2048));
				assert.strictEqual(staged.preview.images, 1);
				assert.strictEqual(staged.preview.missingImages, 1);
				assert.isTrue(
					staged.preview.excerpt.startsWith("Every morning I walk")
				);

				const repeated = yield* imports.stage({
					...article,
					text: ARTICLE.replace("river", "canal"),
				});

				assert.strictEqual(repeated.uploadId, staged.uploadId);

				const prepared = yield* imports.prepare({
					...staged,
					reader: alice,
					attempt: 1,
				});

				assert.strictEqual(prepared.sentences, staged.preview.sentences);

				const copyDir = path.join(
					root,
					PRIVATE_ROOT,
					"copies",
					alice,
					staged.work
				);

				const contents = yield* Schema.decodeEffect(
					Schema.fromJsonString(Contents)
				)(yield* fs.readFileString(path.join(copyDir, "contents.json")));

				assert.deepStrictEqual(contents.assets, ["images/1.png"]);
				assert.deepStrictEqual(
					yield* fs.readFile(path.join(copyDir, "text", "images", "1.png")),
					PICTURE
				);

				const xhtml = yield* fs.readFileString(
					path.join(copyDir, "text", "section-1.xhtml")
				);

				assert.include(xhtml, 'src="images/1.png"');
				assert.include(xhtml, "The wheel at Barrow");
				assert.notMatch(xhtml, /<script|onerror|src="https?:/u);

				const originals = path.join(
					root,
					PRIVATE_ROOT,
					"originals",
					alice,
					staged.work
				);

				assert.isTrue(yield* fs.exists(path.join(originals, "source.html")));
				assert.isTrue(
					yield* fs.exists(path.join(originals, "images", "1.png"))
				);
			})
	);

	test.effect("refuses images that are not what they claim to be", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;

			for (const base64 of [
				"not base64!",
				Base64.encode(new TextEncoder().encode("<svg onload='run()'/>")),
			]) {
				const failed = yield* Effect.flip(
					imports.stage({
						reader: alice,
						format: "html",
						kind: "article",
						text: ARTICLE,
						title: "On Walking Slowly",
						byline: null,
						language: null,
						source: null,
						retryKey: null,
						images: [{ path: "images/1.png", base64 }],
					})
				);

				assert.strictEqual(failed._tag, "InvalidImport");
			}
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

				yield* imports.reclaimReader(bob);

				const restarted = yield* PersonalImports.make;

				const late = yield* Effect.flip(restarted.stage(illustrated(bob)));

				assert.strictEqual(late._tag, "ImportUnmade");
			})
	);

	test.effect(
		"takes the text out of a PDF and keeps a picture of each page",
		() =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;
				const fs = yield* FileSystem.FileSystem;
				const root = yield* CopiesFolder;

				const staged = yield* imports.stage(pdfFrom(alice, PDF));

				assert.strictEqual(staged.preview.pages, 1);
				assert.strictEqual(staged.preview.byline, "Ada Ríos");
				assert.include(staged.preview.excerpt, "The river bends twice");

				yield* imports.prepare({ ...staged, reader: alice, attempt: 1 });

				const copy = `${root}/${PRIVATE_ROOT}/copies/${alice}/${staged.work}`;

				const contents = yield* Schema.decodeEffect(
					Schema.fromJsonString(Contents)
				)(yield* fs.readFileString(`${copy}/contents.json`));

				assert.lengthOf(contents.originals ?? [], 1);
				assert.strictEqual(contents.cover, "cover.jpg");
				assert.isTrue(yield* fs.exists(`${copy}/cover.jpg`));
				assert.isTrue(
					yield* fs.exists(`${copy}/pictures/${contents.originals?.[0]}`)
				);
			})
	);

	test.effect("credits a typed author, and allows a retry without one", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;

			const typed = yield* imports.stage({
				...pdfFrom(alice, PDF),
				byline: "Someone Else",
			});

			const request = { ...pdfFrom(alice, PDF), retryKey: "pdf-again" };
			const first = yield* imports.stage(request);
			const second = yield* imports.stage(request);

			assert.strictEqual(typed.preview.byline, "Someone Else");
			assert.strictEqual(second.uploadId, first.uploadId);
		})
	);

	test("credits nobody when the file names only a placeholder", () => {
		assert.deepStrictEqual(aboutOf("Author:   Administrator\nPages:   3"), {
			count: 3,
			author: null,
		});
		assert.strictEqual(aboutOf("Title: x\nPages: 1\nPages:   301").count, 301);
		assert.isNull(aboutOf("Author:\nPages:   3").author);
	});

	test.effect("explains a file it cannot read as a PDF", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;

			const notPdf = yield* Effect.flip(
				imports.stage(pdfFrom(alice, "just words"))
			);

			const damaged = yield* Effect.flip(
				imports.stage(pdfFrom(alice, "%PDF-1.4 cut short"))
			);

			const long = yield* Effect.flip(imports.stage(pdfFrom(alice, LONG_PDF)));

			assert.deepInclude(long, {
				reason: "This PDF has 301 pages. Prosody can take up to 300.",
			});
			assert.deepInclude(notPdf, { reason: "That file is not a PDF." });
			assert.deepInclude(damaged, {
				reason: "Prosody could not open this PDF. It may be locked or damaged.",
			});
		})
	);

	test.effect("refuses a save that differs from its preview", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;
			const staged = yield* imports.stage(illustrated(alice));
			const request = { ...staged, reader: alice, attempt: 1 };

			for (const changed of [
				{ format: "text" as const },
				{ kind: "note" as const },
				{ bytes: staged.bytes + 1 },
				{ digest: "sha256:0000" },
			]) {
				const failed = yield* Effect.flip(
					imports.prepare({ ...request, ...changed })
				);

				assert.strictEqual(
					failed.reason,
					"staged upload does not match the request"
				);
			}

			const prepared = yield* imports.prepare(request);

			assert.strictEqual(prepared.sentences, staged.preview.sentences);
		})
	);

	test.effect("publishes what an untitled preview showed", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;

			for (const [format, text] of [
				["html", `<h2>The mill</h2>${ARTICLE}`],
				["markdown", `\uFEFF${ESSAY}`],
				["text", "\uFEFFA heron stood.\n\nIt left."],
			] as const) {
				const staged = yield* imports.stage({
					reader: alice,
					format,
					kind: "document",
					text,
					title: null,
					byline: null,
					language: null,
					source: null,
					retryKey: null,
				});

				const prepared = yield* imports.prepare({
					...staged,
					reader: alice,
					attempt: 1,
				});

				assert.strictEqual(prepared.sentences, staged.preview.sentences);
				assert.strictEqual(prepared.sections, staged.preview.sections);
			}
		})
	);

	test.effect("stages one upload for simultaneous retries", () =>
		Effect.gen(function* () {
			const imports = yield* PersonalImports;

			const [first, second] = yield* Effect.all(
				[
					imports.stage(illustrated(alice, "twice")),
					imports.stage(illustrated(alice, "twice")),
				],
				{ concurrency: "unbounded" }
			);

			assert.strictEqual(second.uploadId, first.uploadId);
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
	makeEnv({ maxImportBytes: 200, maxReaderBytes: 2000, maxHostBytes: 10_000 })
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

layer(makeEnv({ maxReaderBytes: 131_072 }))(
	"a reader's quota across simultaneous previews",
	(test) => {
		test.effect("covers every image through preparation and removal", () =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;

				const results = yield* Effect.forEach(
					["1", "2", "3"],
					(key) => Effect.result(imports.stage(illustrated(alice, key))),
					{ concurrency: "unbounded" }
				);

				const accepted = results.flatMap((result) =>
					Option.toArray(Result.getSuccess(result))
				);

				const refused = results.flatMap((result) =>
					Option.toArray(Result.getFailure(result))
				);

				assert.strictEqual(accepted.length, 2);
				assert.deepStrictEqual(
					refused.map(({ _tag }) => _tag),
					["QuotaExceeded"]
				);

				let reported = 0;

				for (const staged of accepted) {
					const prepared = yield* imports.prepare({
						...staged,
						reader: alice,
						attempt: 1,
					});

					reported += prepared.bytes;

					assert.isAtMost(yield* bytesUnder(EVERYTHING), 131_072);

					const late = yield* Effect.flip(imports.stage(illustrated(alice)));

					assert.strictEqual(late._tag, "QuotaExceeded");
				}

				assert.isAbove(reported, 4 * LARGE_PICTURE.byteLength);
				assert.strictEqual(
					yield* bytesUnder(["originals", "copies"]),
					reported
				);

				for (const { importId, work, uploadId } of accepted.slice(0, 1)) {
					yield* imports.reclaim({ importId, reader: alice, work, uploadId });
				}

				yield* imports.stage(illustrated(alice));
			})
		);
	}
);

layer(makeEnv({ maxHostBytes: 80_000 }))(
	"the host's quota across readers",
	(test) => {
		test.effect("admits one of two simultaneous previews", () =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;

				const results = yield* Effect.forEach(
					[alice, bob],
					(reader) => Effect.result(imports.stage(illustrated(reader))),
					{ concurrency: "unbounded" }
				);

				const scopes = results.flatMap((result) =>
					Option.toArray(Result.getFailure(result)).map((failed) =>
						"scope" in failed ? failed.scope : failed._tag
					)
				);

				assert.deepStrictEqual(scopes, ["host"]);
			})
		);
	}
);

layer(makeEnv({ maxReaderBytes: 90_000 }))(
	"an upload staged without a reservation",
	(test) => {
		test.effect("is not published past the quota", () =>
			Effect.gen(function* () {
				const imports = yield* PersonalImports;
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const root = yield* CopiesFolder;
				const older = yield* imports.stage(illustrated(alice));

				const record = path.join(
					root,
					PRIVATE_ROOT,
					"staging",
					alice,
					older.uploadId,
					"staged.json"
				);

				const held = yield* fs.readFileString(record);

				yield* fs.writeFileString(record, held.replace(/"reserved":\d+,/u, ""));

				yield* imports.stage(illustrated(alice));

				const failed = yield* Effect.flip(
					imports.prepare({ ...older, reader: alice, attempt: 1 })
				);

				assert.include(failed.reason, "no room left");
				assert.strictEqual(yield* bytesUnder(["originals", "copies"]), 0);
			})
		);
	}
);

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
