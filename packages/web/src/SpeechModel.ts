import { WorkId } from "@prosody/domain/Library/Work.id";
import { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import {
	SpeechPlan,
	SpeechStatus,
	SpeechVersion,
} from "@prosody/domain/Reading/Speech";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";

const PassagePlan = SpeechPlan.fields.passages;

const LoadedPassage = Schema.Struct({
	url: Schema.String,
	seconds: Schema.Finite,
	timeline: Timeline,
});

export const Passages = Schema.Struct({
	version: SpeechVersion,
	made: Schema.Array(Schema.Int),
	plan: PassagePlan,
	loaded: Schema.Record(Schema.String, LoadedPassage),
});

export type Passages = typeof Passages.Type;

export const SpeechPhase = UiSchema.TaggedEnum({
	Unchecked: {},
	Checking: {},
	Unreachable: {},
	Unavailable: {},
	Silent: {},
	Asking: {},
	Making: {
		done: Schema.Int,
		total: Schema.Int,
		passages: Schema.Option(Passages),
	},
	Underway: {
		done: Schema.Int,
		total: Schema.Int,
		passages: Passages,
		track: Schema.Int,
		isFinished: Schema.Boolean,
		whole: Schema.Option(Timeline),
	},
	Cancelling: {},
	Fetching: { version: SpeechVersion },
	Held: { version: SpeechVersion, timeline: Timeline },
	Voiced: { version: SpeechVersion, isRemoving: Schema.Boolean },
	Spare: { isMaking: Schema.Boolean, isRemoving: Schema.Boolean },
	Failed: { message: Schema.String, detail: Schema.String },
});

export type SpeechPhase = typeof SpeechPhase.Type;

export const SpeechCue = Schema.Literals(["none", "starting", "ready"]);

export type SpeechCue = typeof SpeechCue.Type;

export const SpeechKeeping = UiSchema.TaggedEnum({
	Idle: {},
	AfterText: {},
	Keeping: { held: Schema.Int, drops: Schema.Int },
	Failed: { reason: Schema.String },
});

export type SpeechKeeping = typeof SpeechKeeping.Type;

export const KEEPING: SpeechKeeping = SpeechKeeping.Keeping({
	held: 0,
	drops: 0,
});

export const OpenText = Schema.Struct({
	contents: Contents,
	sections: Schema.Record(Schema.String, Schema.String),
});

export type OpenText = typeof OpenText.Type;

export const RoomSpeech = Schema.Struct({
	phase: SpeechPhase,
	turn: Schema.Int,
	wantsPlay: Schema.Boolean,
	isCheckDue: Schema.Boolean,
	isAdvancing: Schema.Boolean,
	cue: SpeechCue,
	keptVersion: Schema.Option(SpeechVersion),
	isSourceKept: Schema.Boolean,
	keeping: SpeechKeeping,
});

export type RoomSpeech = typeof RoomSpeech.Type;

export const NO_SPEECH: RoomSpeech = RoomSpeech.make({
	phase: SpeechPhase.Unchecked(),
	turn: 0,
	wantsPlay: false,
	isCheckDue: false,
	isAdvancing: false,
	cue: "none",
	keptVersion: Option.none(),
	isSourceKept: false,
	keeping: SpeechKeeping.Idle(),
});

export const roomSpeechField = RoomSpeech.pipe(
	Schema.withConstructorDefault(Effect.succeed(NO_SPEECH))
);

const reply = { work: WorkId, turn: Schema.Int };

export const SpeechMessages = {
	ReceivedSpeech: { ...reply, status: SpeechStatus },
	MissedSpeech: {
		...reply,
		reason: Schema.String,
		isRefused: Schema.Boolean,
	},
	FetchedSpeech: {
		...reply,
		version: SpeechVersion,
		text: OpenText,
		timeline: Timeline,
		keptVersion: Schema.Option(SpeechVersion),
		isPartlyKept: Schema.Boolean,
		seen: Schema.Option(Schema.String),
		isHidden: Schema.Boolean,
	},
	FetchedPlan: {
		work: WorkId,
		version: SpeechVersion,
		plan: PassagePlan,
		text: OpenText,
	},
	FetchedPassage: {
		work: WorkId,
		version: SpeechVersion,
		passage: Schema.Int,
		...LoadedPassage.fields,
		isHidden: Schema.Boolean,
	},
	SavedSpeech: { work: WorkId, version: SpeechVersion },
	InterruptedSaveSpeech: {
		work: WorkId,
		version: SpeechVersion,
		held: Schema.Int,
	},
	FailedSaveSpeech: {
		work: WorkId,
		version: SpeechVersion,
		reason: Schema.String,
	},
	ClickedCancelSpeech: {},
	ClickedRetrySpeech: {},
	DismissedSpeech: {},
	ClickedHearSpeech: {},
	ClickedStopKeepSpeech: {},
} as const;
