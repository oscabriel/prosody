import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { ImportId } from "./Import.id.ts";

export class ImportReady extends Domain.Event("ImportReady", {
	revision: Schema.String,
	sections: Schema.Int,
	sentences: Schema.Int,
	bytes: Schema.Int,
	at: Schema.Int,
}) {}

export class RecordImport extends Domain.Command("RecordImport", {
	input: {
		importId: ImportId,
		attempt: Schema.Int,
		revision: Schema.String,
		sections: Schema.Int,
		sentences: Schema.Int,
		bytes: Schema.Int,
		at: Schema.Int,
	},
	events: [ImportReady],
}) {}
