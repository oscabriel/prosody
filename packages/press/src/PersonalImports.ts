import { fromArticle } from "@prosody/aligner/Article";
import { fromMarkdown } from "@prosody/aligner/Markdown";
import { markDocument } from "@prosody/aligner/MarkedSections";
import type { MarkedSections } from "@prosody/aligner/MarkedSections";
import { fromPdf } from "@prosody/aligner/Pdf";
import { fromPlainText } from "@prosody/aligner/PlainText";
import {
	ImportFormat,
	importOf,
	ImportKind,
	PersonalWorkId,
} from "@prosody/domain/Import/Import.id";
import type {
	PrepareImportRequest,
	ReclaimImportRequest,
} from "@prosody/domain/Import/Importer.external";
import {
	ImportDisplayMeta,
	ImportPreview,
	MAX_HOST_PRIVATE_BYTES,
	MAX_IMPORT_BYTES,
	MAX_IMPORT_IMAGE_BYTES,
	MAX_IMPORT_IMAGES,
	MAX_IMPORT_IMAGES_BYTES,
	MAX_PDF_BYTES,
	MAX_PDF_PAGES,
	MAX_READER_PRIVATE_BYTES,
	MAX_SOURCE_LENGTH,
} from "@prosody/domain/Import/ImportMeta";
import type {
	ImportImage,
	StagedImport,
	StageImportRequest,
} from "@prosody/domain/Import/ImportMeta";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Contents, COVER } from "@prosody/domain/Reading/Copy";
import { imageHeaderOf } from "@prosody/server/ImageHeader";
import {
	Clock,
	Context,
	Effect,
	FileSystem,
	Layer,
	Match,
	Option,
	Path,
	RcMap,
	Ref,
	Schema,
	Semaphore,
} from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { Base64 } from "effect/encoding";

import { Covers } from "./Covers.ts";
import { Pages, PROOF_PRINT } from "./Pages.ts";
import { CopiesFolder } from "./ReadingCopies.ts";

export const PRIVATE_ROOT = ".private";

export const STAGING_TTL_MS = 24 * 60 * 60 * 1000;

const MAX_EXCERPT = 240;

const MAX_TITLE = 160;

const MAX_META_FIELD = 240;

const MAX_RETRY_KEY = 128;

const encoder = new TextEncoder();

export interface PrivateStorageLimits {
	readonly maxImportBytes: number;
	readonly maxReaderBytes: number;
	readonly maxHostBytes: number;
	readonly stagingTtlMs: number;
}

export const ImportLimits = Context.Reference<PrivateStorageLimits>(
	"@prosody/press/ImportLimits",
	{
		defaultValue: () => ({
			maxImportBytes: MAX_IMPORT_BYTES,
			maxReaderBytes: MAX_READER_PRIVATE_BYTES,
			maxHostBytes: MAX_HOST_PRIVATE_BYTES,
			stagingTtlMs: STAGING_TTL_MS,
		}),
	}
);

export class ImportTooLarge extends Schema.TaggedError<ImportTooLarge>()(
	"ImportTooLarge",
	{ limit: Schema.Int, bytes: Schema.Int }
) {}

export class InvalidImport extends Schema.TaggedError<InvalidImport>()(
	"InvalidImport",
	{ reason: Schema.String, cause: Schema.optionalKey(Schema.Defect()) }
) {}

export class RetryKeyConflict extends Schema.TaggedError<RetryKeyConflict>()(
	"RetryKeyConflict",
	{ reason: Schema.String }
) {}

export class QuotaExceeded extends Schema.TaggedError<QuotaExceeded>()(
	"QuotaExceeded",
	{ scope: Schema.Literals(["reader", "host"]), limit: Schema.Int }
) {}

export class ImportUnmade extends Schema.TaggedError<ImportUnmade>()(
	"ImportUnmade",
	{ reason: Schema.String }
) {}

export type StageImportError =
	| ImportTooLarge
	| InvalidImport
	| RetryKeyConflict
	| QuotaExceeded
	| ImportUnmade;

export interface PreparedImport {
	readonly revision: string;
	readonly sections: number;
	readonly sentences: number;
	readonly bytes: number;
}

const StagedImage = Schema.Struct({
	path: Schema.String,
	digest: Schema.String,
});

const StagedRecord = Schema.Struct({
	uploadId: Schema.String,
	reader: ReaderId,
	work: PersonalWorkId,
	format: ImportFormat,
	kind: ImportKind,
	bytes: Schema.Int,
	digest: Schema.String,
	title: Schema.NullOr(Schema.String),
	byline: Schema.NullOr(Schema.String),
	language: Schema.NullOr(Schema.String),
	source: Schema.NullOr(Schema.String),
	retryKey: Schema.NullOr(Schema.String),
	preview: ImportPreview,
	images: Schema.Array(StagedImage).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	reserved: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
	createdAt: Schema.Int,
	expiresAt: Schema.Int,
});

