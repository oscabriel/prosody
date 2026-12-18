import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { ImportId } from "./Import.id.ts";

export class ImportFailed extends Domain.Event("ImportFailed", {
	reason: Schema.String,
	at: Schema.Int,
}) {}

export class RecordImportFailed extends Domain.Command("RecordImportFailed", {
	input: {
		importId: ImportId,
		attempt: Schema.Int,
		reason: Schema.String,
		at: Schema.Int,
	},
	events: [ImportFailed],
}) {}
