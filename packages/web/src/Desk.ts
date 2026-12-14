import type { Release } from "@prosody/domain/Acquisition/Release";
import type {
	Catalogued,
	WantedBook,
} from "@prosody/domain/Acquisition/Wanted.view";
import type { Recording } from "@prosody/domain/Library/Metadata.external";
import { Option } from "effect";
import { Head } from "effect/ui";
import type { Html } from "effect/ui/html";
import { makeTabs } from "effect/ui/kit";

import {
	changedCorrectAuthor,
	changedCorrectTitle,
	clickedCancelCorrection,
	clickedCorrect,
	correctionView,
	correctView,
	submittedCorrection,
} from "./Correcting.ts";
import {
	DESK_TAB_ID,
	DeskPageDef,
	DeskPageMessage,
	FocusOnDesk,
	INITIAL_DESK_PAGE,
	PANEL_ID,
} from "./DeskUpdate.ts";
import type { DeskPageModel } from "./DeskUpdate.ts";
import { activityOf, grabsView, kindOf } from "./Grabbed.ts";
import { clickedGrab, clickedGrabMove, movingGrab } from "./Grabs.ts";
import type { HubShared } from "./HubContract.ts";
import { externalIcon } from "./Icons.ts";
import { ConfirmAction, DeskTab } from "./Model.ts";
import type { Correction } from "./Model.ts";
import { dayOf } from "./Nightstand.ts";
import { sizeIn } from "./OnDevice.ts";
import { shelfPath } from "./Route.ts";
import {
	badgeView,
	confirmDialogView,
	emptyStateView,
	isAdminIn,
	offlineBannerView,
} from "./Ui.ts";
import {
	clickedSearchAgain,
	EMPTY_SEARCH,
	givenOf,
	mintedWork,
	missingNoteOf,
	missingOf,
	nameOf,
	receivedDeskOutcome,
	submittedWant,
	WANT_AUTHOR_ID,
	WANT_TITLE_ID,
	withdrawing,
} from "./Wants.ts";
import type { Missing } from "./Wants.ts";

export {
	DESK_TAB_ID,
	DeskPageEvents,
	DeskPageMessage,
	DeskPageModel,
	DeskPageProps,
} from "./DeskUpdate.ts";

type H = Html.H<DeskPageMessage>;

const DeskTabs = makeTabs({ value: DeskTab });

const DESK_TABS = DeskTab.literals.map((value) => ({ value }));

const lengthOf = (minutes: number): string =>
	minutes < 60
		? `${minutes} min`
		: `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

const dateOf = (iso: string): string =>
	new Date(iso).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});

const countedOf = (count: number, one: string, many: string): string =>
	count === 1 ? `1 ${one}` : `${count} ${many}`;

const openLibraryView = (h: H, openLibrary: string | null) =>
	openLibrary !== null && [
		" ",
		h.span.class("desk-meta-tail").children(
			"· ",
			h.a
				.class("desk-link")
				.attrs({
					href: `https://openlibrary.org/works/${openLibrary}`,
					target: "_blank",
					rel: "noreferrer",
				})
				.children("Open Library", externalIcon(h))
		),
	];

const bylineView = (
	h: H,
	book: WantedBook,
	catalogued: Option.Option<Catalogued>
) => {
	const wanted = `Wanted ${dayOf(book.at)}`;
	const missing = missingOf(book);

	if (Option.isSome(missing)) {
		return h.p
			.class("desk-meta")
			.children(`Searched by ${givenOf(missing.value)} alone · ${wanted}`);
	}

	return Option.match(catalogued, {
		onNone: () =>
			h.p
				.class("desk-meta")
				.attr("dir", "auto")
				.children(`${book.author} · ${wanted}`),
		onSome: ({ author, description: { year, openLibrary } }) =>
			h.p
				.class("desk-meta")
				.attr("dir", "auto")
				.children(
					`${year === null ? author : `${author}, ${year}`} · ${wanted}`,
					openLibraryView(h, openLibrary)
				),
	});
};

const noteView = (h: H, book: WantedBook) =>
	book.note !== "" &&
	h.p
		.class(
			book.state === "failed" ? "desk-meta is-danger" : "desk-meta is-warn"
		)
		.attr("dir", "auto")
		.children(book.note);

const missingIdOf = (work: string): string => `missing-${work}`;

const missingView = (h: H, work: string, missing: Option.Option<Missing>) =>
	Option.getOrUndefined(
		Option.map(missing, (field) =>
			h.p
				.id(missingIdOf(work))
				.class("desk-meta is-warn")
				.children(missingNoteOf(field))
		)
	);

