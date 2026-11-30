import { Router } from "@effect/ui";
import { BrowserRouter, HtmlHydrate } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";

import { Site } from "./Main.ts";
import { AppRoute } from "./Route.ts";

const State = Schema.fromJsonString(
	Schema.Record(Schema.String, Schema.Unknown)
);

const Hydrated = Layer.unwrap(
	Effect.gen(function* () {
		const root = document.querySelector("#root");

		if (!(root instanceof HTMLElement)) {
			return yield* Effect.die("The page has no #root to hydrate");
		}

		const state = yield* Schema.decodeEffect(State)(
			document.querySelector("#state")?.textContent ?? "{}"
		);

		return HtmlHydrate.hydrate(Site, Router.props(AppRoute), root, state);
	})
).pipe(
	Layer.provide([
		BrowserRouter.layer({
			routes: AppRoute,
			scroll: true,
			focus: false,
			announce: false,
		}),
	])
);

Layer.launch(Hydrated).pipe(Effect.runFork);
