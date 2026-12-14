import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { Work } from "../Library/Work.aggregate.ts";
import { Indexer } from "./Indexer.external.ts";
import { OfferReleases } from "./OfferReleases.command.ts";
import { RecordSearchFailed } from "./RecordSearchFailed.command.ts";
import { RecordWantShelved } from "./RecordWantShelved.command.ts";
import { Want } from "./Want.aggregate.ts";
import { SearchStarted } from "./WantBook.command.ts";
import { heldIn, missingOf } from "./WantedFormat.ts";

export class ReleaseSearch extends Domain.Policy(
	"ReleaseSearch",
	{ from: Want, on: [SearchStarted] },
	{
		description:
			"Searches for the wanted editions still missing from the shelf, with the requested words first and the saved details on retries.",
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

			const work = yield* works.get(source.id);

			const holder =
				want.holder === null || want.holder === source.id
					? []
					: [yield* works.get(want.holder)];

			const held = heldIn([work, ...holder]);

			if (held.some((kind) => !want.shelved.includes(kind))) {
				yield* wants.send(
					new RecordWantShelved({ work: source.id, kinds: held, holder: null })
				);
			}

			const missing = missingOf(want.format, [...want.shelved, ...held]);

			if (missing.length === 0) {
				yield* wants.send(
					new OfferReleases({
						work: source.id,
						search: event.search,
						releases: [],
					})
				);

				return;
			}

			const { title, author } =
				event.search !== 1 &&
				want.firstSearch <= 1 &&
				work.catalogued &&
				work.corrected !== false &&
				work.title.trim() !== "" &&
				work.author.trim() !== ""
					? work
					: want;

			const [only] = missing;

			const asked =
				missing.length === 1 && only !== undefined
					? { title, author, format: only }
					: { title, author };

			const answer = yield* indexer.search(asked).pipe(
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