const recordingOf = ({ narrators, minutes, chapters }: Recording): string => {
	const parts = [
		narrators.length === 0
			? "Audiobook"
			: `Audiobook read by ${narrators.join(", ")}`,
	];

	if (minutes > 0) {
		parts.push(lengthOf(minutes));
	}

	if (chapters.length > 0) {
		parts.push(countedOf(chapters.length, "chapter", "chapters"));
	}

	return parts.join(", ");
};

const recordingView = (h: H, catalogued: Option.Option<Catalogued>) =>
	Option.getOrUndefined(
		Option.map(
			Option.flatMapNullishOr(
				catalogued,
				({ description }) => description.recording
			),
			(recording) => h.p.class("desk-meta").children(recordingOf(recording))
		)
	);

interface Grabbing {
	readonly work: string;
	readonly book: WantedBook;
	readonly isOnline: boolean;
	readonly isNamed: boolean;
}

const grabView = (
	h: H,
	{ work, book, isOnline, isNamed }: Grabbing,
	release: Release
) => {
	if (book.grabbed.includes(release.id)) {
		return badgeView(h, "Grabbed", "ok", false);
	}

	return release.link === null
		? badgeView(h, "Search again to grab", "neutral", false)
		: h.button
				.attr("type", "button")
				.class("btn btn-secondary btn-sm")
				.attr("aria-describedby", isNamed ? undefined : missingIdOf(work))
				.disabled(!(isOnline && isNamed))
				.on("click", DeskPageMessage.ClickedGrab({ work, release: release.id }))
				.children("Grab");
};

const offerTitleView = (h: H, release: Release) =>
	h.div
		.class("offer-title")
		.attr("dir", "auto")
		.children(
			release.page === null
				? release.title
				: h.a
						.attrs({ href: release.page, target: "_blank", rel: "noreferrer" })
						.children(h.span.children(release.title), externalIcon(h))
		);

const offerView = (h: H, grabbing: Grabbing, release: Release) =>
	h.li
		.key(release.id)
		.class("offer-row")
		.children(
			h.div
				.class("offer-main")
				.children(
					offerTitleView(h, release),
					h.div
						.class("offer-meta")
						.children(
							badgeView(h, kindOf(release.kind), "neutral", false),
							h.span.children(sizeIn(release.bytes)),
							h.span.children(
								`· ${countedOf(release.seeders, "seeder", "seeders")}`
							),
							h.span.children(`· ${dateOf(release.published)}`)
						)
				),
			h.div.class("offer-end").children(grabView(h, grabbing, release))
		);

const stateView = (h: H, book: WantedBook) => {
	if (book.state === "searching") {
		return badgeView(h, "Searching…", "neutral", true);
	}

	if (book.state === "failed") {
		return badgeView(h, "Search failed", "danger", false);
	}

	return badgeView(
		h,
		countedOf(book.offers.length, "offer", "offers"),
		"neutral",
		false
	);
};

const titleOf = (
	book: WantedBook,
	catalogued: Option.Option<Catalogued>
): string =>
	Option.match(catalogued, {
		onNone: () => nameOf(book),
		onSome: ({ title }) => (title.trim() === "" ? nameOf(book) : title),
	});

const headingView = (
	h: H,
	book: WantedBook,
	catalogued: Option.Option<Catalogued>,
	correcting: Option.Option<Correction>,
	isOnline: boolean
) =>
	Option.match(correcting, {
		onSome: (correction) => [correctionView(h, correction, isOnline)],
		onNone: () => [
			h.div
				.class("desk-item-head")
				.children(
					h.h3
						.class("desk-item-title")
						.attr("dir", "auto")
						.children(titleOf(book, catalogued)),
					stateView(h, book)
				),
			bylineView(h, book, catalogued),
		],
	});

const offersView = (h: H, grabbing: Grabbing) =>
	grabbing.book.offers.length > 0 &&
	h.ol
		.class("offers-list")
		.children(
			grabbing.book.offers.map((release) => offerView(h, grabbing, release))
		);

const isShelved = (hub: HubShared, work: string): boolean =>
	Option.exists(hub.wanted, ({ grabs }) =>
		Object.values(grabs).some(
			(grabbed) => grabbed.work === work && grabbed.shelf !== null
		)
	);

