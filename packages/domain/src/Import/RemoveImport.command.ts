import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { Forbidden, Session } from "../Session.middleware.ts";
import { ImportId } from "./Import.id.ts";

export class ImportRemoved extends Domain.Event("ImportRemoved", {
	at: Schema.Int,
	device: Schema.String,
}) {}

export class NotImported extends Domain.Rejection(
	"NotImported",
	{},
	{ httpApiStatus: 404 }
) {}

export class RemoveImport extends Domain.Command("RemoveImport", {
	middleware: [Session],
	input: {
		importId: ImportId,
		at: Schema.Int,
	},
	events: [ImportRemoved],
	rejects: [Forbidden, NotImported],
}) {}
