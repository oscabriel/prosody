import type { Release } from "@prosody/domain/Acquisition/Release";
import type {
	Catalogued,
	WantedBook,
} from "@prosody/domain/Acquisition/Wanted.view";
import type { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import type { Recording } from "@prosody/domain/Library/Metadata.external";
import { Match, Option } from "effect";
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
	changedDeskQuery,
	clearedDeskQuery,
	clickedFindOffers,
	clickedSearchCatalogueAgain,
	clickedViewWant,
	MANUAL_FORM_ID,
	manualToggleView,
	pickedSearchFormat,
	searchFormView,
	searchResultsView,
	submittedDeskQuery,
	toggledManualForm,
} from "./DeskSearch.ts";
import {
	DESK_TAB_ID,
	DeskPageDef,
	DeskPageMessage,
	FocusOnDesk,
	INITIAL_DESK_PAGE,
	PANEL_ID,
} from "./DeskUpdate.ts";
import type { DeskPageModel } from "./DeskUpdate.ts";
import {
	changeFormatView,
	clickedCancelFormat,
	clickedChangeFormat,
	formatPickerView,
	pickedFormat,
	reformatView,
	submittedFormat,
	WANT_FORMAT,
} from "./Formatting.ts";
import { activityOf, grabsView } from "./Grabbed.ts";
import { clickedGrab, clickedGrabMove, movingGrab } from "./Grabs.ts";
import type { HubShared } from "./HubContract.ts";
import { externalIcon } from "./Icons.ts";
import { ConfirmAction, DeskTab } from "./Model.ts";
import type { Correction, FormatChange } from "./Model.ts";
import { dayOf } from "./Nightstand.ts";
import { sizeIn } from "./OnDevice.ts";
import { authorLookupHref } from "./Route.ts";
import {
	adminsOnlyView,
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
	wantHeadingOf,
	withdrawing,
} from "./Wants.ts";
import type { Missing } from "./Wants.ts";
import {
	EDITION_LABEL,
	formatNoteOf,
	formatOf,
	isOnTheShelf,
	neededOf,
	ownedOf,
	STATUS_LABEL,
	wantStatusOf,
} from "./WantStatus.ts";
import type { Edition, WantStatus } from "./WantStatus.ts";
import {
	newReleasesOf,
	newReleasesSummaryOf,
	watchingView,
} from "./Watched.ts";
import {
	answeredDismissal,
	answeredReleaseWant,
	changedHub,
	clickedDismissRelease,
	clickedFindRelease,
	mintedRelease,
	unwatching,
} from "./Watches.ts";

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

const authorView = (h: H, author: string, isOnline: boolean) =>
	isOnline && author.trim() !== ""
		? h.a
				.class("desk-link")
				.attr("href", authorLookupHref(author))
				.children(author)
		: author;

const bylineView = (
	h: H,
	book: WantedBook,
	catalogued: Option.Option<Catalogued>,
	isOnline: boolean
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
				.children(authorView(h, book.author, isOnline), ` · ${wanted}`),
		onSome: ({ author, description: { year, openLibrary } }) =>
			h.p
				.class("desk-meta")
				.attr("dir", "auto")
				.children(
					authorView(h, author, isOnline),
					`${year === null ? "" : `, ${year}`} · ${wanted}`,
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
							h.span.children(sizeIn(release.bytes)),
							h.span.children(
								`· ${countedOf(release.seeders, "seeder", "seeders")}`
							),
							h.span.children(`· ${dateOf(release.published)}`)
						)
				),
			h.div.class("offer-end").children(grabView(h, grabbing, release))
		);

const offersOf = (book: WantedBook, edition: Edition): ReadonlyArray<Release> =>
	book.offers.filter((release) => release.kind === edition);

const searchStateView = (
	h: H,
	book: WantedBook,
	needed: ReadonlyArray<Edition>
) => {
	if (needed.length === 0) {
		return false;
	}

	if (book.state === "searching") {
		return badgeView(h, "Searching…", "neutral", true);
	}

	if (book.state === "failed") {
		return badgeView(h, "Search failed", "danger", false);
	}

	return badgeView(
		h,
		countedOf(
			needed.flatMap((edition) => offersOf(book, edition)).length,
			"offer",
			"offers"
		),
		"neutral",
		false
	);
};

const STATUS_TONE = {
	wanted: "neutral",
	needsText: "ink",
	needsAudio: "ink",
	fulfilled: "ok",
} as const;

const statusView = (h: H, status: WantStatus) =>
	badgeView(h, STATUS_LABEL[status], STATUS_TONE[status], false);

const titleOf = (
	book: WantedBook,
	catalogued: Option.Option<Catalogued>
): string =>
	Option.match(catalogued, {
		onNone: () => nameOf(book),
		onSome: ({ title }) => (title.trim() === "" ? nameOf(book) : title),
	});

interface Standing {
	readonly format: WantedFormat;
	readonly owned: ReadonlyArray<Edition>;
	readonly needed: ReadonlyArray<Edition>;
	readonly status: WantStatus;
}

