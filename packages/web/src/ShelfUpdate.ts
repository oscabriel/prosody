import { WantedKind } from "@prosody/domain/Acquisition/WantedFormat";
import { ImportFormat, ImportKind } from "@prosody/domain/Import/Import.id";
import { StagedImport } from "@prosody/domain/Import/ImportMeta";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { ShelfLayout } from "./Appearance.ts";
import { focusSelector } from "./Dom.ts";
import { HubKey, HubRequest } from "./HubContract.ts";
import { DEFAULT_SHELF_UI, ShelfFilter, ShelfSort, ShelfUi } from "./Model.ts";
import { SaveImportOutcome, WantBookOutcome } from "./Prosody.ts";

export const SHELF_SEARCH_ID = "shelf-search";

export const ADD_IMPORT_DIALOG_ID = "add-import-dialog";

export const ADD_IMPORT_TEXT_ID = "add-import-text";

export const ImportMode = Schema.Literals(["link", "text"]);

export type ImportMode = typeof ImportMode.Type;

export const AddImportDraft = Schema.Struct({
	isOpen: Schema.Boolean,
	mode: ImportMode,
	link: Schema.String,
	format: ImportFormat,
	kind: ImportKind,
	text: Schema.String,
	title: Schema.String,
	byline: Schema.String,
	source: Schema.String,
	pdf: Schema.Option(Schema.instanceOf(File)),
	retrySeq: Schema.Int,
	retryKey: Schema.String,
	isStaging: Schema.Boolean,
	isSaving: Schema.Boolean,
	staged: Schema.Option(StagedImport),
	problem: Schema.Option(Schema.String),
});

export type AddImportDraft = typeof AddImportDraft.Type;

export const EMPTY_ADD_IMPORT: AddImportDraft = AddImportDraft.make({
	isOpen: false,
	mode: "link",
	link: "",
	format: "markdown",
	kind: "article",
	text: "",
	title: "",
	byline: "",
	source: "",
	pdf: Option.none(),
	retrySeq: 0,
	retryKey: "",
	isStaging: false,
	isSaving: false,
	staged: Option.none(),
	problem: Option.none(),
});

export const ShelfPageProps = Schema.Struct({});

export type ShelfPageProps = typeof ShelfPageProps.Type;

export const ShelfPageEvents = Schema.Never;

export const ShelfPageModel = Schema.Struct({
	query: ShelfUi.fields.query,
	sort: ShelfUi.fields.sort,
	filter: ShelfUi.fields.filter,
	showAllOffline: ShelfUi.fields.showAllOffline,
	wanting: Schema.Option(WorkId),
	adding: AddImportDraft,
});

export type ShelfPageModel = typeof ShelfPageModel.Type;

export const INITIAL_SHELF_PAGE: ShelfPageModel = ShelfPageModel.make({
	query: DEFAULT_SHELF_UI.query,
	sort: DEFAULT_SHELF_UI.sort,
	filter: DEFAULT_SHELF_UI.filter,
	showAllOffline: DEFAULT_SHELF_UI.showAllOffline,
	wanting: Option.none(),
	adding: EMPTY_ADD_IMPORT,
});

export const ShelfPageMessage = UiSchema.TaggedEnum({
	ChangedShelfQuery: { value: Schema.String },
	ClearedShelfQuery: {},
	ClearedShelfFilters: {},
	ChangedShelfSort: { sort: ShelfSort },
	SelectedShelfFilter: { filter: ShelfFilter },
	SelectedShelfLayout: { layout: ShelfLayout },
	ToggledOfflineAll: {},
	PressedSearchShortcut: {},
	WentOnline: {},
	ClickedWantMissing: { work: WorkId, edition: WantedKind },
	AnsweredShelfWant: {
		work: WorkId,
		edition: WantedKind,
		title: Schema.String,
		outcome: WantBookOutcome,
	},
	ReceivedShare: { draft: AddImportDraft },
	OpenedAddImport: {},
	ClosedAddImport: {},
	SelectedImportMode: { mode: ImportMode },
	ChangedImportLink: { value: Schema.String },
	ChosePastingInstead: {},
	ChangedImportFormat: { format: ImportFormat },
	ChangedImportKind: { kind: ImportKind },
	ChangedImportText: { value: Schema.String },
	ChangedImportTitle: { value: Schema.String },
	ChangedImportByline: { value: Schema.String },
	ChangedImportSource: { value: Schema.String },
	LoadedImportFile: {
		name: Schema.String,
		format: ImportFormat,
		text: Schema.String,
	},
	ChosePdf: { file: Schema.instanceOf(File) },
	RemovedPdf: {},
	FailedImportFile: { reason: Schema.String },
	RequestedPreviewImport: {},
	AllocatedRetryKey: { retryKey: Schema.String },
	ReceivedStagedImport: { staged: StagedImport, retryKey: Schema.String },
	FailedStageImport: { reason: Schema.String, retryKey: Schema.String },
	ReturnedToImportDraft: {},
	ConfirmedSaveImport: {},
	StampedSaveImport: { at: Schema.Int },
	AnsweredSaveImport: { outcome: SaveImportOutcome },
});

export type ShelfPageMessage = typeof ShelfPageMessage.Type;

export const FocusShelfSearch = Command.make("FocusShelfSearch", {}, () =>
	focusSelector(`#${SHELF_SEARCH_ID}`).pipe(Effect.as(Component.noop))
);

export const ShelfPageDef = Html.component({
	name: "ShelfPage",
	props: ShelfPageProps,
	model: ShelfPageModel,
	message: ShelfPageMessage,
	events: ShelfPageEvents,
	reads: {
		hub: {
			owner: HubKey,
			onChange: (hub) =>
				hub.isOnline ? ShelfPageMessage.WentOnline() : undefined,
		},
	},
	restore: false,
});

export const clearedShelfQuery = ShelfPageDef.update("ClearedShelfQuery", ($) =>
	$.evolve({ query: "" }).run(FocusShelfSearch.make())
);

export const clearedShelfFilters = ShelfPageDef.update(
	"ClearedShelfFilters",
	($) => $.evolve({ query: "", filter: "all" }).run(FocusShelfSearch.make())
);

export const selectedShelfLayout = ShelfPageDef.update(
	"SelectedShelfLayout",
	($, { layout }) =>
		$.set($.model).send(HubKey, HubRequest.ChangedShelfLayout({ layout }))
);

export const wentOnline = ShelfPageDef.update("WentOnline", ($) =>
	$.model.showAllOffline ? $.evolve({ showAllOffline: false }) : $.model
);

const SHORTCUT = { shift: false } as const;

export const shelfShortcuts = HtmlSubscription.shortcuts([
	{ key: "/", message: ShelfPageMessage.PressedSearchShortcut(), ...SHORTCUT },
	{
		key: "g",
		message: ShelfPageMessage.SelectedShelfLayout({ layout: "grid" }),
		...SHORTCUT,
	},
	{
		key: "G",
		message: ShelfPageMessage.SelectedShelfLayout({ layout: "grid" }),
		...SHORTCUT,
	},
	{
		key: "l",
		message: ShelfPageMessage.SelectedShelfLayout({ layout: "list" }),
		...SHORTCUT,
	},
	{
		key: "L",
		message: ShelfPageMessage.SelectedShelfLayout({ layout: "list" }),
		...SHORTCUT,
	},
]);
