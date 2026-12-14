import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { EditionShelved } from "../Library/ShelveEdition.command.ts";
import { Work } from "../Library/Work.aggregate.ts";
import { RecordWantShelved } from "./RecordWantShelved.command.ts";
import { Want } from "./Want.aggregate.ts";

export class Arriving extends Domain.Policy(
	"Arriving",
	{ from: Work, on: [EditionShelved] },
	{
		description:
			"Tells a want when its work gains a text or audio edition, however it came.",
	}
) {}

export const ArrivingLive = Arriving.toLayer(
	Effect.gen(function* () {
		const wants = yield* Want;

		return Effect.fn("Arriving")(function* ({ source, event }) {
			if (event.kind === "pages") {
				return;
			}

			yield* wants.send(
				new RecordWantShelved({
					work: source.id,
					kinds: [event.kind],
					holder: null,
				})
			);
		});
	})
);
