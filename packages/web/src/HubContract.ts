import { PersonalWorkId } from "@prosody/domain/Import/Import.id";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { ReadingId } from "@prosody/domain/Reading/Reading.id";
import { PlaceAt } from "@prosody/domain/Reading/Sentence";
import { Schema } from "effect";
import { Component, UiSchema } from "effect/ui";

import { Appearance, ShelfLayout } from "./Appearance.ts";
import {
	AuthSession,
	AuthState,
	AuthUser,
	Copying,
	DeviceCopies,
	DeviceCopy,
	Flags,
	ImportMetaMap,
	ImportsState,
	Me,
	NightstandState,
	Places,
	ShelfState,
	Toast,
	ToastAction,
	WantedState,
} from "./Model.ts";
import { CommandIds, KeepPlaceOutcome } from "./Prosody.ts";
import { AppRoute } from "./Route.ts";

export const ToastOver = Schema.Literals([
	"nothing",
	"tabbar",
	"stage",
	"dock",
	"dock-pill",
	"footer",
	"footer-pill",
	"pages",
]);

export type ToastOver = typeof ToastOver.Type;

export const PanelBeside = Schema.Literals(["nothing", "sheet", "panel"]);

export type PanelBeside = typeof PanelBeside.Type;

export const RoomReport = Schema.Struct({
	isListening: Schema.Boolean,
	toastOver: ToastOver,
	panelBeside: PanelBeside,
});

export type RoomReport = typeof RoomReport.Type;

export const RoomAnswerKind = Schema.Literals([
	"opened",
	"remakeOk",
	"remakeFailed",
]);

export type RoomAnswerKind = typeof RoomAnswerKind.Type;

export const RoomAnswer = Schema.Struct({
	work: WorkId,
	kind: RoomAnswerKind,
	seq: Schema.Int,
});

export type RoomAnswer = typeof RoomAnswer.Type;

export const HubShared = Schema.Struct({
	session: Schema.String,
	route: AppRoute,
	auth: AuthState,
	savedReader: Schema.Option(AuthUser),
	placesReader: Schema.Option(ReaderId),
	isOnline: Schema.Boolean,
	socketStale: Schema.Boolean,
	places: Places,
	copies: DeviceCopies,
	copying: Schema.Option(Copying),
	mayClearCopies: Schema.Boolean,
	appearance: Appearance,
	systemDark: Schema.Boolean,
	rate: Schema.Finite,
	shelfLayout: ShelfLayout,
	shelf: Schema.Option(ShelfState),
	hasAnswered: Schema.Boolean,
	error: Schema.Option(Schema.String),
	nightstand: Schema.Option(NightstandState),
	wanted: Schema.Option(WantedState),
	imports: Schema.Option(ImportsState),
	importMeta: ImportMetaMap,
	canShare: Schema.Boolean,
	roomAnswer: Schema.Option(RoomAnswer),
});

export type HubShared = typeof HubShared.Type;

const hubRequestCases = {
	RequestedToast: {
		message: Schema.String,
		action: Schema.Option(ToastAction),
	},
	RequestedAnnouncement: { text: Schema.String },
	KeptPlace: { work: WorkId, place: PlaceAt },
	LearnedPlace: { work: WorkId, place: PlaceAt },
	RequestedRecheck: {},
	StoppedListening: {},
	LostConnection: {},
	RequestedCopy: {
		work: WorkId,
		title: Schema.String,
		author: Schema.String,
	},
	StoppedCopy: {},
	RequestedRemoveCopy: { work: WorkId },
	ChangedAppearance: { appearance: Appearance },
	ResetAppearance: {},
	ChangedRate: { rate: Schema.Finite },
	ChangedShelfLayout: { layout: ShelfLayout },
	RenamedSession: { session: AuthSession },
	RequestedSignOut: {},
	SignedOutHere: {},
	RequestedOpenBook: { target: ReadingId, at: Schema.Int },
	RequestedFinishBook: { target: ReadingId, at: Schema.Int },
	RequestedSetAside: { target: ReadingId, at: Schema.Int },
	RequestedRealignNarration: { target: WorkId },
	RequestedRemakeCopy: { target: WorkId },
	RequestedRemoveImport: { target: PersonalWorkId },
	RequestedRefreshImportMeta: {},
} as const;

export const HubRequest = UiSchema.TaggedEnum(hubRequestCases);

export type HubRequest = typeof HubRequest.Type;