const standingOf = (
	hub: HubShared,
	work: string,
	book: WantedBook
): Standing => {
	const format = formatOf(book);
	const owned = ownedOf(hub, work, book);

	return {
		format,
		owned,
		needed: neededOf(format, owned),
		status: wantStatusOf(format, owned),
	};
};

const headingView = (
	h: H,
	work: string,
	book: WantedBook,
	catalogued: Option.Option<Catalogued>,
	correcting: Option.Option<Correction>,
	isOnline: boolean,
	standing: Standing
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
					h.div
						.class("desk-item-badges")
						.children(
							statusView(h, standing.status),
							searchStateView(h, book, standing.needed)
						)
				),
			bylineView(h, book, catalogued, isOnline),
		],
	});

const offersIdOf = (work: string, edition: Edition): string =>
	`offers-${edition}-${work}`;

const OFFERS_HEADING: Readonly<Record<Edition, string>> = {
	text: "Ebook offers",
	audio: "Audiobook offers",
};

const editionOffersView = (h: H, grabbing: Grabbing, edition: Edition) => {
	const offers = offersOf(grabbing.book, edition);
	const heading = offersIdOf(grabbing.work, edition);

	return h.section
		.key(edition)
		.class("offers-group")
		.attr("aria-labelledby", heading)
		.children(
			h.h4
				.id(heading)
				.class("offers-heading")
				.children(OFFERS_HEADING[edition]),
			offers.length === 0
				? h.p
						.class("desk-meta offers-none")
						.children(
							`No ${EDITION_LABEL[edition].toLowerCase()} offers. Search again later.`
						)
				: h.ol
						.class("offers-list")
						.children(offers.map((release) => offerView(h, grabbing, release)))
		);
};

const offersView = (h: H, grabbing: Grabbing, needed: ReadonlyArray<Edition>) =>
	grabbing.book.state === "offered" &&
	needed.map((edition) => editionOffersView(h, grabbing, edition));

const actionsView = (
	h: H,
	hub: HubShared,
	work: string,
	title: string,
	isFixed: boolean,
	standing: Standing
) =>
	h.div.class("desk-actions").children(
		standing.status !== "fulfilled" &&
			h.button
				.attr("type", "button")
				.class("btn btn-secondary btn-sm")
				.disabled(!hub.isOnline)
				.on("click", DeskPageMessage.ClickedSearchAgain({ work }))
				.children("Search again"),
		changeFormatView(h, work, hub.isOnline),
		correctView(h, work, isFixed, hub.isOnline),
		h.button
			.attr("type", "button")
			.class("btn btn-danger-ghost btn-sm")
			.disabled(!hub.isOnline)
			.on(
				"click",
				DeskPageMessage.RequestedConfirm({
					action: ConfirmAction.Withdraw({ work, title }),
				})
			)
			.children("Withdraw")
	);

