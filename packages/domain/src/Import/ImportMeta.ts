import { Schema } from "effect";

import { ReaderId } from "../Reader.id.ts";
import {
	ImportFormat,
	ImportId,
	ImportKind,
	PersonalWorkId,
} from "./Import.id.ts";

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export const MAX_PDF_BYTES = 20 * 1024 * 1024;

export const MAX_PDF_PAGES = 300;

export const MAX_READER_PRIVATE_BYTES = 500 * 1024 * 1024;

export const MAX_HOST_PRIVATE_BYTES = 5 * 1024 * 1024 * 1024;

export const MAX_IMPORT_IMAGES = 24;

export const MAX_IMPORT_IMAGE_BYTES = 3 * 1024 * 1024;

export const MAX_IMPORT_IMAGES_BYTES = 8 * 1024 * 1024;

export const MAX_SOURCE_LENGTH = 2048;

export const ImportImage = Schema.Struct({
	path: Schema.String.check(
		Schema.isPattern(/^images\/[1-9]\d?\.(?:jpg|png|gif|webp)$/u)
	),
	base64: Schema.String,
});

export type ImportImage = typeof ImportImage.Type;

export const ImportPreview = Schema.Struct({
	title: Schema.String,
	byline: Schema.NullOr(Schema.String),
	source: Schema.NullOr(Schema.String),
	excerpt: Schema.String,
	language: Schema.NullOr(Schema.String),
	format: ImportFormat,
	kind: ImportKind,
	sections: Schema.Int,
	sentences: Schema.Int,
	images: Schema.optionalKey(Schema.Int),
	missingImages: Schema.optionalKey(Schema.Int),
	pages: Schema.optionalKey(Schema.Int),
});

export type ImportPreview = typeof ImportPreview.Type;

export const ImportDisplayMeta = Schema.Struct({
	work: PersonalWorkId,
	title: Schema.String,
	byline: Schema.NullOr(Schema.String),
	source: Schema.NullOr(Schema.String),
	excerpt: Schema.String,
	language: Schema.NullOr(Schema.String),
	format: ImportFormat,
	kind: ImportKind,
	revision: Schema.String,
	sections: Schema.Int,
	sentences: Schema.Int,
	bytes: Schema.Int,
	hasCover: Schema.optionalKey(Schema.Boolean),
	createdAt: Schema.Int,
	updatedAt: Schema.Int,
});

export type ImportDisplayMeta = typeof ImportDisplayMeta.Type;

export const StageImportRequest = Schema.Struct({
	reader: ReaderId,
	format: ImportFormat,
	kind: ImportKind,
	text: Schema.String,
	title: Schema.NullOr(Schema.String),
	byline: Schema.NullOr(Schema.String),
	language: Schema.NullOr(Schema.String),
	source: Schema.NullOr(Schema.String),
	retryKey: Schema.NullOr(Schema.String),
	images: Schema.optionalKey(Schema.Array(ImportImage)),
	missingImages: Schema.optionalKey(Schema.Int),
	file: Schema.optionalKey(Schema.String),
});

export type StageImportRequest = typeof StageImportRequest.Type;

export const StagedImport = Schema.Struct({
	uploadId: Schema.String,
	work: PersonalWorkId,
	importId: ImportId,
	format: ImportFormat,
	kind: ImportKind,
	bytes: Schema.Int,
	digest: Schema.String,
	preview: ImportPreview,
});

export type StagedImport = typeof StagedImport.Type;
