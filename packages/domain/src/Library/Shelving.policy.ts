import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { Grab } from "../Acquisition/Grab.aggregate.ts";
import { RecordNotShelved } from "../Acquisition/RecordNotShelved.command.ts";
import { PayloadArrived } from "../Acquisition/RecordPayloadArrived.command.ts";
import { Want } from "../Acquisition/Want.aggregate.ts";
import { ClaimShelfmark } from "./ClaimShelfmark.command.ts";
import { Metadata } from "./Metadata.external.ts";
import { shelfmarkOf } from "./Shelfmark.ts";
import { ShelfmarkClaim } from "./ShelfmarkClaim.aggregate.ts";
import { Stacks } from "./Stacks.external.ts";
import { Work } from "./Work.aggregate.ts";
import type { WorkId } from "./Work.id.ts";

export class Shelving extends Domain.Policy(
	"Shelving",
	{ from: Grab, on: [PayloadArrived] },
	{ description: "Shelves each payload that arrives, in its work's folder." }
) {}

export const ShelvingLive = Shelving.toLayer(
	Effect.gen(function* () {
		const stacks = yield* Stacks;
		const metadata = yield* Metadata;
		const grabs = yield* Grab;
		const works = yield* Work;
		const wants = yield* Want;
		const claims = yield* ShelfmarkClaim;

		const shelfmarkFor = Effect.fn(function* (work: WorkId) {
			const named = yield* works.get(work);

			if (named.shelfmark !== null) {
				return named.shelfmark;
			}

			if (named.title !== "" || named.author !== "") {
				return shelfmarkOf(named.author, named.title);
			}

			const { title, author } = yield* wants.get(work);

			if (!title.trim() || !author.trim()) {
				return null;
			}

			const described = yield* metadata.describe({ title, author });

			return shelfmarkOf(described.author, described.title);
		});

		return Effect.fn("Shelving")(function* ({ source, event }) {
			const { work, release } = yield* grabs.get(source);

			if (work === null || release === null) {
				return;
			}

			const shelfmark = yield* shelfmarkFor(work);

			if (
				shelfmark === null ||
				shelfmark.split("/").some((part) => part.trim() === "")
			) {
				yield* grabs.send(
					new RecordNotShelved({
						grab: source.id,
						reason: "Cannot shelve a book without both a title and an author.",
					})
				);

				return;
			}

			const owner = yield* claims
				.send(new ClaimShelfmark({ shelfmark, work }))
				.pipe(
					Effect.as(work),
					Effect.catchTag("ShelfmarkTaken", (taken) =>
						Effect.succeed(taken.work)
					)
				);

			yield* stacks.shelve({
				grab: source.id,
				work: owner,
				kind: release.kind,
				payload: event.payload,
				shelfmark,
			});
		});
	})
);
