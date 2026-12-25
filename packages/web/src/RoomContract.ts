import { WorkId } from "@prosody/domain/Library/Work.id";
import { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { KeptPlace, PlaceAt, Sentence } from "@prosody/domain/Reading/Sentence";
import type { PlaceAt as PlaceAtType } from "@prosody/domain/Reading/Sentence";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";

import { Appearance } from "./Appearance.ts";
import {
	AudioStatus,
	Book,
	ConfirmAction,
	Move,
	PageLanding,
	PlaceState,
	RoomKey,
	RoomPanel,
	SearchHit,
	Section,
	UnsyncedMode,
} from "./Model.ts";
import { roomSpeechField, SpeechMessages } from "./SpeechModel.ts";

export { Book, Section } from "./Model.ts";

export type Spot = Pick<PlaceAtType, "sentence" | "time" | "page">;

export const RoomProps = Schema.Struct({ work: WorkId });

export type RoomProps = typeof RoomProps.Type;

export const Room = Schema.Struct({
	work: WorkId,
	book: Book,
	sections: Schema.Record(Schema.String, Section),
	shown: Schema.Int,
	sentence: Schema.Option(Sentence),
	knowsPlace: Schema.Boolean,
	knownPlace: Schema.Option(PlaceAt),
	hasOpened: Schema.Boolean,
	time: Schema.Finite,
	restoredTime: Schema.Option(Schema.Finite).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	startingListen: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	hasListened: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	isPlaying: Schema.Boolean,
	unsyncedMode: UnsyncedMode.pipe(
		Schema.withConstructorDefault(Effect.succeed<UnsyncedMode>("text"))
	),
	isSwitching: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	isSyncCueHidden: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	rate: Schema.Finite,
	kept: Schema.Option(PlaceAt),
	isKeptHere: Schema.Boolean,
	elsewhere: Schema.Option(KeptPlace),
	isFollowing: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(true))
	),
	chromeHidden: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	openPanel: Schema.Option(RoomPanel).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	originalPage: Schema.Int.pipe(
		Schema.withConstructorDefault(Effect.succeed(1))
	),
	returnToPlayerSheet: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	returnChapter: Schema.Option(Schema.Int).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	sleepEndsAt: Schema.Option(Schema.Finite).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	sleepEndOfChapter: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	scrubbingTime: Schema.Option(Schema.Finite).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	sleepMinutes: Schema.Option(Schema.Int).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	sleepLeft: Schema.Option(Schema.Int).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	pausedAt: Schema.Option(Schema.Finite).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	audioStatus: AudioStatus.pipe(
		Schema.withConstructorDefault(Effect.succeed("idle"))
	),
	audioEnded: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	pageIndex: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	pageCount: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(1))),
	landAt: PageLanding.pipe(
		Schema.withConstructorDefault(Effect.succeed<PageLanding>("marked"))
	),
	found: Schema.Option(Sentence).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	searchQuery: Schema.String.pipe(
		Schema.withConstructorDefault(Effect.succeed(""))
	),
	searchHits: Schema.Array(SearchHit).pipe(
		Schema.withConstructorDefault(Effect.succeed([]))
	),
	isSearching: Schema.Boolean.pipe(
		Schema.withConstructorDefault(Effect.succeed(false))
	),
	keepBytes: Schema.Option(Schema.Int).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	confirm: Schema.Option(ConfirmAction).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	speech: roomSpeechField,
});

export type Room = typeof Room.Type;

export const ListenMessages = {
	Played: { at: Schema.Int },
	Paused: { time: Schema.Finite, at: Schema.Int },
	Ticked: { time: Schema.Finite, at: Schema.Int },
	AudioWaiting: {},
	AudioReady: {},
	AudioFailed: { reason: Schema.String },
	AudioEnded: {},
	PressedMediaChapter: { by: Schema.Int },
} as const;

export const ScrubMessages = {
	ScrubbedAudio: { time: Schema.Finite },
	CommittedScrub: { time: Schema.Finite, at: Schema.Int },
} as const;

