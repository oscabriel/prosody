import * as Domain from "@alchemy.run/domain";
import { Effect } from "effect";

import { Want } from "../Acquisition/Want.aggregate.ts";
import { BookWanted } from "../Acquisition/WantBook.command.ts";
import { CatalogueWork } from "./CatalogueWork.command.ts";
import { Metadata } from "./Metadata.external.ts";
import { Work } from "./Work.aggregate.ts";

export class Cataloguing extends Domain.Policy(
	"Cataloguing",
	{ from: Want, on: [BookWanted] },
	{
		description:
			"Catalogues each want and looks up details when both names are given.",
	}
) {}

export const CataloguingLive = Cataloguing.toLayer(
	Effect.gen(function* () {
		const metadata = yield* Metadata;
		const works = yield* Work;

		const describedOf = Effect.fn("Cataloguing.described")(function* (
			title: string,
			author: string
		) {
			if (title === "" || author === "") {
				return { title, author, description: null };
			}

			return yield* metadata.describe({ title, author });
		});

		return Effect.fn("Cataloguing")(function* ({ source, event }) {
			const { title, author, description } = yield* describedOf(
				event.title,
				event.author
			);

			yield* works.send(
				new CatalogueWork({
					work: source.id,
					title,
					author,
					shelfmark: null,
					description,
				})
			);
		});
	})
);
