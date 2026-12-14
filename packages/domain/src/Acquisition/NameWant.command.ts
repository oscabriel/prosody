import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { WorkId } from "../Library/Work.id.ts";

export class WantNamed extends Domain.Event("WantNamed", {
	title: Schema.String,
	author: Schema.String,
}) {}

export class NameWant extends Domain.Command("NameWant", {
	input: { work: WorkId, title: Schema.String, author: Schema.String },
	events: [WantNamed],
}) {}