export const HUB_RECEIVES = [
	"RequestedToast",
	"RequestedAnnouncement",
	"KeptPlace",
	"LearnedPlace",
	"RequestedRecheck",
	"StoppedListening",
	"LostConnection",
	"RequestedCopy",
	"StoppedCopy",
	"RequestedRemoveCopy",
	"ChangedAppearance",
	"ResetAppearance",
	"ChangedRate",
	"ChangedShelfLayout",
	"RenamedSession",
	"RequestedSignOut",
	"SignedOutHere",
	"RequestedOpenBook",
	"RequestedFinishBook",
	"RequestedSetAside",
	"RequestedRealignNarration",
	"RequestedRemakeCopy",
	"RequestedRemoveImport",
	"RequestedRefreshImportMeta",
] as const;

export type HubReceives = (typeof HUB_RECEIVES)[number];

export const HubKey = Component.sharedKey({
	name: "Hub",
	schema: HubShared,
	message: HubRequest,
	receives: HUB_RECEIVES,
	reports: RoomReport,
});

export const AuthMode = UiSchema.TaggedEnum({
	Login: { redirect: Schema.String, ssoFailed: Schema.Boolean },
	Setup: {},
	Invite: { token: Schema.String },
});

export type AuthMode = typeof AuthMode.Type;

export const AuthorTarget = UiSchema.TaggedEnum({
	ById: { id: AuthorId },
	ByName: { name: Schema.String },
});

export type AuthorTarget = typeof AuthorTarget.Type;

export const Screen = UiSchema.TaggedEnum({
	Checking: {},
	Auth: { mode: AuthMode },
	Shelf: {},
	Desk: {},
	Author: { target: AuthorTarget },
	Account: {},
	NotFound: { path: Schema.String },
	Room: { work: WorkId },
});

export type Screen = typeof Screen.Type;

export const HubProps = Schema.Struct({ route: AppRoute, flags: Flags });

export type HubProps = typeof HubProps.Type;

export const HubModel = Schema.Struct({
	...HubShared.fields,
	commandIds: CommandIds,
	toast: Schema.Option(Toast),
	announcement: Schema.String,
});

export type HubModel = typeof HubModel.Type;

export const RoomCommandFailure = Schema.Literals([
	"Rejected",
	"Denied",
	"Unknown",
]);

export type RoomCommandFailure = typeof RoomCommandFailure.Type;

export const HubMessage = UiSchema.TaggedEnum({
	...hubRequestCases,
	ChangedRoute: { route: AppRoute },
	ReceivedMe: { me: Me },
	FailedMe: { reason: Schema.String },
	FailedSignOut: { reason: Schema.String },
	LoadedPlaces: { reader: ReaderId, places: Places },
	ReceivedKeepPlace: { outcome: KeepPlaceOutcome },
	ReceivedShelf: { state: Schema.Option(ShelfState), cursor: Schema.Finite },
	FailedWatchShelf: { reason: Schema.String },
	ReceivedNightstand: {
		state: Schema.Option(NightstandState),
		cursor: Schema.Finite,
	},
	FailedWatchNightstand: { reason: Schema.String },
	ReceivedWanted: { state: Schema.Option(WantedState), cursor: Schema.Finite },
	FailedWatchWanted: { reason: Schema.String },
	ReceivedImports: {
		state: Schema.Option(ImportsState),
		cursor: Schema.Finite,
	},
	FailedWatchImports: { reason: Schema.String },
	ReceivedImportMeta: { items: ImportMetaMap },
	FailedImportMeta: { reason: Schema.String },
	RemovedImportAnswered: {
		work: PersonalWorkId,
		failure: Schema.Option(RoomCommandFailure),
	},
	StampedRemoveImport: { target: PersonalWorkId, at: Schema.Int },
	OtherTabChangedAuth: { reader: Schema.NullOr(Schema.String) },
	CopiedPart: { work: WorkId, done: Schema.Int, of: Schema.Int },
	KeptCopy: { work: WorkId, copy: DeviceCopy },
	FailedCopy: { work: WorkId, reason: Schema.String },
	InterruptedCopy: { work: WorkId },
	LearnedStorage: { mayClear: Schema.Boolean },
	RemovedCopy: { work: WorkId },
	WentOnline: {},
	WentOffline: {},
	ChangedSystemTheme: { isDark: Schema.Boolean },
	PausedToast: {},
	ResumedToast: {},
	DismissedToast: {},
	SettledReports: {},
	AnsweredRoomCommand: {
		work: WorkId,
		answer: Schema.Option(RoomAnswerKind),
		failure: Schema.Option(RoomCommandFailure),
		refusal: Schema.Option(Schema.String),
	},
});

export type HubMessage = typeof HubMessage.Type;