export const ReadMessages = {
	PressedSentence: { id: Schema.String, at: Schema.Int },
	ReadTo: {
		id: Schema.String,
		at: Schema.Int,
		byHand: Schema.optionalKey(Schema.Boolean),
	},
} as const;

export const PaginateMessages = {
	...ReadMessages,
	MeasuredPages: { count: Schema.Int, page: Schema.Int },
	CountedPages: { count: Schema.Int },
	TurnedTextPage: { by: Schema.Int },
	ToggledChrome: {},
	ResumedFollow: {},
} as const;

export const LeafMessages = {
	TurnedPage: { index: Schema.Int },
	ToggledChrome: {},
	ShowedPage: { index: Schema.Int, at: Schema.Int },
} as const;

export const FlickMessages = {
	ClosedPanels: {},
} as const;

export const RoomSubscriptionMessages = {
	PressedRoomKey: { key: RoomKey },
	SetChromeHidden: { hidden: Schema.Boolean },
	YieldedFollow: {},
	ResumedFollow: {},
	PageHidden: { at: Schema.Int, time: Schema.optionalKey(Schema.Finite) },
	PageVisible: { at: Schema.Int },
	SleepTimerTicked: { now: Schema.Finite },
	SleepTimerFired: {},
} as const;

export const CopyMessages = {
	OpenedCopy: { work: WorkId, contents: Contents, timeline: Timeline },
	FoundUnmade: { work: WorkId },
	FailedOpenCopy: { work: WorkId, reason: Schema.String },
	FetchedSection: {
		work: WorkId,
		path: Schema.String,
		html: Schema.String,
	},
	FailedFetchSection: {
		work: WorkId,
		path: Schema.String,
		reason: Schema.String,
	},
	FetchedSections: {
		work: WorkId,
		sections: Schema.Record(Schema.String, Schema.String),
	},
} as const;

export const RoomMessage = UiSchema.TaggedEnum({
	...ListenMessages,
	...ScrubMessages,
	...PaginateMessages,
	...LeafMessages,
	...FlickMessages,
	...RoomSubscriptionMessages,
	...CopyMessages,
	...SpeechMessages,
	Seated: {},
	ShowedOriginal: { page: Schema.Int },
	SwitchedUnsyncedMode: { mode: UnsyncedMode },
	LeftAudio: { time: Schema.Finite, at: Schema.Int },
	ClickedSwitchToSynced: {},
	DismissedSyncCue: {},
	CheckedCopy: {},
	ChangedHub: {},
	ReceivedPlace: {
		work: WorkId,
		state: Schema.Option(PlaceState),
		cursor: Schema.Finite,
	},
	FailedWatchPlace: { reason: Schema.String },
	WaitedForPlace: { work: WorkId },
	Stamped: { work: WorkId, move: Move, at: Schema.Int },
	ClickedChapter: { index: Schema.Int },
	ClickedSkip: { seconds: Schema.Finite },
	ClickedPlay: {},
	ClickedPause: {},
	ClickedElsewhere: {},
	ClickedRealign: {},
	ClickedFinish: {},
	ClickedSetAside: {},
	DismissedEnd: {},
	DismissedElsewhere: {},
	ClickedOpenAgain: {},
	ClickedKeepCopy: {},
	ClickedStopCopy: {},
	MeasuredCopy: { work: WorkId, bytes: Schema.Int },
	ClickedRemoveCopy: {},
	OpenedPanel: { panel: RoomPanel, fromPlayerSheet: Schema.Boolean },
	SetSpeed: { rate: Schema.Finite },
	SetSleepTimer: {
		minutes: Schema.Option(Schema.Int),
		endOfChapter: Schema.Boolean,
	},
	ChangedSearch: { query: Schema.String },
	ClickedSearchResult: { sentence: Sentence },
	ClickedBackToPlaying: {},
	ClickedReturnChapter: {},
	JumpedToPage: { page: Schema.Int },
	ChangedAppearance: { appearance: Appearance },
	ResetAppearance: {},
	RequestedConfirm: { action: ConfirmAction },
	ConfirmedAction: {},
	CancelledConfirm: {},
});

export type RoomMessage = typeof RoomMessage.Type;
