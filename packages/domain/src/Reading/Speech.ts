import { Schema } from "effect";

import { ReaderId } from "../Reader.id.ts";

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
});

export type SpeechStatus = typeof SpeechStatus.Type;

export const SpeechRequest = Schema.Struct({
	reader: ReaderId,
	work: SpeechWorkId,
});

export type SpeechRequest = typeof SpeechRequest.Type;

export const speechFolder = (reader: ReaderId, work: SpeechWorkId): string =>
	`.private/speech/${reader}/${work}`;