type StagedRecord = typeof StagedRecord.Type;

const StagedRecordJson = Schema.fromJsonString(StagedRecord);

const RetryRecord = Schema.Struct({
	uploadId: Schema.String,
	work: PersonalWorkId,
	digest: Schema.String,
	format: ImportFormat,
	kind: ImportKind,
	bytes: Schema.Int,
	preview: ImportPreview,
});

const RetryRecordJson = Schema.fromJsonString(RetryRecord);

const OriginalRecord = Schema.Struct({
	format: ImportFormat,
	kind: ImportKind,
	bytes: Schema.Int,
	digest: Schema.String,
	createdAt: Schema.Int,
});

const OriginalRecordJson = Schema.fromJsonString(OriginalRecord);

const SentencesRecord = Schema.Struct({
	revision: Schema.String,
	sentences: Schema.Array(
		Schema.Struct({
			key: Schema.String,
			text: Schema.String,
		})
	),
});

const SentencesRecordJson = Schema.fromJsonString(SentencesRecord);

const ContentsJson = Schema.fromJsonString(Contents);

const DisplayMetaJson = Schema.fromJsonString(ImportDisplayMeta);

interface Publication {
	readonly revision: string;
	readonly originals: ReadonlyMap<string, Uint8Array>;
	readonly copy: ReadonlyMap<string, Uint8Array>;
	readonly bytes: number;
}

const bytesOf = (files: ReadonlyMap<string, Uint8Array>): number =>
	[...files.values()].reduce((total, file) => total + file.byteLength, 0);

const withOwnDigits = (rest: number, total = rest): number => {
	const next = rest + String(total).length;

	return next === total ? total : withOwnDigits(rest, next);
};

const hexOf = (bytes: Uint8Array): string =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const cleanField = (value: string | null, limit: number): string | null => {
	if (value === null) {
		return null;
	}

	const trimmed = value.trim().replaceAll(/\s+/gu, " ");

	return trimmed === "" ? null : trimmed.slice(0, limit);
};

const excerptOf = (
	marked: MarkedSections,
	heading: ReadonlyArray<string>
): string => {
	const isHeading = (text: string) =>
		heading.some((line) => line.includes(text));

	const opening = marked.sentences.findIndex(({ text }) => !isHeading(text));

	const joined = marked.sentences
		.slice(Math.max(0, opening))
		.slice(0, 6)
		.map((sentence) => sentence.text)
		.join(" ")
		.replaceAll(/\s+/gu, " ")
		.trim();

	if (joined.length <= MAX_EXCERPT) {
		return joined;
	}

	const cut = joined.slice(0, MAX_EXCERPT);
	const space = cut.lastIndexOf(" ");

	return `${(space > MAX_EXCERPT / 2 ? cut.slice(0, space) : cut).trim()}…`;
};

const buildDocument = (
	format: ImportFormat,
	text: string,
	files: ReadonlyMap<string, Uint8Array>,
	fields: {
		readonly title: string | null;
		readonly byline: string | null;
		readonly language: string | null;
		readonly source: string | null;
	}
) => {
	const options = {
		title: fields.title ?? undefined,
		byline: fields.byline ?? undefined,
		language: fields.language ?? undefined,
		source: fields.source ?? undefined,
	};

	return Match.value(format).pipe(
		Match.when("html", () => fromArticle(text, { ...options, files })),
		Match.when("markdown", () => fromMarkdown(text, options)),
		Match.when("text", () => fromPlainText(text, options)),
		Match.when("pdf", () => fromPdf(text, options)),
		Match.exhaustive
	);
};

interface Drawn {
	readonly prints: ReadonlyMap<string, Uint8Array>;
	readonly cover: Uint8Array | null;
}

const UNDRAWN: Drawn = { prints: new Map(), cover: null };

const EXTENSION: Readonly<Record<ImportFormat, string>> = {
	html: "html",
	markdown: "md",
	pdf: "pdf",
	text: "txt",
};

const imagesOf = Effect.fnUntraced(function* (
	images: ReadonlyArray<ImportImage>
): Effect.fn.Return<ReadonlyMap<string, Uint8Array>, InvalidImport> {
	if (images.length > MAX_IMPORT_IMAGES) {
		return yield* new InvalidImport({ reason: "it has too many images" });
	}

	const files = new Map<string, Uint8Array>();
	let total = 0;

	for (const { path, base64 } of images) {
		const bytes = yield* Effect.fromResult(Base64.decode(base64)).pipe(
			Effect.mapError(
				(cause) =>
					new InvalidImport({ reason: "one of its images is damaged", cause })
			)
		);

		const isDeclaredType = Option.exists(
			imageHeaderOf(bytes),
			({ extension }) => path.endsWith(`.${extension}`)
		);

		total += bytes.byteLength;

		if (
			!isDeclaredType ||
			files.has(path) ||
			bytes.byteLength > MAX_IMPORT_IMAGE_BYTES ||
			total > MAX_IMPORT_IMAGES_BYTES
		) {
			return yield* new InvalidImport({
				reason: "one of its images cannot be saved",
			});
		}

		files.set(path, bytes);
	}

	return files;
});

