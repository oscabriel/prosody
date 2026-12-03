import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { WorkId } from "../Library/Work.id.ts";

export class CopyMade extends Domain.Event("CopyMade", {
	chapters: Schema.Int,
}) {}

export class RecordCopy extends Domain.Command("RecordCopy", {
	input: { work: WorkId, attempt: Schema.Int, chapters: Schema.Int },
	events: [CopyMade],
}) {}
