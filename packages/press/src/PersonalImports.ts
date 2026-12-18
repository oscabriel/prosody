import { fromMarkdown } from "@prosody/aligner/Markdown";
import { markDocument } from "@prosody/aligner/MarkedSections";
import type { MarkedSections } from "@prosody/aligner/MarkedSections";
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
	MAX_READER_PRIVATE_BYTES,
} from "@prosody/domain/Import/ImportMeta";
import type {
	StagedImport,
	StageImportRequest,
} from "@prosody/domain/Import/ImportMeta";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import {
	Clock,
	Context,
	Effect,
	FileSystem,
	Layer,
	Option,
	Path,
	RcMap,
	Ref,
	Schema,
	Semaphore,
} from "effect";
import { Digest, SecureRandom } from "effect/crypto";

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
	{ reason: Schema.String }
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
	createdAt: Schema.Int,
	expiresAt: Schema.Int,
});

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

const hexOf = (bytes: Uint8Array): string =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const cleanField = (value: string | null, limit: number): string | null => {
	if (value === null) {
		return null;
	}

	const trimmed = value.trim().replaceAll(/\s+/gu, " ");

	return trimmed === "" ? null : trimmed.slice(0, limit);
};

const excerptOf = (marked: MarkedSections): string => {
	const joined = marked.sentences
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

	return format === "markdown"
		? fromMarkdown(text, options)
		: fromPlainText(text, options);
};

const extensionOf = (format: ImportFormat): string =>
	format === "markdown" ? "md" : "txt";