const wantView = (
	h: H,
	hub: HubShared,
	model: DeskPageModel,
	work: string,
	book: WantedBook,
	catalogued: Option.Option<Catalogued>
) => {
	const correcting = Option.filter(
		model.desk.correcting,
		(correction) => correction.work === work
	);

	const missing = missingOf(book);

	return h.li
		.key(work)
		.class("desk-item")
		.children(
			headingView(h, book, catalogued, correcting, hub.isOnline),
			recordingView(h, catalogued),
			noteView(h, book),
			missingView(h, work, missing),
			h.div.class("desk-actions").children(
				h.button
					.attr("type", "button")
					.class("btn btn-secondary btn-sm")
					.disabled(!hub.isOnline)
					.on("click", DeskPageMessage.ClickedSearchAgain({ work }))
					.children("Search again"),
				correctView(
					h,
					work,
					isShelved(hub, work) || Option.isSome(correcting),
					hub.isOnline
				),
				h.button
					.attr("type", "button")
					.class("btn btn-danger-ghost btn-sm")
					.disabled(!hub.isOnline)
					.on(
						"click",
						DeskPageMessage.RequestedConfirm({
							action: ConfirmAction.Withdraw({
								work,
								title: titleOf(book, catalogued),
							}),
						})
					)
					.children("Withdraw")
			),
			offersView(h, {
				work,
				book,
				isOnline: hub.isOnline,
				isNamed: Option.isNone(missing),
			})
		);
};

const WANT_HINT_ID = "want-hint";

const invalidOf = (isInvalid: boolean) => (isInvalid ? "true" : undefined);

const formView = (h: H, hub: HubShared, model: DeskPageModel) => {
	const isBlank = Option.exists(
		model.desk.problem,
		(problem) => problem === EMPTY_SEARCH
	);

	return h.form
		.class("desk-form")
		.attrs({ novalidate: "", "aria-label": "Ask for a book" })
		.on("submit", DeskPageMessage.SubmittedWant())
		.children(
			h.div.class("field-group").children(
				h.label
					.class("field-label")
					.attr("for", WANT_TITLE_ID)
					.children("Title"),
				h.input
					.id(WANT_TITLE_ID)
					.class("input")
					.attrs({
						name: "title",
						placeholder: "e.g. Piranesi",
						autocomplete: "off",
						"aria-describedby": WANT_HINT_ID,
						"aria-invalid": invalidOf(isBlank),
					})
					.value(model.desk.title)
					.disabled(!hub.isOnline)
					.on("input", ({ value }) =>
						DeskPageMessage.ChangedWantTitle({ value })
					)
			),
			h.div.class("field-group").children(
				h.label
					.class("field-label")
					.attr("for", WANT_AUTHOR_ID)
					.children("Author"),
				h.input
					.id(WANT_AUTHOR_ID)
					.class("input")
					.attrs({
						name: "author",
						placeholder: "e.g. Susanna Clarke",
						autocomplete: "off",
						"aria-describedby": WANT_HINT_ID,
						"aria-invalid": invalidOf(isBlank),
					})
					.value(model.desk.author)
					.disabled(!hub.isOnline)
					.on("input", ({ value }) =>
						DeskPageMessage.ChangedWantAuthor({ value })
					)
			),
			h.button
				.attr("type", "submit")
				.class("btn btn-primary")
				.disabled(!hub.isOnline)
				.children("Want it"),
			h.p
				.id(WANT_HINT_ID)
				.class("field-hint desk-form-hint")
				.children(
					"Search by title, author, or both. Fill in both before grabbing an offer."
				)
		);
};

const problemView = (h: H, model: DeskPageModel) =>
	Option.getOrUndefined(
		Option.map(model.desk.problem, (problem) =>
			h.div
				.class("banner banner-danger")
				.attr("role", "alert")
				.children(h.span.children(problem))
		)
	);

const activityView = (h: H, hub: HubShared, model: DeskPageModel) => {
	const summary = Option.match(hub.wanted, {
		onNone: () => "",
		onSome: ({ grabs }) => activityOf(grabs),
	});

	return (
		summary !== "" &&
		model.deskUi.tab !== "grabs" &&
		h.div
			.class("activity-strip")
			.children(
				h.span.children(summary),
				h.button
					.attr("type", "button")
					.class("btn btn-ghost btn-sm")
					.on("click", DeskPageMessage.ClickedViewGrabs())
					.children("View grabs →")
			)
	);
};

const labelOf = (name: string, count: Option.Option<number>): string =>
	Option.match(count, {
		onNone: () => name,
		onSome: (total) => `${name} (${total})`,
	});

