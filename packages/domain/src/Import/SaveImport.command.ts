import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { Forbidden, Session } from "../Session.middleware.ts";
import { ImportFormat, ImportId, ImportKind } from "./Import.id.ts";

export class ImportStarted extends Domain.Event("ImportStarted", {
	uploadId: Schema.String,
	format: ImportFormat,
	kind: ImportKind,
	bytes: Schema.Int,
	digest: Schema.String,
	attempt: Schema.Int,
	at: Schema.Int,
	device: Schema.String,
}) {}

export class ImportAlreadyRemoved extends Domain.Rejection(
	"ImportAlreadyRemoved",
	{},
	{ httpApiStatus: 409 }
) {}

export class ImportConflict extends Domain.Rejection(
	"ImportConflict",
	{},
	{ httpApiStatus: 409 }
) {}

export class SaveImport extends Domain.Command("SaveImport", {
	middleware: [Session],
	input: {
		importId: ImportId,
		uploadId: Schema.String,
		format: ImportFormat,
		kind: ImportKind,
		bytes: Schema.Int,
		digest: Schema.String,
		at: Schema.Int,
	},
	events: [ImportStarted],
	rejects: [Forbidden, ImportAlreadyRemoved, ImportConflict],
}) {}
