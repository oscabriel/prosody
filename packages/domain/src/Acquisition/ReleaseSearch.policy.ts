import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { Indexer } from "./Indexer.external.ts";
import { OfferReleases } from "./OfferReleases.command.ts";
import { RecordSearchFailed } from "./RecordSearchFailed.command.ts";
import { Want } from "./Want.aggregate.ts";
import { SearchStarted } from "./WantBook.command.ts";

export class ReleaseSearch extends Domain.Policy(
	"ReleaseSearch",
	{ from: Want, on: [SearchStarted] },
	{ description: "Searches the Indexer for each wanted book." }
) {}

export const ReleaseSearchLive = ReleaseSearch.toLayer(
	Effect.gen(function* () {
		const indexer = yield* Indexer;
		const wants = yield* Want;

		return Effect.fn("ReleaseSearch")(function* ({ source, event }) {
			const { isWanted, title, author } = yield* wants.get(source);

			if (!isWanted) {
				return;
			}

			const answer = yield* indexer.search({ title, author }).pipe(
				Effect.map(
					({ releases }) =>
						new OfferReleases({
							work: source.id,
							search: event.search,
							releases,
						})
				),
				Effect.catchTag("IndexerFailed", ({ reason }) =>
					Effect.succeed(
						new RecordSearchFailed({
							work: source.id,
							search: event.search,
							reason,
						})
					)
				)
			);

			yield* wants.send(answer);
		});
	})
);
