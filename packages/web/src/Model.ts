import { Wanted } from "@prosody/domain/Acquisition/Wanted.view";
import { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import { ImportDisplayMeta } from "@prosody/domain/Import/ImportMeta";
import { Imports } from "@prosody/domain/Import/Imports.view";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import { Shelf } from "@prosody/domain/Library/Shelf.view";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId, Role } from "@prosody/domain/Reader.id";
import { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Nightstand } from "@prosody/domain/Reading/Nightstand.view";
import { KeptPlace, PlaceAt, Sentence } from "@prosody/domain/Reading/Sentence";
import { Option, Schema } from "effect";
import { UiSchema } from "effect/ui";

import { Appearance, DEFAULT_SHELF_LAYOUT, ShelfLayout } from "./Appearance.ts";

export const AuthUser = Schema.Struct({
	id: ReaderId,
	username: Schema.String,
	displayName: Schema.String,
	role: Role,
	createdAt: Schema.Finite,
});

export type AuthUser = typeof AuthUser.Type;

export const AuthSession = Schema.Struct({
	id: Schema.String,
	deviceName: Schema.String,
	createdAt: Schema.Finite,
	lastSeenAt: Schema.Finite,
	expiresAt: Schema.Finite,
	current: Schema.Boolean,
});

export type AuthSession = typeof AuthSession.Type;

export const Invite = Schema.Struct({
	id: Schema.String,
	role: Role,
	note: Schema.String,
	createdBy: Schema.String,
	createdAt: Schema.Finite,
	expiresAt: Schema.Finite,
});

export type Invite = typeof Invite.Type;

export const SingleSignOn = Schema.Struct({ displayName: Schema.String });

export type SingleSignOn = typeof SingleSignOn.Type;

export const AuthState = UiSchema.TaggedEnum({
	Checking: {},
	SignedOut: {
		setupRequired: Schema.Boolean,
		localAuth: Schema.Boolean,
		oidc: Schema.Option(SingleSignOn),
	},
	SignedIn: { user: AuthUser, session: Schema.Option(AuthSession) },
});

export type AuthState = typeof AuthState.Type;

export const AuthField = Schema.Literals([
	"displayName",
	"username",
	"password",
]);

export type AuthField = typeof AuthField.Type;

export const AuthForm = Schema.Struct({
	displayName: Schema.String,
	username: Schema.String,
	password: Schema.String,
	isSubmitting: Schema.Boolean,
	isPasswordShown: Schema.Boolean,
	problem: Schema.Option(Schema.String),
	invalid: Schema.Option(AuthField),
});

export type AuthForm = typeof AuthForm.Type;

export const EMPTY_AUTH_FORM: AuthForm = AuthForm.make({
	displayName: "",
	username: "",
	password: "",
	isSubmitting: false,
	isPasswordShown: false,
	problem: Option.none(),
	invalid: Option.none(),
});

export const LoginQuery = Schema.Struct({
	redirect: Schema.String,
	ssoFailed: Schema.Boolean,
});

export type LoginQuery = typeof LoginQuery.Type;

export const InviteCheck = UiSchema.TaggedEnum({
	Idle: {},
	Checking: { token: Schema.String },
	Valid: {
		token: Schema.String,
		role: Role,
		expiresAt: Schema.Finite,
		localAuth: Schema.Boolean,
	},
	Invalid: { token: Schema.String, reason: Schema.String },
});

export type InviteCheck = typeof InviteCheck.Type;

export const Account = Schema.Struct({
	sessions: Schema.Option(Schema.Array(AuthSession)),
	invites: Schema.Option(Schema.Array(Invite)),
	users: Schema.Option(Schema.Array(AuthUser)),
	deviceName: Schema.Option(Schema.String),
	inviteRole: Role,
	inviteNote: Schema.String,
	created: Schema.Option(Schema.String),
	isCreating: Schema.Boolean,
	problem: Schema.Option(Schema.String),
});

export type Account = typeof Account.Type;

export const EMPTY_ACCOUNT: Account = Account.make({
	sessions: Option.none(),
	invites: Option.none(),
	users: Option.none(),
	deviceName: Option.none(),
	inviteRole: "reader",
	inviteNote: "",
	created: Option.none(),
	isCreating: false,
	problem: Option.none(),
});

