import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { ReadingId } from "./Reading.id.ts";

export class ReadingCleared extends Domain.Event("ReadingCleared", {
	at: Schema.Int,
}) {}

export class ClearReading extends Domain.Command("ClearReading", {
	input: { reading: ReadingId, at: Schema.Int },
	events: [ReadingCleared],
}) {}
