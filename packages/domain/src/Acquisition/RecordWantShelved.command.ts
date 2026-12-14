import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { WorkId } from "../Library/Work.id.ts";
import { WantedKind } from "./WantedFormat.ts";

export class WantShelved extends Domain.Event("WantShelved", {
	kinds: Schema.Array(WantedKind),
	holder: Schema.NullOr(WorkId),
}) {}

export class RecordWantShelved extends Domain.Command("RecordWantShelved", {
	input: {
		work: WorkId,
		kinds: Schema.Array(WantedKind),
		holder: Schema.NullOr(WorkId),
	},
	events: [WantShelved],
}) {}