export const DevicePlace = Schema.Struct({
	...PlaceAt.fields,
	commandId: Schema.NullOr(Schema.String),
});

export type DevicePlace = typeof DevicePlace.Type;

export const Places = Schema.Record(Schema.String, DevicePlace);

export type Places = typeof Places.Type;

export const DeviceCopy = Schema.Struct({
	title: Schema.String,
	author: Schema.String,
	bytes: Schema.Int,
});

export type DeviceCopy = typeof DeviceCopy.Type;

export const DeviceCopies = Schema.Record(Schema.String, DeviceCopy);

export type DeviceCopies = typeof DeviceCopies.Type;

export const CopyAsked = Schema.Struct({
	work: WorkId,
	title: Schema.String,
	author: Schema.String,
});

export type CopyAsked = typeof CopyAsked.Type;

export const Copying = Schema.Struct({
	...CopyAsked.fields,
	done: Schema.Int,
	of: Schema.Int,
	drops: Schema.Int,
	problem: Schema.NullOr(Schema.String),
});

export type Copying = typeof Copying.Type;

export const ShelfSort = Schema.Literals(["recent", "author", "title"]);

export type ShelfSort = typeof ShelfSort.Type;

export const ShelfFilter = Schema.Literals([
	"all",
	"books",
	"articles",
	"posts",
	"documents",
	"synced",
	"text",
	"audio",
	"pages",
	"kept",
	"finished",
	"attention",
]);

export type ShelfFilter = typeof ShelfFilter.Type;

export const ShelfUi = Schema.Struct({
	query: Schema.String,
	sort: ShelfSort,
	filter: ShelfFilter,
	layout: ShelfLayout,
	showAllOffline: Schema.Boolean,
});

export type ShelfUi = typeof ShelfUi.Type;

export const DEFAULT_SHELF_UI: ShelfUi = ShelfUi.make({
	query: "",
	sort: "recent",
	filter: "all",
	layout: DEFAULT_SHELF_LAYOUT,
	showAllOffline: false,
});

export const DeskTab = Schema.Literals(["wants", "grabs", "watching"]);

export type DeskTab = typeof DeskTab.Type;

export const DeskUi = Schema.Struct({
	tab: DeskTab,
});

export type DeskUi = typeof DeskUi.Type;

export const DEFAULT_DESK_UI: DeskUi = DeskUi.make({
	tab: "wants",
});

export const RoomPanel = Schema.Literals([
	"toc",
	"player",
	"aa",
	"menu",
	"speed",
	"sleep",
	"jump",
	"search",
	"original",
]);

export type RoomPanel = typeof RoomPanel.Type;

export const RoomKey = Schema.Literals([
	"Space",
	"Escape",
	"ArrowLeft",
	"ArrowRight",
	"PageUp",
	"PageDown",
	"T",
	"BracketLeft",
	"BracketRight",
	"Comma",
	"Period",
	"F",
	"Minus",
	"Equal",
	"Zero",
	"G",
	"Slash",
]);

export type RoomKey = typeof RoomKey.Type;

export const ToastAction = Schema.Struct({
	label: Schema.String,
	href: Schema.String,
});

export type ToastAction = typeof ToastAction.Type;

export const Toast = Schema.Struct({
	id: Schema.Int,
	message: Schema.String,
	action: Schema.Option(ToastAction),
	paused: Schema.Boolean,
});

export type Toast = typeof Toast.Type;

export const ConfirmAction = UiSchema.TaggedEnum({
	Realign: { work: Schema.String, title: Schema.String },
	Remake: { work: Schema.String, title: Schema.String },
	RemoveCopy: { work: Schema.String, title: Schema.String, bytes: Schema.Int },
	RemoveImport: { work: Schema.String, title: Schema.String },
	RemoveSpeech: { work: Schema.String, title: Schema.String },
	Withdraw: { work: Schema.String, title: Schema.String },
	Abandon: { grab: Schema.String, title: Schema.String },
	Release: { grab: Schema.String, title: Schema.String },
	UnwatchAuthor: { author: AuthorId, name: Schema.String },
	RevokeSession: { id: Schema.String, deviceName: Schema.String },
	RevokeInvite: { id: Schema.String, role: Role },
	RemoveReader: { id: Schema.String, displayName: Schema.String },
});

export type ConfirmAction = typeof ConfirmAction.Type;

