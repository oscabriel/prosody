import { Effect, Layer } from "effect";

import { PressImportClient, ReaderCleanup } from "../src/PressImporter.ts";

const UnaskedPress = Layer.succeed(
	PressImportClient,
	PressImportClient.of({
		stage: () => Effect.die("the press was asked to stage an import"),
		reclaimReader: () => Effect.die("the press was asked to clear a reader"),
	})
);

export const IdleCleanup = ReaderCleanup.layer.pipe(
	Layer.provide(UnaskedPress)
);
