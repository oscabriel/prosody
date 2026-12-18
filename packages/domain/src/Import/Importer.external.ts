import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { ReaderId } from "../Reader.id.ts";
import {
	ImportFormat,
	ImportId,
	ImportKind,
	PersonalWorkId,
} from "./Import.id.ts";

export const PrepareImportRequest = Schema.Struct({
	importId: ImportId,
	reader: ReaderId,
	work: PersonalWorkId,
	uploadId: Schema.String,
	format: ImportFormat,
	kind: ImportKind,
	attempt: Schema.Int,
	bytes: Schema.Int,
	digest: Schema.String,
});

export type PrepareImportRequest = typeof PrepareImportRequest.Type;

export const ReclaimImportRequest = Schema.Struct({
	importId: ImportId,
	reader: ReaderId,
	work: PersonalWorkId,
	uploadId: Schema.NullOr(Schema.String),
});

export type ReclaimImportRequest = typeof ReclaimImportRequest.Type;

export class Importer extends Domain.ExternalSystem(
	"Importer",
	{
		prepare: { args: PrepareImportRequest.fields },
		reclaim: { args: ReclaimImportRequest.fields },
	},
	{
		description:
			"The press, which turns personal uploads into private reading copies and reclaims removed files.",
	}
) {}
