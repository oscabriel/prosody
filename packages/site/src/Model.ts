import { UiSchema } from "@effect/ui";
import { Schema } from "effect";

import { AppRoute } from "./Route.ts";

export const Listening = Schema.Struct({
	isPlaying: Schema.Boolean,
	time: Schema.Finite,
	sentence: Schema.NullOr(Schema.Int),
});

export type Listening = typeof Listening.Type;

export const QUIET: Listening = { isPlaying: false, time: 0, sentence: null };

export const SiteProps = Schema.Struct({ route: AppRoute });

export type SiteProps = typeof SiteProps.Type;

export const SiteModel = Schema.Struct({
	route: AppRoute,
	listening: Listening,
});

export type SiteModel = typeof SiteModel.Type;

export const SiteMessage = UiSchema.TaggedEnum({
	ChangedRoute: { route: AppRoute },
	ClickedPlay: {},
	ClickedSentence: { index: Schema.Int },
	Played: {},
	Paused: {},
	Ticked: { time: Schema.Finite },
});

export type SiteMessage = typeof SiteMessage.Type;