const unmade = (reason: string) => Effect.fail(new ImportUnmade({ reason }));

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
		readonly reclaimReader: (reader: ReaderId) => Effect.Effect<void>;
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

		const turns = yield* RcMap.make({
			lookup: (_key: string) => Semaphore.make(1),
		});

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

		const readerUsedBytes = (reader: ReaderId) =>
			Effect.all(
				[
					directoryBytes(privateDir("staging", reader)),
					directoryBytes(privateDir("originals", reader)),
					directoryBytes(privateDir("copies", reader)),
				],
				{ concurrency: 1 }
			).pipe(Effect.map(([a, b, c]) => a + b + c));

		const hostUsedBytes = Effect.all(
			[
				directoryBytes(privateDir("staging")),
				directoryBytes(privateDir("originals")),
				directoryBytes(privateDir("copies")),
			],
			{ concurrency: 1 }
		).pipe(Effect.map(([a, b, c]) => a + b + c));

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

				const recordText = yield* fs
					.readFileString(path.join(folder, "staged.json"))
					.pipe(Effect.option);

				const record = Option.flatMap(recordText, (json) =>
					Schema.decodeOption(StagedRecordJson)(json)
				);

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
		}).pipe(Effect.withSpan("PersonalImports.expireAbandoned"));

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
			const requestedSource = cleanField(request.source, MAX_META_FIELD);

			const metadataChanged =
				(requestedTitle !== null && requestedTitle !== held.preview.title) ||
				requestedByline !== held.preview.byline ||
				requestedSource !== held.preview.source;

			if (
				held.digest !== payloadDigest ||
				held.format !== request.format ||
				held.kind !== request.kind ||
				metadataChanged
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

		const stage = Effect.fn("PersonalImports.stage")(function* (
			request: StageImportRequest
		): Effect.fn.Return<StagedImport, StageImportError> {
			const payload = encoder.encode(request.text);

			if (payload.byteLength === 0) {
				return yield* new InvalidImport({
					reason: "nothing was provided to save",
				});
			}

			if (payload.byteLength > limits.maxImportBytes) {
				return yield* new ImportTooLarge({
					limit: limits.maxImportBytes,
					bytes: payload.byteLength,
				});
			}

			const retryKey = cleanField(request.retryKey, MAX_RETRY_KEY);
			const payloadDigest = `sha256:${yield* sha256Hex(payload)}`;
			const now = yield* Clock.currentTimeMillis;

			yield* expireReaderStaging(request.reader, now);

			if (retryKey !== null) {
				const reused = yield* reuseRetry(request, retryKey, payloadDigest);

				if (Option.isSome(reused)) {
					return reused.value;
				}
			}

			const title = cleanField(request.title, MAX_TITLE);
			const byline = cleanField(request.byline, MAX_META_FIELD);
			const language = cleanField(request.language, 32);
			const source = cleanField(request.source, MAX_META_FIELD);

			const document = buildDocument(request.format, request.text, {
				title,
				byline,
				language,
				source,
			});

			const marked = markDocument(document);

			if (marked.sentences.length === 0) {
				return yield* new InvalidImport({
					reason: "its text has no sentences to read",
				});
			}

			const readerUsed = yield* readerUsedBytes(request.reader);

			if (readerUsed + payload.byteLength > limits.maxReaderBytes) {
				return yield* new QuotaExceeded({
					scope: "reader",
					limit: limits.maxReaderBytes,
				});
			}

			const hostUsed = yield* hostUsedBytes;

			if (hostUsed + payload.byteLength > limits.maxHostBytes) {
				return yield* new QuotaExceeded({
					scope: "host",
					limit: limits.maxHostBytes,
				});
			}

			const work = yield* randomWorkId;
			const uploadId = yield* randomUploadId;

			const resolvedTitle =
				title ?? document.title ?? marked.sections[0]?.title ?? "Untitled";

			const preview: ImportPreview = {
				title: resolvedTitle.slice(0, MAX_TITLE),
				byline,
				source,
				excerpt: excerptOf(marked),
				language,
				format: request.format,
				kind: request.kind,
				sections: marked.sections.length,
				sentences: marked.sentences.length,
			};

			const stagingDir = privateDir("staging", request.reader, uploadId);

			yield* fs
				.makeDirectory(stagingDir, { recursive: true })
				.pipe(
					Effect.mapError(
						(error) => new ImportUnmade({ reason: error.message })
					)
				);

			yield* fs
				.writeFile(path.join(stagingDir, "source"), payload)
				.pipe(
					Effect.mapError(
						(error) => new ImportUnmade({ reason: error.message })
					)
				);

			const recordJson = yield* Schema.encodeEffect(StagedRecordJson)({
				uploadId,
				reader: request.reader,
				work,
				format: request.format,
				kind: request.kind,
				bytes: payload.byteLength,
				digest: payloadDigest,
				title: resolvedTitle,
				byline,
				language,
				source,
				retryKey,
				preview,
				createdAt: now,
				expiresAt: now + limits.stagingTtlMs,
			}).pipe(
				Effect.mapError((error) => new ImportUnmade({ reason: error.message }))
			);

			yield* writeJson(path.join(stagingDir, "staged.json"), recordJson);

			if (retryKey !== null) {
				const retryJson = yield* Schema.encodeEffect(RetryRecordJson)({
					uploadId,
					work,
					digest: payloadDigest,
					format: request.format,
					kind: request.kind,
					bytes: payload.byteLength,
					preview,
				}).pipe(
					Effect.mapError(
						(error) => new ImportUnmade({ reason: error.message })
					)
				);

				yield* writeJson(
					yield* retryPathOf(request.reader, retryKey),
					retryJson
				);
			}

			return {
				uploadId,
				work,
				importId: importOf(request.reader, work),
				format: request.format,
				kind: request.kind,
				bytes: payload.byteLength,
				digest: payloadDigest,
				preview,
			};
		});

		const prepare = Effect.fn("PersonalImports.prepare")(function* (
			request: PrepareImportRequest
		): Effect.fn.Return<PreparedImport, ImportUnmade> {
			return yield* inTurn(request.importId)(
				Effect.gen(function* () {
					if ((yield* Ref.get(cancelled)).has(request.importId)) {
						return yield* unmade("import was removed before preparation");
					}

					const stagingDir = privateDir(
						"staging",
						request.reader,
						request.uploadId
					);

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
						Effect.mapError(
							(error) => new ImportUnmade({ reason: error.message })
						)
					);

					if (
						record.reader !== request.reader ||
						record.work !== request.work ||
						record.uploadId !== request.uploadId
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

					const actualDigest = `sha256:${yield* sha256Hex(sourceBytes)}`;

					if (
						sourceBytes.byteLength !== request.bytes ||
						actualDigest !== request.digest
					) {
						return yield* unmade("staged source failed digest verification");
					}

					const sourceText = new TextDecoder("utf-8", { fatal: true }).decode(
						sourceBytes
					);

					const document = buildDocument(request.format, sourceText, {
						title: record.title,
						byline: record.byline,
						language: record.language,
						source: record.source,
					});

					const marked = markDocument(document);

					if (marked.sentences.length === 0) {
						return yield* unmade("its text has no sentences to read");
					}

					const revisionInput = [
						`v1:${request.format}`,
						...marked.sentences.map(
							(sentence) => `${sentence.key}\0${sentence.text}`
						),
					].join("\n");

					const revision = `rev-${(yield* sha256Hex(encoder.encode(revisionInput))).slice(0, 16)}`;

					const now = yield* Clock.currentTimeMillis;

					const originalDir = privateDir(
						"originals",
						request.reader,
						request.work
					);

					yield* fs
						.makeDirectory(originalDir, { recursive: true })
						.pipe(
							Effect.mapError(
								(error) => new ImportUnmade({ reason: error.message })
							)
						);

					yield* fs
						.writeFile(
							path.join(originalDir, `source.${extensionOf(request.format)}`),
							sourceBytes
						)
						.pipe(
							Effect.mapError(
								(error) => new ImportUnmade({ reason: error.message })
							)
						);

					const originalJson = yield* Schema.encodeEffect(OriginalRecordJson)({
						format: request.format,
						kind: request.kind,
						bytes: sourceBytes.byteLength,
						digest: actualDigest,
						createdAt: record.createdAt,
					}).pipe(
						Effect.mapError(
							(error) => new ImportUnmade({ reason: error.message })
						)
					);

					yield* writeJson(
						path.join(originalDir, "original.json"),
						originalJson
					);

					const copyDir = privateDir("copies", request.reader, request.work);
					const buildDir = path.join(copyDir, ".staging");

					yield* removeQuietly(buildDir);
					yield* fs
						.makeDirectory(path.join(buildDir, "text"), { recursive: true })
						.pipe(
							Effect.mapError(
								(error) => new ImportUnmade({ reason: error.message })
							)
						);

					for (const [sectionPath, markup] of marked.markups) {
						const target = path.join(buildDir, "text", sectionPath);

						yield* fs
							.makeDirectory(path.dirname(target), { recursive: true })
							.pipe(
								Effect.mapError(
									(error) => new ImportUnmade({ reason: error.message })
								)
							);

						yield* fs
							.writeFileString(target, markup)
							.pipe(
								Effect.mapError(
									(error) => new ImportUnmade({ reason: error.message })
								)
							);
					}

					const sentencesJson = yield* Schema.encodeEffect(SentencesRecordJson)(
						{
							revision,
							sentences: [...marked.sentences],
						}
					).pipe(
						Effect.mapError(
							(error) => new ImportUnmade({ reason: error.message })
						)
					);

					yield* writeJson(
						path.join(buildDir, "sentences.json"),
						sentencesJson
					);

					const copyTextBytes = yield* directoryBytes(buildDir);
					const totalBytes = sourceBytes.byteLength + copyTextBytes;

					const metaJson = yield* Schema.encodeEffect(DisplayMetaJson)({
						work: request.work,
						title: record.preview.title,
						byline: record.byline,
						source: record.source,
						excerpt: record.preview.excerpt,
						language: record.language,
						format: request.format,
						kind: request.kind,
						revision,
						sections: marked.sections.length,
						sentences: marked.sentences.length,
						bytes: totalBytes,
						createdAt: record.createdAt,
						updatedAt: now,
					}).pipe(
						Effect.mapError(
							(error) => new ImportUnmade({ reason: error.message })
						)
					);

					yield* writeJson(path.join(buildDir, "meta.json"), metaJson);

					const contentsJson = yield* Schema.encodeEffect(ContentsJson)({
						audio: null,
						sections: [...marked.sections],
						chapters: [],
						cover: null,
						pictures: [],
						headings: [],
						assets: [...marked.assets],
						synced: true,
					}).pipe(
						Effect.mapError(
							(error) => new ImportUnmade({ reason: error.message })
						)
					);

					yield* writeJson(path.join(buildDir, "contents.json"), contentsJson);

					const liveText = path.join(copyDir, "text");

					yield* removeQuietly(liveText);
					yield* fs
						.rename(path.join(buildDir, "text"), liveText)
						.pipe(
							Effect.mapError(
								(error) => new ImportUnmade({ reason: error.message })
							)
						);

					for (const name of ["sentences.json", "meta.json", "contents.json"]) {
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
						bytes: totalBytes,
					};
				})
			);
		});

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

		const reclaimReader = Effect.fn("PersonalImports.reclaimReader")(function* (
			reader: ReaderId
		) {
			yield* removeQuietly(privateDir("copies", reader));
			yield* removeQuietly(privateDir("originals", reader));
			yield* removeQuietly(privateDir("staging", reader));
			yield* removeQuietly(privateDir("retries", reader));
		});

		return {
			stage,
			prepare,
			reclaim,
			reclaimReader,
			expireAbandoned,
		};
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