export const Flags = Schema.Struct({
	session: Schema.String,
	isOnline: Schema.Boolean,
	reader: Schema.Option(AuthUser),
	places: Places,
	copies: DeviceCopies,
	unfinished: Schema.Option(CopyAsked),
	mayClearCopies: Schema.Boolean,
	appearance: Appearance,
	shelfLayout: ShelfLayout,
	systemDark: Schema.Boolean,
	rate: Schema.Finite,
	canShare: Schema.Boolean,
});

export type Flags = typeof Flags.Type;

export const ShelfState = Shelf.definition.state ?? Schema.Never;

export const NightstandState = Nightstand.definition.state ?? Schema.Never;

export const WantedState = Wanted.definition.state ?? Schema.Never;

export const ImportsState = Imports.definition.state ?? Schema.Never;

export const ImportMetaMap = Schema.Record(Schema.String, ImportDisplayMeta);

export type ImportMetaMap = typeof ImportMetaMap.Type;

export const Correction = Schema.Struct({
	work: Schema.String,
	title: Schema.String,
	author: Schema.String,
});

export type Correction = typeof Correction.Type;

export const FormatChange = Schema.Struct({
	work: Schema.String,
	format: WantedFormat,
});

export type FormatChange = typeof FormatChange.Type;

export const Desk = Schema.Struct({
	title: Schema.String,
	author: Schema.String,
	format: WantedFormat,
	correcting: Schema.Option(Correction),
	reformatting: Schema.Option(FormatChange),
	problem: Schema.Option(Schema.String),
});

export type Desk = typeof Desk.Type;

export const DeskSearch = Schema.Struct({
	query: Schema.String,
	submitted: Schema.String,
	format: WantedFormat,
	asked: Schema.Array(Schema.String),
	isManualOpen: Schema.Boolean,
});

export type DeskSearch = typeof DeskSearch.Type;

export const EMPTY_DESK_SEARCH: DeskSearch = DeskSearch.make({
	query: "",
	submitted: "",
	format: "both",
	asked: [],
	isManualOpen: false,
});

export const ReleaseRef = Schema.Struct({
	author: AuthorId,
	key: Schema.String,
});

export type ReleaseRef = typeof ReleaseRef.Type;

export const DeskReleases = Schema.Struct({
	asked: Schema.Array(Schema.String),
	dismissing: Schema.Array(Schema.String),
});

export type DeskReleases = typeof DeskReleases.Type;

export const NO_DESK_RELEASES: DeskReleases = DeskReleases.make({
	asked: [],
	dismissing: [],
});

export const GrabMove = Schema.Literals(["resume", "abandon", "release"]);

export type GrabMove = typeof GrabMove.Type;

export const Move = Schema.Literals(["open", "finish", "setAside"]);

export type Move = typeof Move.Type;

export const UnsyncedMode = Schema.Literals(["text", "audio"]);

export type UnsyncedMode = typeof UnsyncedMode.Type;

export const Book = UiSchema.TaggedEnum({
	Opening: {},
	Open: { contents: Contents, timeline: Timeline },
	Unmade: { phase: Schema.Literals(["idle", "asked", "aligning"]) },
	Failed: { reason: Schema.String },
});

export type Book = typeof Book.Type;

export const Section = UiSchema.TaggedEnum({
	Fetching: {},
	Fetched: { html: Schema.String },
	Failed: { reason: Schema.String },
});

export type Section = typeof Section.Type;

export const AudioStatus = Schema.Literals([
	"idle",
	"loading",
	"playing",
	"error",
]);

export type AudioStatus = typeof AudioStatus.Type;

export const PageLanding = Schema.Literals(["marked", "start", "end"]);

export type PageLanding = typeof PageLanding.Type;

export const SearchHit = Schema.Struct({
	section: Schema.Int,
	sentence: Sentence,
	before: Schema.String,
	match: Schema.String,
	after: Schema.String,
});

export type SearchHit = typeof SearchHit.Type;

export const Me = Schema.Struct({
	user: Schema.Option(AuthUser),
	session: Schema.Option(AuthSession),
	setupRequired: Schema.Boolean,
	localAuth: Schema.Boolean,
	oidc: Schema.Option(SingleSignOn),
});

export type Me = typeof Me.Type;

export const PlaceState = Schema.Struct({ place: Schema.NullOr(KeptPlace) });

export type PlaceState = typeof PlaceState.Type;