const skeletonView = (h: H) =>
	h.div
		.class("desk-skeleton")
		.attr("aria-hidden", "true")
		.children(
			["46%", "58%", "38%"].map((width) =>
				h.div
					.class("desk-item")
					.children(
						h.div.class("skeleton desk-skel-title").style({ width }),
						h.div.class("skeleton desk-skel-meta"),
						h.div.class("skeleton desk-skel-moves")
					)
			)
		);

const unopenedView = (h: H, hub: HubShared) =>
	hub.isOnline
		? skeletonView(h)
		: emptyStateView(h, {
				level: 2,
				title: "Can't reach the desk",
				body: "Your wants and grabs appear here when you are back online.",
				action: [],
			});

const wantsView = (h: H, hub: HubShared, model: DeskPageModel) =>
	Option.match(hub.wanted, {
		onNone: () => unopenedView(h, hub),
		onSome: ({ wants, catalogue }) => {
			const entries = Object.entries(wants).toSorted(
				([, a], [, b]) => b.at - a.at
			);

			return entries.length === 0
				? emptyStateView(h, {
						level: 2,
						title: "Nothing wanted yet",
						body: "Enter a title, an author, or both above to search for offers and follow them to the shelf.",
						action: [],
					})
				: h.ol
						.class("desk-list")
						.children(
							entries.map(([work, book]) =>
								wantView(
									h,
									hub,
									model,
									work,
									book,
									Option.fromUndefinedOr(catalogue[work])
								)
							)
						);
		},
	});

const grabsPanelView = (h: H, hub: HubShared) =>
	Option.match(hub.wanted, {
		onNone: () => [unopenedView(h, hub)],
		onSome: ({ grabs }) => grabsView(h, grabs, hub.isOnline),
	});

const offlineView = (h: H, hub: HubShared) =>
	!hub.isOnline &&
	offlineBannerView(
		h,
		"Offline — connect to ask for books, grab offers, or manage downloads.",
		[]
	);

const statusOf = (hub: HubShared, model: DeskPageModel): string =>
	Option.match(hub.wanted, {
		onNone: () => (hub.isOnline ? "Opening the desk" : "Can't reach the desk"),
		onSome: ({ wants, grabs }) =>
			model.deskUi.tab === "wants"
				? `${countedOf(Object.keys(wants).length, "book", "books")} wanted`
				: countedOf(Object.keys(grabs).length, "grab", "grabs"),
	});

const adminsOnlyView = (h: H) =>
	emptyStateView(h, {
		level: 1,
		title: "The desk is for admins",
		body: "Ask an admin if there is a book you would like added to the library.",
		action: [
			h.a
				.class("btn btn-primary")
				.attr("href", shelfPath)
				.children("Go to the shelf"),
		],
	});

const busyOf = (isBusy: boolean) => (isBusy ? "true" : "false");

const panelView = (h: H, active: DeskTab, tab: DeskTab, isOpening: boolean) =>
	h.section.id(PANEL_ID[tab]).attrs({
		role: "tabpanel",
		"aria-labelledby": DESK_TAB_ID[tab],
		"aria-busy": busyOf(isOpening),
		hidden: tab === active ? undefined : "",
	});

const adminDeskView = (h: H, hub: HubShared, model: DeskPageModel) => {
	const { tab } = model.deskUi;
	const isOpening = Option.isNone(hub.wanted) && hub.isOnline;

	const wantCount = Option.map(
		hub.wanted,
		({ wants }) => Object.keys(wants).length
	);

	const grabCount = Option.map(
		hub.wanted,
		({ grabs }) => Object.keys(grabs).length
	);

	return DeskTabs(h, {
		props: {
			value: tab,
			tabs: DESK_TABS,
			activateOnFocus: true,
		},
		onEmit: {
			Selected: ({ value }) => DeskPageMessage.SelectedDeskTab({ tab: value }),
		},
		view: (deskTabs) =>
			deskTabs.root(h.div).children(
				h.div
					.class("page-header")
					.children(
						h.h1.class("page-title").children("The desk"),
						h.span
							.class("page-count")
							.children("Ask for a book and follow it to the shelf")
					),
				offlineView(h, hub),
				formView(h, hub, model),
				problemView(h, model),
				activityView(h, hub, model),
				h.div.class("desk-tabs-row").children(
					deskTabs
						.list(h.div.class("segmented"))
						.attr("aria-label", "Desk sections")
						.children(
							deskTabs
								.tab({
									element: h.button.class("segmented-btn"),
									value: "wants",
								})
								.id(DESK_TAB_ID.wants)
								.attr("aria-controls", PANEL_ID.wants)
								.children(labelOf("Wants", wantCount)),
							deskTabs
								.tab({
									element: h.button.class("segmented-btn"),
									value: "grabs",
								})
								.id(DESK_TAB_ID.grabs)
								.attr("aria-controls", PANEL_ID.grabs)
								.children(labelOf("Grabs", grabCount))
						),
					h.span
						.class("sr-only")
						.attr("aria-live", "polite")
						.children(statusOf(hub, model))
				),
				panelView(h, tab, "wants", isOpening).children(
					h.h2.class("sr-only").children("Wants"),
					wantsView(h, hub, model)
				),
				panelView(h, tab, "grabs", isOpening).children(grabsPanelView(h, hub)),
				confirmDialogView(h, {
					action: model.confirm,
					onConfirm: DeskPageMessage.ConfirmedAction(),
					onCancel: DeskPageMessage.CancelledConfirm(),
				})
			),
	});
};

