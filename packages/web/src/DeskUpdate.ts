import { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import { Effect, Option, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CatalogueSearchQuery } from "./CatalogueQueries.ts";
import { focusSelector } from "./Dom.ts";
import { HubKey } from "./HubContract.ts";
import {
	ConfirmAction,
	DEFAULT_DESK_UI,
	Desk,
	DeskSearch,
	DeskTab,
	DeskUi,
	EMPTY_DESK_SEARCH,
	GrabMove,
} from "./Model.ts";
import type { DeskTab as DeskTabType } from "./Model.ts";
import {
	AbandonGrabOutcome,
	CorrectTitleOutcome,
	GrabReleaseOutcome,
	ReleasePayloadOutcome,
	ResumeGrabOutcome,
	SearchAgainOutcome,
	WantBookOutcome,
	WithdrawWantOutcome,
} from "./Prosody.ts";

export const DESK_TAB_ID: Readonly<Record<DeskTabType, string>> = {
	wants: "tab-wants",
	grabs: "tab-grabs",
};

export const PANEL_ID: Readonly<Record<DeskTabType, string>> = {
	wants: "panel-wants",
	grabs: "panel-grabs",
};

export const DeskPageProps = Schema.Struct({});

export type DeskPageProps = typeof DeskPageProps.Type;

export const DeskPageEvents = Schema.Never;

export const DeskPageModel = Schema.Struct({
	desk: Desk,
	search: DeskSearch,
	deskUi: DeskUi,
	confirm: Schema.Option(ConfirmAction),
});

export type DeskPageModel = typeof DeskPageModel.Type;

export const INITIAL_DESK_PAGE: DeskPageModel = DeskPageModel.make({
	desk: Desk.make({
		title: "",
		author: "",
		format: "both",
		correcting: Option.none(),
		reformatting: Option.none(),
		problem: Option.none(),
	}),
	search: EMPTY_DESK_SEARCH,
	deskUi: DEFAULT_DESK_UI,
	confirm: Option.none(),
});

export const DeskOutcome = Schema.Union([
	WantBookOutcome,
	WithdrawWantOutcome,
	SearchAgainOutcome,
	CorrectTitleOutcome,
	GrabReleaseOutcome,
	ResumeGrabOutcome,
	AbandonGrabOutcome,
	ReleasePayloadOutcome,
]);

export type DeskOutcome = typeof DeskOutcome.Type;

export const DeskPageMessage = UiSchema.TaggedEnum({
	ChangedDeskQuery: { value: Schema.String },
	SubmittedDeskQuery: {},
	ClearedDeskQuery: {},
	PickedSearchFormat: { format: WantedFormat },
	ClickedSearchCatalogueAgain: {},
	ClickedFindOffers: {
		key: Schema.String,
		title: Schema.String,
		author: Schema.String,
	},
	ClickedViewWant: { work: Schema.String },
	ToggledManualForm: {},
	ChangedWantTitle: { value: Schema.String },
	ChangedWantAuthor: { value: Schema.String },
	PickedWantFormat: { format: WantedFormat },
	SubmittedWant: {},
	MintedWork: {
		work: Schema.String,
		title: Schema.String,
		author: Schema.String,
		format: WantedFormat,
	},
	ClickedSearchAgain: { work: Schema.String },
	ClickedChangeFormat: { work: Schema.String },
	PickedFormat: { format: WantedFormat },
	SubmittedFormat: {},
	ClickedCancelFormat: {},
	ClickedCorrect: { work: Schema.String },
	ChangedCorrectTitle: { value: Schema.String },
	ChangedCorrectAuthor: { value: Schema.String },
	SubmittedCorrection: {},
	ClickedCancelCorrection: {},
	ClickedGrab: { work: Schema.String, release: Schema.String },
	ClickedGrabMove: { grab: Schema.String, move: GrabMove },
	SelectedDeskTab: { tab: DeskTab },
	ClickedViewGrabs: {},
	RequestedConfirm: { action: ConfirmAction },
	ConfirmedAction: {},
	CancelledConfirm: {},
	ReceivedDeskOutcome: { outcome: DeskOutcome },
});

export type DeskPageMessage = typeof DeskPageMessage.Type;

export const FocusOnDesk = Command.make(
	"FocusOnDesk",
	{ args: { id: Schema.String } },
	({ id }) => focusSelector(`[id="${id}"]`).pipe(Effect.as(Component.noop))
);

export const freshWorkId: Effect.Effect<string> = Effect.sync(() => {
	const digits = Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) =>
		byte.toString(16).padStart(2, "0")
	).join("");

	return `w-${digits}`;
});

export const MintWork = Command.make(
	"MintWork",
	{
		args: {
			title: Schema.String,
			author: Schema.String,
			format: WantedFormat,
		},
	},
	({ title, author, format }) =>
		Effect.map(freshWorkId, (work) =>
			DeskPageMessage.MintedWork({ work, title, author, format })
		)
);

export const DeskPageDef = Html.component({
	name: "DeskPage",
	props: DeskPageProps,
	model: DeskPageModel,
	message: DeskPageMessage,
	events: DeskPageEvents,
	reads: { hub: HubKey },
	queries: {
		catalogue: {
			query: CatalogueSearchQuery,
			args: ({ model }) =>
				model.search.submitted === ""
					? undefined
					: { q: model.search.submitted },
			dropPrevious: true,
		},
	},
	restore: false,
});

export const changeDesk = (
	model: DeskPageModel,
	change: (desk: Desk) => Desk
): DeskPageModel => ({ ...model, desk: change(model.desk) });

export const changeSearch = (
	model: DeskPageModel,
	change: (search: DeskSearch) => DeskSearch
): DeskPageModel => ({ ...model, search: change(model.search) });

export const forgetAsked = (model: DeskPageModel): DeskPageModel =>
	changeSearch(model, (search) => ({ ...search, asked: [] }));

export const withProblem = (
	model: DeskPageModel,
	problem: string
): DeskPageModel =>
	changeDesk(model, (desk) => ({ ...desk, problem: Option.some(problem) }));
