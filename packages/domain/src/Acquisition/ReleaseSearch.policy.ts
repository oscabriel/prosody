import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { Work } from "../Library/Work.aggregate.ts";
import { Indexer } from "./Indexer.external.ts";
import { OfferReleases } from "./OfferReleases.command.ts";
import { RecordSearchFailed } from "./RecordSearchFailed.command.ts";
import { Want } from "./Want.aggregate.ts";
import { SearchStarted } from "./WantBook.command.ts";

export class ReleaseSearch extends Domain.Policy(
	"ReleaseSearch",
	{ from: Want, on: [SearchStarted] },
	{
		description:
			"Searches with the requested words first and the saved details on retries.",
	}
) {}

export const ReleaseSearchLive = ReleaseSearch.toLayer(
	Effect.gen(function* () {
		const indexer = yield* Indexer;
		const works = yield* Work;
		const wants = yield* Want;

		return Effect.fn("ReleaseSearch")(function* ({ source, event }) {
			const want = yield* wants.get(source);

			if (!want.isWanted || want.search !== event.search) {
				return;
			}

			const work =
				event.search === 1 || want.firstSearch > 1
					? null
					: yield* works.get(source.id);

			const { title, author } =
				work?.catalogued === true &&
				work.corrected !== false &&
				work.title.trim() !== "" &&
				work.author.trim() !== ""
					? work
					: want;

			const answer = yield* indexer.search({ title, author }).pipe(
				Effect.map(
					(found) =>
						new OfferReleases({
							work: source.id,
							search: event.search,
							...found,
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
