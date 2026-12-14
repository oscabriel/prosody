import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { TitleCorrected } from "../Library/CorrectTitle.command.ts";
import { Work } from "../Library/Work.aggregate.ts";
import { NameWant } from "./NameWant.command.ts";
import { Want } from "./Want.aggregate.ts";

export class Naming extends Domain.Policy(
	"Naming",
	{ from: Work, on: [TitleCorrected] },
	{
		description:
			"Gives a wanted book the title and author it was corrected to.",
	}
) {}

export const NamingLive = Naming.toLayer(
	Effect.gen(function* () {
		const wants = yield* Want;

		return Effect.fn("Naming")(function* ({ source, event }) {
			yield* wants.send(
				new NameWant({
					work: source.id,
					title: event.title,
					author: event.author,
				})
			);
		});
	})
);