const closingConfirm = DeskPageDef.update(($) =>
	$.evolve({ confirm: Option.none() }).run(
		FocusOnDesk.make({ id: DESK_TAB_ID[$.model.deskUi.tab] })
	)
);

const confirmedAction = DeskPageDef.update("ConfirmedAction", ($) =>
	Option.match($.model.confirm, {
		onNone: () => $.model,
		onSome: (action) =>
			ConfirmAction.match(action, {
				Withdraw: ({ work }) => $.combine(closingConfirm, withdrawing(work)),
				Abandon: ({ grab }) =>
					$.combine(closingConfirm, movingGrab(grab, "abandon")),
				Release: ({ grab }) =>
					$.combine(closingConfirm, movingGrab(grab, "release")),
				Realign: () => $.evolve({ confirm: Option.none() }),
				Remake: () => $.evolve({ confirm: Option.none() }),
				RemoveCopy: () => $.evolve({ confirm: Option.none() }),
				RevokeSession: () => $.evolve({ confirm: Option.none() }),
				RevokeInvite: () => $.evolve({ confirm: Option.none() }),
				RemoveReader: () => $.evolve({ confirm: Option.none() }),
			}),
	})
);

const searchProblem = (problem: Option.Option<string>, value: string) =>
	value.trim() === ""
		? problem
		: Option.filter(problem, (message) => message !== EMPTY_SEARCH);

export const DeskPage = DeskPageDef.make({
	init: () => INITIAL_DESK_PAGE,
	update: {
		ChangedWantTitle: ($, { value }) =>
			$.evolve({
				desk: (desk) => ({
					...desk,
					title: value,
					problem: searchProblem(desk.problem, value),
				}),
			}),
		ChangedWantAuthor: ($, { value }) =>
			$.evolve({
				desk: (desk) => ({
					...desk,
					author: value,
					problem: searchProblem(desk.problem, value),
				}),
			}),
		SubmittedWant: submittedWant,
		MintedWork: mintedWork,
		ClickedSearchAgain: clickedSearchAgain,
		ClickedCorrect: clickedCorrect,
		ChangedCorrectTitle: changedCorrectTitle,
		ChangedCorrectAuthor: changedCorrectAuthor,
		SubmittedCorrection: submittedCorrection,
		ClickedCancelCorrection: clickedCancelCorrection,
		ClickedGrab: clickedGrab,
		ClickedGrabMove: clickedGrabMove,
		SelectedDeskTab: ($, { tab }) =>
			$.evolve({ deskUi: (ui) => ({ ...ui, tab }) }),
		ClickedViewGrabs: ($) =>
			$.evolve({ deskUi: (ui) => ({ ...ui, tab: "grabs" as const }) }).run(
				FocusOnDesk.make({ id: DESK_TAB_ID.grabs })
			),
		RequestedConfirm: ($, { action }) =>
			$.evolve({ confirm: Option.some(action) }),
		ConfirmedAction: confirmedAction,
		CancelledConfirm: ($) => $.evolve({ confirm: Option.none() }),
		ReceivedDeskOutcome: receivedDeskOutcome,
	},
	head: () => [Head.title("The desk · Prosody")],
	view: (h, model) =>
		isAdminIn(h.reads.hub)
			? adminDeskView(h, h.reads.hub, model)
			: adminsOnlyView(h),
});
