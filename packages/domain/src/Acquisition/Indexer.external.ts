import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { Release } from "./Release.ts";
import { WantedFormat } from "./WantedFormat.ts";

export class IndexerFailed extends Domain.Rejection("IndexerFailed", {
	reason: Schema.String,
}) {}

export class Indexer extends Domain.ExternalSystem(
	"Indexer",
	{
		search: {
			args: {
				title: Schema.String,
				author: Schema.String,
				format: Schema.optionalKey(WantedFormat),
			},
			success: {
				releases: Schema.Array(Release),
				note: Schema.optionalKey(Schema.String),
			},
			error: IndexerFailed,
		},
	},
	{
		description:
			"Prowlarr, which searches the trackers and keeps their accounts.",
	}
) {}
