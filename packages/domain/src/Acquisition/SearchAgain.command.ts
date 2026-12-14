import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { WorkId } from "../Library/Work.id.ts";
import { Forbidden, Session } from "../Session.middleware.ts";
import { FormatChanged, SearchStarted } from "./WantBook.command.ts";
import { WantedFormat } from "./WantedFormat.ts";
import { NotWanted } from "./WithdrawWant.command.ts";

export class SearchAgain extends Domain.Command("SearchAgain", {
	input: { work: WorkId, format: Schema.optionalKey(WantedFormat) },
	middleware: [Session],
	events: [FormatChanged, SearchStarted],
	rejects: [NotWanted, Forbidden],
}) {}
