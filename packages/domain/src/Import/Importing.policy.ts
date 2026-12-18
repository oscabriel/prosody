import * as Domain from "@alchemy.run/domain";
import { Effect, Match } from "effect";

import { ClearReading } from "../Reading/ClearReading.command.ts";
import { Reading } from "../Reading/Reading.aggregate.ts";
import { readerOfImport, readingOfImport, workOfImport } from "./Import.id.ts";
import { Importer } from "./Importer.external.ts";
import { PersonalImport } from "./PersonalImport.aggregate.ts";
import { ImportRemoved } from "./RemoveImport.command.ts";
import { ImportStarted } from "./SaveImport.command.ts";

export class Importing extends Domain.Policy(
	"Importing",
	{ from: PersonalImport, on: [ImportStarted, ImportRemoved] },
	{
		description:
			"Sends personal imports to the press to prepare, and clears reading state and files on removal.",
	}
) {}

export const ImportingLive = Importing.toLayer(
	Effect.gen(function* () {
		const importer = yield* Importer;
		const imports = yield* PersonalImport;
		const readings = yield* Reading;

		return Effect.fn("Importing")(function* ({ source, event }) {
			yield* Match.valueTags(event, {
				ImportStarted: (started) =>
					importer.prepare({
						importId: source.id,
						reader: readerOfImport(source.id),
						work: workOfImport(source.id),
						uploadId: started.uploadId,
						format: started.format,
						kind: started.kind,
						attempt: started.attempt,
						bytes: started.bytes,
						digest: started.digest,
					}),
				ImportRemoved: (removed) =>
					Effect.gen(function* () {
						const state = yield* imports.get(source.id);

						yield* readings.send(
							new ClearReading({
								reading: readingOfImport(source.id),
								at: removed.at,
							})
						);

						yield* importer.reclaim({
							importId: source.id,
							reader: readerOfImport(source.id),
							work: workOfImport(source.id),
							uploadId: state.uploadId,
						});
					}),
			});
		});
	})
);