const changesOf = (
	reformatting: Option.Option<FormatChange>,
	work: string
): Option.Option<FormatChange> =>
	Option.filter(reformatting, (change) => change.work === work);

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
	const standing = standingOf(hub, work, book);
	const isOpen = standing.status !== "fulfilled";

	return h.li
		.key(work)
		.id(wantHeadingOf(work))
		.class("desk-item")
		.attr("tabindex", "-1")
		.children(
			headingView(
				h,
				work,
				book,
				catalogued,
				correcting,
				hub.isOnline,
				standing
			),
			h.p
				.class("desk-meta")
				.children(formatNoteOf(standing.format, standing.owned)),
			recordingView(h, catalogued),
			isOpen && noteView(h, book),
			isOpen && missingView(h, work, missing),
			Option.match(changesOf(model.desk.reformatting, work), {
				onSome: (change) => reformatView(h, change, hub.isOnline),
				onNone: () =>
					actionsView(
						h,
						hub,
						work,
						titleOf(book, catalogued),
						isOnTheShelf(hub, work, standing.owned) ||
							Option.isSome(correcting),
						standing
					),
			}),
			isOpen &&
				offersView(
					h,
					{
						work,
						book,
						isOnline: hub.isOnline,
						isNamed: Option.isNone(missing),
					},
					standing.needed
				)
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
			formatPickerView(h, {
				name: WANT_FORMAT,
				format: model.desk.format,
				isDisabled: !hub.isOnline,
				onPick: (format) => DeskPageMessage.PickedWantFormat({ format }),
			}),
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

const manualView = (h: H, hub: HubShared, model: DeskPageModel) => {
	const isOpen = model.search.isManualOpen;

	return h.div.class("desk-manual").children(
		manualToggleView(h, isOpen),
		h.div
			.id(MANUAL_FORM_ID)
			.attr("hidden", isOpen ? undefined : "")
			.children(isOpen && formView(h, hub, model))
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

const releasesStripView = (h: H, hub: HubShared, model: DeskPageModel) => {
	const summary = Option.match(hub.wanted, {
		onNone: () => "",
		onSome: ({ watches }) => newReleasesSummaryOf(watches),
	});

	return (
		summary !== "" &&
		model.deskUi.tab === "wants" &&
		h.div
			.class("activity-strip")
			.children(
				h.span.children(summary),
				h.button
					.attrs({ type: "button", "aria-label": "View new releases" })
					.class("btn btn-ghost btn-sm")
					.on("click", DeskPageMessage.ClickedViewWatching())
					.children("View →")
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
						body: "Search for a title or an author above, then find offers for a book and follow it to the shelf.",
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

const watchingPanelView = (h: H, hub: HubShared, model: DeskPageModel) =>
	Option.match(hub.wanted, {
		onNone: () => [unopenedView(h, hub)],
		onSome: ({ watches }) => watchingView(h, hub, model, watches),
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
		onSome: ({ wants, grabs, watches }) =>
			Match.value(model.deskUi.tab).pipe(
				Match.when(
					"wants",
					() =>
						`${countedOf(Object.keys(wants).length, "book", "books")} wanted`
				),
				Match.when("grabs", () =>
					countedOf(Object.keys(grabs).length, "grab", "grabs")
				),
				Match.when("watching", () =>
					countedOf(
						newReleasesOf(watches).length,
						"new release",
						"new releases"
					)
				),
				Match.exhaustive
			),
	});

const busyOf = (isBusy: boolean) => (isBusy ? "true" : "false");

const panelView = (h: H, active: DeskTab, tab: DeskTab, isOpening: boolean) =>
	h.section.id(PANEL_ID[tab]).attrs({
		role: "tabpanel",
		"aria-labelledby": DESK_TAB_ID[tab],
		"aria-busy": busyOf(isOpening),
		hidden: tab === active ? undefined : "",
	});

const adminDeskView = (
	h: H,
	hub: HubShared,
	model: DeskPageModel,
	found: Parameters<typeof searchResultsView>[3]
) => {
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

	const watchCount = Option.map(
		hub.wanted,
		({ watches }) => Object.keys(watches).length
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
				searchFormView(h, hub, model),
				manualView(h, hub, model),
				problemView(h, model),
				searchResultsView(h, hub, model, found),
				activityView(h, hub, model),
				releasesStripView(h, hub, model),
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
								.children(labelOf("Grabs", grabCount)),
							deskTabs
								.tab({
									element: h.button.class("segmented-btn"),
									value: "watching",
								})
								.id(DESK_TAB_ID.watching)
								.attr("aria-controls", PANEL_ID.watching)
								.children(labelOf("Watching", watchCount))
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
				panelView(h, tab, "watching", isOpening).children(
					watchingPanelView(h, hub, model)
				),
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
				UnwatchAuthor: ({ author, name }) =>
					$.combine(closingConfirm, unwatching(author, name)),
				Realign: () => $.evolve({ confirm: Option.none() }),
				Remake: () => $.evolve({ confirm: Option.none() }),
				RemoveCopy: () => $.evolve({ confirm: Option.none() }),
				RemoveImport: () => $.evolve({ confirm: Option.none() }),
				RemoveSpeech: () => $.evolve({ confirm: Option.none() }),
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
		ChangedDeskQuery: changedDeskQuery,
		SubmittedDeskQuery: submittedDeskQuery,
		ClearedDeskQuery: clearedDeskQuery,
		PickedSearchFormat: pickedSearchFormat,
		ClickedSearchCatalogueAgain: clickedSearchCatalogueAgain,
		ClickedFindOffers: clickedFindOffers,
		ClickedViewWant: clickedViewWant,
		ToggledManualForm: toggledManualForm,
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
		PickedWantFormat: ($, { format }) =>
			$.evolve({ desk: (desk) => ({ ...desk, format }) }),
		SubmittedWant: submittedWant,
		MintedWork: mintedWork,
		ClickedSearchAgain: clickedSearchAgain,
		ClickedChangeFormat: clickedChangeFormat,
		PickedFormat: pickedFormat,
		SubmittedFormat: submittedFormat,
		ClickedCancelFormat: clickedCancelFormat,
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
		ClickedViewWatching: ($) =>
			$.evolve({ deskUi: (ui) => ({ ...ui, tab: "watching" as const }) }).run(
				FocusOnDesk.make({ id: DESK_TAB_ID.watching })
			),
		ClickedFindRelease: clickedFindRelease,
		MintedRelease: mintedRelease,
		AnsweredReleaseWant: answeredReleaseWant,
		ClickedDismissRelease: clickedDismissRelease,
		AnsweredDismissal: answeredDismissal,
		ChangedHub: changedHub,
		RequestedConfirm: ($, { action }) =>
			$.evolve({ confirm: Option.some(action) }),
		ConfirmedAction: confirmedAction,
		CancelledConfirm: ($) => $.evolve({ confirm: Option.none() }),
		ReceivedDeskOutcome: receivedDeskOutcome,
	},
	head: () => [Head.title("The desk · Prosody")],
	view: (h, model) =>
		isAdminIn(h.reads.hub)
			? adminDeskView(h, h.reads.hub, model, h.queries.catalogue)
			: adminsOnlyView(h),
});
