import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { WorkId } from "../Library/Work.id.ts";
import { Forbidden, Session } from "../Session.middleware.ts";

export class BookWanted extends Domain.Event("BookWanted", {
	title: Schema.String,
	author: Schema.String,
}) {}

export class SearchStarted extends Domain.Event("SearchStarted", {
	search: Schema.Int,
}) {}

export class EmptySearch extends Domain.Rejection(
	"EmptySearch",
	{},
	{ httpApiStatus: 400 }
) {}

export class WantBook extends Domain.Command("WantBook", {
	input: {
		work: WorkId,
		title: Schema.String,
		author: Schema.String,
	},
	middleware: [Session],
	events: [BookWanted, SearchStarted],
	rejects: [EmptySearch, Forbidden],
}) {}
