import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { AppRoute } from "./Route.ts";

export const PlaybackStatus = Schema.Literals([
	"idle",
	"loading",
	"playing",
	"paused",
	"ended",
	"error",
]);

export type PlaybackStatus = typeof PlaybackStatus.Type;

export const Listening = Schema.Struct({
	status: PlaybackStatus,
	time: Schema.Finite,
	sentence: Schema.NullOr(Schema.Int),
});

export type Listening = typeof Listening.Type;

export const QUIET: Listening = {
	status: "idle",
	time: 0,
	sentence: 0,
};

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
	SteppedSentence: { delta: Schema.Int },
	Scrubbed: { time: Schema.Finite },
	Buffering: {},
	Played: {},
	Paused: {},
	Ended: {},
	Failed: {},
	Ticked: { time: Schema.Finite },
});

export type SiteMessage = typeof SiteMessage.Type;
