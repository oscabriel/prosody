import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { Work } from "../Library/Work.aggregate.ts";
import { Grab } from "./Grab.aggregate.ts";
import { PayloadShelved } from "./RecordShelved.command.ts";
import { RecordWantShelved } from "./RecordWantShelved.command.ts";
import { Want } from "./Want.aggregate.ts";
import { heldIn } from "./WantedFormat.ts";

export class Fulfilling extends Domain.Policy(
	"Fulfilling",
	{ from: Grab, on: [PayloadShelved] },
	{
		description:
			"Tells a want which edition its grab put on the shelf, and the work that holds it.",
	}
) {}

export const FulfillingLive = Fulfilling.toLayer(
	Effect.gen(function* () {
		const grabs = yield* Grab;
		const works = yield* Work;
		const wants = yield* Want;

		return Effect.fn("Fulfilling")(function* ({ source, event }) {
			const { work, release } = yield* grabs.get(source);

			if (work === null || release === null) {
				return;
			}

			const held =
				event.work === work ? [] : heldIn([yield* works.get(event.work)]);

			yield* wants.send(
				new RecordWantShelved({
					work,
					kinds: [...held, release.kind],
					holder: event.work === work ? null : event.work,
				})
			);
		});
	})
);
