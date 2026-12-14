import { WantedKind } from "@prosody/domain/Acquisition/WantedFormat";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { ShelfLayout } from "./Appearance.ts";
import { focusSelector } from "./Dom.ts";
import { HubKey, HubRequest } from "./HubContract.ts";
import { DEFAULT_SHELF_UI, ShelfFilter, ShelfSort, ShelfUi } from "./Model.ts";
import { WantBookOutcome } from "./Prosody.ts";

export const SHELF_SEARCH_ID = "shelf-search";

export const ShelfPageProps = Schema.Struct({});

export type ShelfPageProps = typeof ShelfPageProps.Type;

export const ShelfPageEvents = Schema.Never;

export const ShelfPageModel = Schema.Struct({
	query: ShelfUi.fields.query,
	sort: ShelfUi.fields.sort,
	filter: ShelfUi.fields.filter,
	showAllOffline: ShelfUi.fields.showAllOffline,
	wanting: Schema.Option(WorkId),
});

export type ShelfPageModel = typeof ShelfPageModel.Type;

export const INITIAL_SHELF_PAGE: ShelfPageModel = ShelfPageModel.make({
	query: DEFAULT_SHELF_UI.query,
	sort: DEFAULT_SHELF_UI.sort,
	filter: DEFAULT_SHELF_UI.filter,
	showAllOffline: DEFAULT_SHELF_UI.showAllOffline,
	wanting: Option.none(),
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
