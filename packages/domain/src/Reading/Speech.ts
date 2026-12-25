import { Schema } from "effect";

import { ReaderId } from "../Reader.id.ts";
import { Timeline } from "./Copy.ts";
import { Sentence } from "./Sentence.ts";

export const SpeechWorkId = Schema.String.check(
	Schema.isPattern(/^w-p?[0-9a-f]{12}$/u)
).pipe(Schema.brand("SpeechWorkId"));

export type SpeechWorkId = typeof SpeechWorkId.Type;

export const SpeechVersion = Schema.String.check(
	Schema.isPattern(/^[0-9a-f]{16}$/u)
).pipe(Schema.brand("SpeechVersion"));

export type SpeechVersion = typeof SpeechVersion.Type;

export const SPEECH_AUDIO = "voice.m4a";

export const SPEECH_TIMELINE = "timeline.json";

export const SpeechFile = Schema.Literals([SPEECH_AUDIO, SPEECH_TIMELINE]);

export type SpeechFile = typeof SpeechFile.Type;

export const SPEECH_PLAN = "plan.json";

export const passageAudio = (passage: number): string => `${passage}.m4a`;

export const passageTimeline = (passage: number): string => `${passage}.json`;

export const PassageFile = Schema.String.check(
	Schema.isPattern(/^(?:plan\.json|(?:0|[1-9]\d{0,5})\.(?:m4a|json))$/u)
).pipe(Schema.brand("PassageFile"));

export type PassageFile = typeof PassageFile.Type;

export const SpeechPlan = Schema.Struct({
	maker: Schema.String,
	passages: Schema.Array(
		Schema.Struct({
			sentences: Schema.Array(Sentence),
			spoken: Schema.Boolean,
		})
	),
});

export type SpeechPlan = typeof SpeechPlan.Type;

export const SpeechPassage = Schema.Struct({
	seconds: Schema.Finite,
	timeline: Timeline,
});

export type SpeechPassage = typeof SpeechPassage.Type;

export const SpeechMaking = Schema.Struct({
	version: SpeechVersion,
	made: Schema.Array(Schema.Int),
});

export type SpeechMaking = typeof SpeechMaking.Type;

export const SpeechState = Schema.Literals([
	"none",
	"queued",
	"running",
	"ready",
	"failed",
]);

export type SpeechState = typeof SpeechState.Type;

export const SpeechStatus = Schema.Struct({
	state: SpeechState,
	done: Schema.Int,
	total: Schema.Int,
	version: Schema.NullOr(SpeechVersion),
	reason: Schema.NullOr(Schema.String),
	making: Schema.optionalKey(SpeechMaking),
});

export type SpeechStatus = typeof SpeechStatus.Type;

export const SpeechRequest = Schema.Struct({
	reader: ReaderId,
	work: SpeechWorkId,
});

export type SpeechRequest = typeof SpeechRequest.Type;

export const speechFolder = (reader: ReaderId, work: SpeechWorkId): string =>
	`.private/speech/${reader}/${work}`;

export const speechMakingFolder = (version: SpeechVersion): string =>
	`.private/speech/.making/${version}`;