const unmade = (reason: string) => Effect.fail(new ImportUnmade({ reason }));

const encoded = <A, I>(schema: Schema.Codec<A, I>, value: A) =>
	Schema.encodeEffect(schema)(value).pipe(
		Effect.mapError(({ message }) => new ImportUnmade({ reason: message }))
	);

export class PersonalImports extends Context.Service<
	PersonalImports,
	{
		readonly stage: (
			request: StageImportRequest
		) => Effect.Effect<StagedImport, StageImportError>;
		readonly prepare: (
			request: PrepareImportRequest
		) => Effect.Effect<PreparedImport, ImportUnmade>;
		readonly reclaim: (request: ReclaimImportRequest) => Effect.Effect<void>;
		readonly reclaimReader: (
			reader: ReaderId
		) => Effect.Effect<void, ImportUnmade>;
		readonly expireAbandoned: Effect.Effect<number>;
	}
>()("@prosody/press/PersonalImports", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const digest = yield* Digest.Digest;
		const random = yield* SecureRandom.SecureRandom;
		const copiesRoot = yield* CopiesFolder;
		const limits = yield* ImportLimits;
		const pages = yield* Pages;
		const covers = yield* Covers;

		const turns = yield* RcMap.make({
			lookup: (_key: string) => Semaphore.make(1),
		});

		const storage = yield* Semaphore.make(1);

		const cancelled = yield* Ref.make<ReadonlySet<string>>(new Set());

		const inTurn =
			(key: string) =>
			<A, E, R>(effect: Effect.Effect<A, E, R>) =>
				Effect.scoped(
					Effect.flatMap(RcMap.get(turns, key), (turn) =>
						turn.withPermit(effect)
					)
				);

		const privateDir = (...parts: ReadonlyArray<string>) =>
			path.join(copiesRoot, PRIVATE_ROOT, ...parts);

		const sha256Hex = Effect.fnUntraced(function* (bytes: Uint8Array) {
			return yield* digest
				.digestHex(Digest.sha256, bytes)
				.pipe(
					Effect.mapError(
						(error) => new ImportUnmade({ reason: String(error) })
					)
				);
		});

		const directoryBytes = (folder: string): Effect.Effect<number> =>
			Effect.gen(function* () {
				const entries = yield* fs
					.readDirectory(folder)
					.pipe(Effect.orElseSucceed((): Array<string> => []));

				let total = 0;

				for (const name of entries) {
					const full = path.join(folder, name);
					const info = yield* fs.stat(full).pipe(Effect.option);

					if (Option.isNone(info)) {
						continue;
					}

					total +=
						info.value.type === "Directory"
							? yield* directoryBytes(full)
							: Number(info.value.size);
				}

				return total;
			});

		const namesIn = (folder: string) =>
			fs
				.readDirectory(folder)
				.pipe(Effect.orElseSucceed((): Array<string> => []));

		const stagedRecordIn = (folder: string) =>
			fs
				.readFileString(path.join(folder, "staged.json"))
				.pipe(
					Effect.option,
					Effect.map(
						Option.flatMap((json) =>
							Schema.decodeOption(StagedRecordJson)(json)
						)
					)
				);

		const usedBytes = Effect.fnUntraced(function* (
			reader: string,
			except: PersonalWorkId
		) {
			const charges = new Map<string, number>();

			for (const area of ["originals", "copies"]) {
				for (const work of yield* namesIn(privateDir(area, reader))) {
					charges.set(
						work,
						(charges.get(work) ?? 0) +
							(yield* directoryBytes(privateDir(area, reader, work)))
					);
				}
			}

			for (const uploadId of yield* namesIn(privateDir("staging", reader))) {
				const folder = privateDir("staging", reader, uploadId);

				const { work, reserved } = Option.getOrElse(
					yield* stagedRecordIn(folder),
					() => ({ work: uploadId, reserved: 0 })
				);

				const held = (charges.get(work) ?? 0) + (yield* directoryBytes(folder));

				charges.set(work, Math.max(held, reserved));
			}

			charges.delete(except);

			return [...charges.values()].reduce(
				(total, charge) => total + charge,
				yield* directoryBytes(privateDir("retries", reader))
			);
		});

		const requireRoom = Effect.fnUntraced(function* (
			reader: ReaderId,
			work: PersonalWorkId,
			incoming: number
		) {
			if ((yield* usedBytes(reader, work)) + incoming > limits.maxReaderBytes) {
				return yield* new QuotaExceeded({
					scope: "reader",
					limit: limits.maxReaderBytes,
				});
			}

			const readers = new Set<string>();

			for (const area of ["staging", "originals", "copies", "retries"]) {
				for (const name of yield* namesIn(privateDir(area))) {
					readers.add(name);
				}
			}

			let hostUsed = 0;

			for (const name of readers) {
				hostUsed += yield* usedBytes(name, work);
			}

			return yield* hostUsed + incoming > limits.maxHostBytes
				? new QuotaExceeded({ scope: "host", limit: limits.maxHostBytes })
				: Effect.void;
		});

		const removeQuietly = (target: string) =>
			fs.remove(target, { recursive: true, force: true }).pipe(Effect.ignore);

		const removeRetriesMatching = Effect.fnUntraced(function* (
			reader: string,
			matches: (record: typeof RetryRecord.Type) => boolean
		) {
			const retriesDir = privateDir("retries", reader);

			const files = yield* fs
				.readDirectory(retriesDir)
				.pipe(Effect.orElseSucceed((): Array<string> => []));

			for (const name of files) {
				const target = path.join(retriesDir, name);
				const raw = yield* fs.readFileString(target).pipe(Effect.option);

				const decoded = Option.flatMap(raw, (json) =>
					Schema.decodeOption(RetryRecordJson)(json)
				);

				if (Option.isNone(decoded) || matches(decoded.value)) {
					yield* removeQuietly(target);
				}
			}
		});

		const expireReaderStaging = Effect.fnUntraced(function* (
			reader: string,
			now: number
		) {
			const readerDir = privateDir("staging", reader);

			const uploads = yield* fs
				.readDirectory(readerDir)
				.pipe(Effect.orElseSucceed((): Array<string> => []));

			let removed = 0;

			for (const uploadId of uploads) {
				const folder = path.join(readerDir, uploadId);

				const record = yield* stagedRecordIn(folder);

				const expired = Option.match(record, {
					onNone: () => true,
					onSome: (found) => found.expiresAt <= now,
				});

				if (expired) {
					yield* removeQuietly(folder);
					yield* removeRetriesMatching(
						reader,
						(retry) => retry.uploadId === uploadId
					);
					removed += 1;
				}
			}

			return removed;
		});

		const expireAbandoned = Effect.gen(function* () {
			const now = yield* Clock.currentTimeMillis;
			const stagingRoot = privateDir("staging");

			const readers = yield* fs
				.readDirectory(stagingRoot)
				.pipe(Effect.orElseSucceed((): Array<string> => []));

			let removed = 0;

			for (const reader of readers) {
				removed += yield* expireReaderStaging(reader, now);
			}

			return removed;
		}).pipe(
			(expiring) => storage.withPermit(expiring),
			Effect.withSpan("PersonalImports.expireAbandoned")
		);

		const retryPathOf = Effect.fnUntraced(function* (
			reader: ReaderId,
			retryKey: string
		) {
			const hashed = yield* sha256Hex(encoder.encode(retryKey));

			return privateDir("retries", reader, `${hashed}.json`);
		});

		const readRetry = Effect.fnUntraced(function* (
			reader: ReaderId,
			retryKey: string
		) {
			const file = yield* retryPathOf(reader, retryKey);
			const raw = yield* fs.readFileString(file).pipe(Effect.option);

			return Option.flatMap(raw, (json) =>
				Schema.decodeOption(RetryRecordJson)(json)
			);
		});

		const writeJson = Effect.fnUntraced(
			function* (target: string, content: string) {
				yield* fs.makeDirectory(path.dirname(target), { recursive: true });
				yield* fs.writeFileString(target, content);
			},
			Effect.mapError((failed) => new ImportUnmade({ reason: failed.message }))
		);

		const writeFile = Effect.fnUntraced(
			function* (target: string, content: Uint8Array) {
				yield* fs.makeDirectory(path.dirname(target), { recursive: true });
				yield* fs.writeFile(target, content);
			},
			Effect.mapError((failed) => new ImportUnmade({ reason: failed.message }))
		);

		const publicationOf = Effect.fnUntraced(function* (
			record: Omit<StagedRecord, "images" | "reserved" | "expiresAt">,
			sourceBytes: Uint8Array,
			images: ReadonlyMap<string, Uint8Array>,
			marked: MarkedSections,
			{ prints, cover }: Drawn,
			updatedAt: number
		): Effect.fn.Return<Publication, ImportUnmade> {
			const { work, format, kind, createdAt } = record;

			const revisionInput = [
				`v1:${format}`,
				...marked.sentences.map(
					(sentence) => `${sentence.key}\0${sentence.text}`
				),
			].join("\n");

			const revision = `rev-${(yield* sha256Hex(encoder.encode(revisionInput))).slice(0, 16)}`;

			const sources = new Map([
				[`source.${EXTENSION[format]}`, sourceBytes],
				...images,
				[
					"original.json",
					encoder.encode(
						yield* encoded(OriginalRecordJson, {
							format,
							kind,
							bytes: sourceBytes.byteLength,
							digest: record.digest,
							createdAt,
						})
					),
				],
			]);

			const copy = new Map<string, Uint8Array>();

			for (const [sectionPath, markup] of marked.markups) {
				copy.set(`text/${sectionPath}`, encoder.encode(markup));
			}

			for (const imagePath of marked.assets) {
				const image = images.get(imagePath);

				if (image !== undefined) {
					copy.set(`text/${imagePath}`, image);
				}
			}

			const originals = [...prints.keys()];

			for (const [name, print] of prints) {
				copy.set(`pictures/${name}`, print);
			}

			if (cover !== null) {
				copy.set(COVER, cover);
			}

			copy.set(
				"sentences.json",
				encoder.encode(
					yield* encoded(SentencesRecordJson, {
						revision,
						sentences: [...marked.sentences],
					})
				)
			);

			copy.set(
				"contents.json",
				encoder.encode(
					yield* encoded(ContentsJson, {
						audio: null,
						sections: [...marked.sections],
						chapters: [],
						cover: cover === null ? null : COVER,
						pictures: [],
						originals,
						headings: [],
						assets: [...marked.assets],
						synced: true,
					})
				)
			);

			const metaOf = (bytes: number) =>
				Effect.map(
					encoded(DisplayMetaJson, {
						work,
						title: record.preview.title,
						byline: record.byline,
						source: record.source,
						excerpt: record.preview.excerpt,
						language: record.language,
						format,
						kind,
						revision,
						sections: marked.sections.length,
						sentences: marked.sentences.length,
						bytes,
						hasCover: cover !== null,
						createdAt,
						updatedAt,
					}),
					(json) => encoder.encode(json)
				);

			const unsized = (yield* metaOf(0)).byteLength - 1;
			const bytes = withOwnDigits(bytesOf(sources) + bytesOf(copy) + unsized);

			copy.set("meta.json", yield* metaOf(bytes));

			return { revision, originals: sources, copy, bytes };
		});

		const stagedImagesIn = Effect.fnUntraced(function* (
			stagingDir: string,
			images: ReadonlyArray<typeof StagedImage.Type>
		) {
			const files = new Map<string, Uint8Array>();

			for (const { path: imagePath, digest: expected } of images) {
				const bytes = yield* fs.readFile(path.join(stagingDir, imagePath)).pipe(
					Effect.mapError(
						(error) =>
							new ImportUnmade({
								reason: `staged image missing: ${error.message}`,
							})
					)
				);

				if ((yield* sha256Hex(bytes)) !== expected) {
					return yield* unmade("staged image failed digest verification");
				}

				files.set(imagePath, bytes);
			}

			return files;
		});

		const withPdf = <A>(
			bytes: Uint8Array,
			use: (pdf: string, folder: string) => Effect.Effect<A, ImportUnmade>
		): Effect.Effect<A, ImportUnmade> =>
			Effect.scoped(
				Effect.gen(function* () {
					const folder = yield* fs
						.makeTempDirectoryScoped({ prefix: "prosody-pdf-" })
						.pipe(
							Effect.mapError(
								({ message }) => new ImportUnmade({ reason: message })
							)
						);

					const pdf = path.join(folder, "source.pdf");

					yield* writeFile(pdf, bytes);

					return yield* use(pdf, folder);
				})
			);

		const textOf = Effect.fnUntraced(function* (
			format: ImportFormat,
			bytes: Uint8Array
		): Effect.fn.Return<
			{
				readonly text: string;
				readonly count: number;
				readonly author: string | null;
			},
			ImportUnmade
		> {
			if (format !== "pdf") {
				const text = new TextDecoder("utf-8", {
					fatal: true,
					ignoreBOM: true,
				}).decode(bytes);

				return { text, count: 0, author: null };
			}

			return yield* withPdf(bytes, (pdf) =>
				Effect.gen(function* () {
					const { count, author } = yield* pages.about(pdf);

					if (count > MAX_PDF_PAGES) {
						return yield* unmade(
							`This PDF has ${count} pages. Prosody can take up to ${MAX_PDF_PAGES}.`
						);
					}

					return { text: yield* pages.layout(pdf), count, author };
				}).pipe(
					Effect.catchTag("Undrawable", () =>
						unmade(
							"Prosody could not open this PDF. It may be locked or damaged."
						)
					)
				)
			);
		});

		const printsOf = Effect.fnUntraced(function* (
			format: ImportFormat,
			bytes: Uint8Array
		): Effect.fn.Return<Drawn, ImportUnmade> {
			if (format !== "pdf") {
				return UNDRAWN;
			}

			return yield* withPdf(bytes, (pdf, folder) =>
				Effect.gen(function* () {
					const drawn = path.join(folder, "pages");
					const prints = new Map<string, Uint8Array>();
					const names = yield* pages.draw(pdf, drawn, PROOF_PRINT);

					for (const name of names) {
						prints.set(name, yield* fs.readFile(path.join(drawn, name)));
					}

					const made = yield* covers.make(path.join(drawn, names[0]), folder);

					const cover = Option.isNone(made)
						? null
						: yield* fs.readFile(path.join(folder, made.value));

					return { prints, cover };
				}).pipe(
					Effect.catchTags({
						Undrawable: ({ reason }) => unmade(reason),
						PlatformError: ({ message }) => unmade(message),
					})
				)
			);
		});

		const payloadOf = Effect.fnUntraced(function* (
			request: StageImportRequest
		): Effect.fn.Return<Uint8Array, InvalidImport> {
			if (request.format !== "pdf") {
				return encoder.encode(request.text);
			}

			const bytes = yield* Effect.fromResult(
				Base64.decode(request.file ?? "")
			).pipe(
				Effect.mapError(
					(cause) =>
						new InvalidImport({
							reason: "Prosody could not read this PDF upload.",
							cause,
						})
				)
			);

			const isPdf = new TextDecoder("latin1")
				.decode(bytes.subarray(0, 1024))
				.includes("%PDF-");

			return isPdf || bytes.byteLength === 0
				? bytes
				: yield* new InvalidImport({ reason: "That file is not a PDF." });
		});

		const randomWorkId = Effect.gen(function* () {
			const bytes = yield* random.randomBytes(6);

			return PersonalWorkId.make(`w-p${hexOf(bytes)}`);
		});

		const randomUploadId = Effect.gen(function* () {
			const bytes = yield* random.randomBytes(12);

			return `up-${hexOf(bytes)}`;
		});

		const reuseRetry = Effect.fnUntraced(function* (
			request: StageImportRequest,
			retryKey: string,
			payloadDigest: string
		) {
			const previous = yield* readRetry(request.reader, retryKey);

			if (Option.isNone(previous)) {
				return Option.none<StagedImport>();
			}

			const held = previous.value;

			const stillStaged = yield* fs
				.exists(privateDir("staging", request.reader, held.uploadId))
				.pipe(Effect.orElseSucceed(() => false));

			const stillLive = yield* fs
				.exists(privateDir("copies", request.reader, held.work))
				.pipe(Effect.orElseSucceed(() => false));

			if (!stillStaged && !stillLive) {
				yield* removeQuietly(yield* retryPathOf(request.reader, retryKey));

				return Option.none<StagedImport>();
			}

			const requestedTitle = cleanField(request.title, MAX_TITLE);
			const requestedByline = cleanField(request.byline, MAX_META_FIELD);
			const requestedSource = cleanField(request.source, MAX_SOURCE_LENGTH);

			const contentChanged =
				held.digest !== payloadDigest ||
				(requestedTitle !== null && requestedTitle !== held.preview.title) ||
				(requestedByline !== held.preview.byline &&
					(requestedByline !== null || request.format !== "pdf")) ||
				requestedSource !== held.preview.source;

			if (
				held.format !== request.format ||
				held.kind !== request.kind ||
				(request.format !== "html" && contentChanged)
			) {
				return yield* new RetryKeyConflict({
					reason: "retry key already used for different content",
				});
			}

			return Option.some<StagedImport>({
				uploadId: held.uploadId,
				work: held.work,
				importId: importOf(request.reader, held.work),
				format: held.format,
				kind: held.kind,
				bytes: held.bytes,
				digest: held.digest,
				preview: held.preview,
			});
		});

		const stillHere = Effect.fnUntraced(function* (reader: ReaderId) {
			const removed = yield* fs
				.exists(privateDir("removed", reader))
				.pipe(
					Effect.mapError(
						(error) => new ImportUnmade({ reason: error.message })
					)
				);

			return yield* removed
				? unmade("this reader has been removed")
				: Effect.void;
		});

		const admit = Effect.fnUntraced(function* (
			request: StageImportRequest,
			payload: Uint8Array
		): Effect.fn.Return<StagedImport, StageImportError> {
			const { reader, format, kind } = request;

			yield* stillHere(reader);

			const retryKey = cleanField(request.retryKey, MAX_RETRY_KEY);
			const payloadDigest = `sha256:${yield* sha256Hex(payload)}`;
			const now = yield* Clock.currentTimeMillis;

			yield* expireReaderStaging(reader, now);

			if (retryKey !== null) {
				const reused = yield* reuseRetry(request, retryKey, payloadDigest);

				if (Option.isSome(reused)) {
					return reused.value;
				}
			}

			const title = cleanField(request.title, MAX_TITLE);
			const requestedByline = cleanField(request.byline, MAX_META_FIELD);
			const language = cleanField(request.language, 32);
			const source = cleanField(request.source, MAX_SOURCE_LENGTH);
			const images = yield* imagesOf(request.images ?? []);

			const { text, count, author } = yield* textOf(format, payload).pipe(
				Effect.mapError(({ reason }) => new InvalidImport({ reason }))
			);

			const byline = requestedByline ?? cleanField(author, MAX_META_FIELD);

			const document = buildDocument(format, text, images, {
				title,
				byline,
				language,
				source,
			});

			const marked = markDocument(document);

			if (marked.sentences.length === 0) {
				return yield* new InvalidImport({
					reason:
						format === "pdf"
							? "Prosody found no text in this PDF. It may be a scan."
							: "its text has no sentences to read",
				});
			}

			const work = yield* randomWorkId;
			const uploadId = yield* randomUploadId;

			const resolvedTitle =
				title ?? document.title ?? marked.sections[0]?.title ?? "Untitled";

			const about = {
				title: resolvedTitle.slice(0, MAX_TITLE),
				byline,
				source,
				excerpt: excerptOf(
					marked,
					format === "html" ? [resolvedTitle, `By ${byline}`] : []
				),
				language,
				format,
				kind,
				sections: marked.sections.length,
				sentences: marked.sentences.length,
				images: marked.assets.length,
				missingImages: Math.max(0, request.missingImages ?? 0),
			};

			const preview: ImportPreview =
				count > 0 ? { ...about, pages: count } : about;

			const upload = {
				uploadId,
				work,
				format,
				kind,
				bytes: payload.byteLength,
				digest: payloadDigest,
				preview,
			};

			const record = {
				...upload,
				reader,
				title,
				byline,
				language,
				source,
				retryKey,
				createdAt: now,
			};

			const { bytes: reserved } = yield* publicationOf(
				record,
				payload,
				images,
				marked,
				UNDRAWN,
				now
			);

			const stagedImages: Array<typeof StagedImage.Type> = [];

			for (const [imagePath, bytes] of images) {
				stagedImages.push({
					path: imagePath,
					digest: yield* sha256Hex(bytes),
				});
			}

			const recordJson = yield* encoded(StagedRecordJson, {
				...record,
				images: stagedImages,
				reserved,
				expiresAt: now + limits.stagingTtlMs,
			});

			const retryJson =
				retryKey === null ? "" : yield* encoded(RetryRecordJson, upload);

			const staged =
				payload.byteLength +
				bytesOf(images) +
				encoder.encode(recordJson).byteLength;

			yield* requireRoom(
				reader,
				work,
				Math.max(staged, reserved) + encoder.encode(retryJson).byteLength
			);

			const stagingDir = privateDir("staging", reader, uploadId);

			yield* writeFile(path.join(stagingDir, "source"), payload);

			for (const [imagePath, bytes] of images) {
				yield* writeFile(path.join(stagingDir, imagePath), bytes);
			}

			yield* writeJson(path.join(stagingDir, "staged.json"), recordJson);

			if (retryKey !== null) {
				yield* writeJson(yield* retryPathOf(reader, retryKey), retryJson);
			}

			return { ...upload, importId: importOf(reader, work) };
		});

		const stage = Effect.fn("PersonalImports.stage")(function* (
			request: StageImportRequest
		): Effect.fn.Return<StagedImport, StageImportError> {
			const payload = yield* payloadOf(request);

			const limit =
				request.format === "pdf" ? MAX_PDF_BYTES : limits.maxImportBytes;

			if (payload.byteLength === 0) {
				return yield* new InvalidImport({
					reason: "nothing was provided to save",
				});
			}

			if (payload.byteLength > limit) {
				return yield* new ImportTooLarge({
					limit,
					bytes: payload.byteLength,
				});
			}

			return yield* storage.withPermit(admit(request, payload));
		});

		const publish = Effect.fnUntraced(function* (
			request: PrepareImportRequest
		): Effect.fn.Return<PreparedImport, ImportUnmade> {
			const { reader, work, uploadId } = request;

			yield* stillHere(reader);

			if ((yield* Ref.get(cancelled)).has(request.importId)) {
				return yield* unmade("import was removed before preparation");
			}

			const stagingDir = privateDir("staging", reader, uploadId);

			const recordRaw = yield* fs
				.readFileString(path.join(stagingDir, "staged.json"))
				.pipe(
					Effect.mapError(
						(error) =>
							new ImportUnmade({
								reason: `staged upload not found: ${error.message}`,
							})
					)
				);

			const record = yield* Schema.decodeEffect(StagedRecordJson)(
				recordRaw
			).pipe(
				Effect.mapError((error) => new ImportUnmade({ reason: error.message }))
			);

			if (
				record.reader !== reader ||
				record.work !== work ||
				record.uploadId !== uploadId ||
				record.format !== request.format ||
				record.kind !== request.kind ||
				record.bytes !== request.bytes ||
				record.digest !== request.digest
			) {
				return yield* unmade("staged upload does not match the request");
			}

			const sourceBytes = yield* fs
				.readFile(path.join(stagingDir, "source"))
				.pipe(
					Effect.mapError(
						(error) =>
							new ImportUnmade({
								reason: `staged source missing: ${error.message}`,
							})
					)
				);

			if (
				sourceBytes.byteLength !== record.bytes ||
				`sha256:${yield* sha256Hex(sourceBytes)}` !== record.digest
			) {
				return yield* unmade("staged source failed digest verification");
			}

			const { text: sourceText } = yield* textOf(record.format, sourceBytes);

			const images = yield* stagedImagesIn(stagingDir, record.images);

			const marked = markDocument(
				buildDocument(record.format, sourceText, images, record)
			);

			if (marked.sentences.length === 0) {
				return yield* unmade("its text has no sentences to read");
			}

			const { revision, originals, copy, bytes } = yield* publicationOf(
				record,
				sourceBytes,
				images,
				marked,
				yield* printsOf(record.format, sourceBytes),
				yield* Clock.currentTimeMillis
			);

			if (bytes > record.reserved) {
				yield* requireRoom(reader, work, bytes).pipe(
					Effect.catchTag("QuotaExceeded", () =>
						unmade("there is no room left in private storage")
					)
				);
			}

			const originalDir = privateDir("originals", reader, work);
			const copyDir = privateDir("copies", reader, work);
			const buildDir = path.join(copyDir, ".staging");

			for (const [name, content] of originals) {
				yield* writeFile(path.join(originalDir, name), content);
			}

			yield* removeQuietly(buildDir);

			for (const [name, content] of copy) {
				yield* writeFile(path.join(buildDir, name), content);
			}

			yield* removeQuietly(path.join(copyDir, "text"));
			yield* removeQuietly(path.join(copyDir, "pictures"));

			const published = [
				"text",
				"sentences.json",
				"meta.json",
				"contents.json",
			];

			const drawn = record.format === "pdf" ? ["pictures"] : [];
			const covered = copy.has(COVER) ? [COVER] : [];

			for (const name of [...drawn, ...covered, ...published]) {
				yield* fs
					.rename(path.join(buildDir, name), path.join(copyDir, name))
					.pipe(
						Effect.mapError(
							(error) => new ImportUnmade({ reason: error.message })
						)
					);
			}

			yield* removeQuietly(buildDir);
			yield* removeQuietly(stagingDir);

			return {
				revision,
				sections: marked.sections.length,
				sentences: marked.sentences.length,
				bytes,
			};
		});

		const prepare = Effect.fn("PersonalImports.prepare")(
			(request: PrepareImportRequest) =>
				inTurn(request.importId)(storage.withPermit(publish(request)))
		);

		const reclaim = Effect.fn("PersonalImports.reclaim")(function* (
			request: ReclaimImportRequest
		) {
			yield* Ref.update(
				cancelled,
				(seen) => new Set([...seen, request.importId])
			);

			yield* inTurn(request.importId)(
				Effect.gen(function* () {
					yield* removeQuietly(
						privateDir("copies", request.reader, request.work)
					);
					yield* removeQuietly(
						privateDir("originals", request.reader, request.work)
					);

					if (request.uploadId !== null) {
						yield* removeQuietly(
							privateDir("staging", request.reader, request.uploadId)
						);
					}

					yield* removeRetriesMatching(
						request.reader,
						(retry) =>
							retry.work === request.work ||
							(request.uploadId !== null && retry.uploadId === request.uploadId)
					);
				})
			);
		});

		const reclaimReader = Effect.fn("PersonalImports.reclaimReader")(
			function* (reader: ReaderId) {
				yield* fs.makeDirectory(privateDir("removed", reader), {
					recursive: true,
				});

				for (const area of ["copies", "originals", "staging", "retries"]) {
					yield* fs.remove(privateDir(area, reader), {
						recursive: true,
						force: true,
					});
				}
			},
			(removal) => storage.withPermit(removal),
			Effect.mapError((failed) => new ImportUnmade({ reason: failed.message }))
		);

		return {
			stage,
			prepare,
			reclaim,
			reclaimReader,
			expireAbandoned,
		};
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide([Pages.layer, Covers.layer])
	);
}
