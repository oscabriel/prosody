import type { WantedKind } from "@prosody/domain/Acquisition/WantedFormat";
import { ImportFormat, ImportKind } from "@prosody/domain/Import/Import.id";
import type { ImportPreview } from "@prosody/domain/Import/ImportMeta";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Match, Option, Schema } from "effect";
import { Head, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { HubShared } from "./HubContract.ts";
import {
	alertIcon,
	audioIcon,
	closeIcon,
	gridIcon,
	keptIcon,
	listIcon,
	pagesIcon,
	searchIcon,
	syncedIcon,
	textIcon,
} from "./Icons.ts";
import { sourceLinkOf, sourceNameOf } from "./ImportSource.ts";
import { ShelfSort } from "./Model.ts";
import { lastReadOf } from "./Nightstand.ts";
import { sizeIn } from "./OnDevice.ts";
import { isAdmin, isSignedIn } from "./Readers.ts";
import { authorLookupHref, deskPath, roomHref } from "./Route.ts";
import { receivedShare, TakeShare } from "./Share.ts";
import {
	booksOf,
	chipsOf,
	countOf,
	isAvailable,
	isKept,
	isKeptOnly,
	isSifted,
	KIND_LABEL,
	listedBooks,
	nightstandBooks,
	offlineNotice,
	readOf,
	rowStatusOf,
	statusOf,
} from "./ShelfBooks.ts";
import type {
	BookKind,
	BookStatus,
	ShelfBook,
	ShelfSift,
} from "./ShelfBooks.ts";
import {
	allocatedRetryKey,
	answeredSaveImport,
	changedImportByline,
	changedImportFormat,
	changedImportKind,
	changedImportLink,
	changedImportSource,
	changedImportText,
	chosePdf,
	removedPdf,
	changedImportTitle,
	chosePastingInstead,
	closedAddImport,
	confirmedSaveImport,
	failedImportFile,
	failedStageImport,
	loadedImportFile,
	openedAddImport,
	ReadImportFile,
	receivedStagedImport,
	requestedPreviewImport,
	returnedToImportDraft,
	selectedImportMode,
	stampedSaveImport,
} from "./ShelfImport.ts";
import {
	ADD_IMPORT_DIALOG_ID,
	ADD_IMPORT_TEXT_ID,
	clearedShelfFilters,
	clearedShelfQuery,
	FocusShelfSearch,
	INITIAL_SHELF_PAGE,
	SHELF_SEARCH_ID,
	selectedShelfLayout,
	shelfShortcuts,
	ShelfPageDef,
	ShelfPageMessage,
	wentOnline,
} from "./ShelfUpdate.ts";
import type {
	AddImportDraft,
	ImportMode,
	ShelfPageModel,
} from "./ShelfUpdate.ts";
import {
	answeredShelfWant,
	clickedWantMissing,
	EDITION_NOUN,
} from "./ShelfWant.ts";
import {
	badgeView,
	ConfirmBackdrop,
	coverView,
	emptyStateView,
	offlineBannerView,
} from "./Ui.ts";

export {
	ShelfPageEvents,
	ShelfPageMessage,
	ShelfPageModel,
	ShelfPageProps,
} from "./ShelfUpdate.ts";

type H = Html.H<ShelfPageMessage>;

const siftOf = (hub: HubShared, model: ShelfPageModel): ShelfSift => ({
	isOnline: hub.isOnline,
	shelfUi: model,
});

const kindIconView = (h: H, kind: BookKind) =>
	Match.value(kind).pipe(
		Match.when("synced", () => syncedIcon(h)),
		Match.when("audio", () => audioIcon(h)),
		Match.when("pages", () => pagesIcon(h)),
		Match.when("text", () => textIcon(h)),
		Match.orElse(() => [])
	);

const kindNoteView = (h: H, kind: BookKind) =>
	kind !== "unknown" &&
	kind !== "none" &&
	h.span.class("sr-only").children(KIND_LABEL[kind]);

const coverChipsView = (h: H, book: ShelfBook) => {
	if (book.state === "failed") {
		return [
			h.span
				.class("cover-chip is-danger")
				.attr("title", "Needs attention")
				.children(alertIcon(h)),
		];
	}

	return book.kind === "synced" ||
		book.kind === "audio" ||
		book.kind === "pages"
		? [
				h.span
					.class("cover-chip")
					.attr("title", KIND_LABEL[book.kind])
					.children(kindIconView(h, book.kind)),
			]
		: [];
};

const hasCover = (book: ShelfBook): boolean =>
	book.hasCover && (book.opens || isKept(book));

interface Asking {
	readonly canWant: boolean;
	readonly wanting: Option.Option<string>;
}

const askingOf = (hub: HubShared, model: ShelfPageModel): Asking => ({
	canWant: hub.isOnline && isAdmin(hub),
	wanting: model.wanting,
});

const EDITION_ICON = { text: textIcon, audio: audioIcon } as const;

const wantButtonView = (
	h: H,
	book: ShelfBook,
	edition: WantedKind,
	wanting: Option.Option<string>
) => {
	const isWanting = Option.contains(wanting, book.id);

	return h.button
		.attrs({
			type: "button",
			"aria-busy": isWanting ? "true" : undefined,
		})
		.disabled(Option.isSome(wanting))
		.class("book-want")
		.on(
			"click",
			ShelfPageMessage.ClickedWantMissing({
				work: WorkId.make(book.id),
				edition,
			})
		)
		.children(
			EDITION_ICON[edition](h, 14),
			h.span.children(
				isWanting
					? `Wanting ${EDITION_NOUN[edition]}…`
					: `Want ${EDITION_NOUN[edition]}`
			),
			h.span.class("sr-only").attr("dir", "auto").children(` for ${book.title}`)
		);
};

const wantView = (h: H, book: ShelfBook, asking: Asking) =>
	asking.canWant &&
	Option.getOrUndefined(
		Option.map(book.missing, (edition) =>
			wantButtonView(h, book, edition, asking.wanting)
		)
	);

const STATE_CLASS = {
	muted: "book-card-state",
	ok: "book-card-state is-ok",
	danger: "book-card-state is-danger",
};

const cardStatusView = (h: H, status: Option.Option<BookStatus>) =>
	Option.getOrUndefined(
		Option.map(status, ({ text, tone, isKept: hasKeptMark }) =>
			h.span
				.class(STATE_CLASS[tone])
				.children(hasKeptMark && keptIcon(h), h.span.children(text))
		)
	);

const hasAuthorLink = (book: ShelfBook, asking: Asking): boolean =>
	!book.isPersonal && asking.canWant && book.author.trim() !== "";

const authorLinkView = (h: H, book: ShelfBook, className: string) =>
	h.a
		.class(className, "author-link")
		.attrs({
			href: authorLookupHref(book.author),
			dir: "auto",
			title: book.author,
		})
		.children(book.author);

const cardView = (h: H, book: ShelfBook, isOnline: boolean, asking: Asking) => {
	const isOpenable = isAvailable(book, isOnline);
	const isLinked = hasAuthorLink(book, asking);
	const status = cardStatusView(h, statusOf(book, isOnline));

	const inner = [
		coverView(h, {
			work: book.id,
			title: book.title,
			hasCopy: hasCover(book),
			badges: coverChipsView(h, book),
		}),
		h.p
			.class("book-card-title")
			.attrs({ dir: "auto", title: book.title })
			.children(book.title),
		!isLinked &&
			h.p
				.class("book-card-author")
				.attrs({ dir: "auto", title: book.author })
				.children(book.author),
		kindNoteView(h, book.kind),
		!isLinked && status,
	];

	return h.li
		.key(book.id)
		.class(isOpenable ? "book-card" : "book-card is-inert")
		.children(
			isOpenable
				? h.a
						.class("book-card-link")
						.attr("href", roomHrefOf(book))
						.children(inner)
				: h.div
						.class("book-card-link")
						.attr("aria-disabled", "true")
						.children(inner),
			isLinked && authorLinkView(h, book, "book-card-author"),
			isLinked && status,
			wantView(h, book, asking)
		);
};

const TONE_BADGE = {
	muted: "neutral",
	ok: "ok",
	danger: "danger",
} as const;

const rowBadgesView = (h: H, book: ShelfBook, isOnline: boolean) => {
	const { text, tone } = rowStatusOf(book, isOnline);

	return [
		isKept(book) &&
			h.span
				.class("badge badge-ok")
				.attr("title", "Kept on this device")
				.children(
					keptIcon(h),
					h.span.class("sr-only").children("Kept on this device, "),
					h.span.children(sizeIn(book.keptBytes))
				),
		text !== "" && badgeView(h, text, TONE_BADGE[tone], false),
	];
};

const rowTitleView = (h: H, book: ShelfBook) =>
	h.p
		.class("book-row-title")
		.attrs({ dir: "auto", title: book.title })
		.children(book.title);

const rowCoverView = (h: H, book: ShelfBook) =>
	coverView(h, {
		work: book.id,
		title: book.title,
		hasCopy: hasCover(book),
		badges: [],
	});

const linkedRowView = (h: H, book: ShelfBook, isOnline: boolean) =>
	h.div.class("book-row-inner is-linked").children(
		rowCoverView(h, book),
		h.div.class("book-row-main").children(
			isAvailable(book, isOnline)
				? h.a
						.class("book-row-title book-row-open")
						.attrs({
							href: roomHrefOf(book),
							dir: "auto",
							title: book.title,
						})
						.children(book.title)
				: rowTitleView(h, book),
			authorLinkView(h, book, "book-row-author")
		),
		h.div.class("book-row-end").children(rowBadgesView(h, book, isOnline))
	);

const plainRowView = (h: H, book: ShelfBook, isOnline: boolean) => {
	const inner = [
		rowCoverView(h, book),
		h.div
			.class("book-row-main")
			.children(
				rowTitleView(h, book),
				h.p
					.class("book-row-author")
					.attrs({ dir: "auto", title: book.author })
					.children(book.author)
			),
		h.div.class("book-row-end").children(rowBadgesView(h, book, isOnline)),
	];

	return isAvailable(book, isOnline)
		? h.a
				.class("book-row-inner book-row-link")
				.attr("href", roomHrefOf(book))
				.children(inner)
		: h.div
				.class("book-row-inner")
				.attr("aria-disabled", "true")
				.children(inner);
};

const rowView = (h: H, book: ShelfBook, isOnline: boolean, asking: Asking) =>
	h.li
		.key(book.id)
		.class(isAvailable(book, isOnline) ? "book-row" : "book-row is-inert")
		.children(
			hasAuthorLink(book, asking)
				? linkedRowView(h, book, isOnline)
				: plainRowView(h, book, isOnline),
			wantView(h, book, asking)
		);

const readBarView = (h: H, book: ShelfBook, isMissing: boolean) =>
	Option.getOrUndefined(
		Option.map(
			Option.filter(readOf(book), () => !isMissing),
			(percent) =>
				h.div.class("read-bar").children(
					h.span
						.class("read-bar-track")
						.attr("aria-hidden", "true")
						.children(
							h.span.class("read-bar-fill").style({ "--read": `${percent}%` })
						),
					h.span.class("read-bar-label tabular").children(`${percent}% read`)
				)
		)
	);

const nightstandCardView = (h: H, book: ShelfBook, isOnline: boolean) => {
	const isOpenable = isAvailable(book, isOnline);
	const isMissing = !isOnline && !isKept(book);

	const inner = [
		coverView(h, {
			work: book.id,
			title: book.title,
			hasCopy: hasCover(book),
			badges: [],
		}),
		h.div.class("nightstand-meta").children(
			h.p
				.class("nightstand-title")
				.attrs({ dir: "auto", title: book.title })
				.children(book.title),
			h.p
				.class("nightstand-author")
				.attrs({ dir: "auto", title: book.author })
				.children(book.author),
			h.div.class("nightstand-foot").children(
				kindIconView(h, book.kind),
				kindNoteView(h, book.kind),
				h.span
					.class("nightstand-foot-text")
					.children(
						isMissing ? "Not on this device" : lastReadOf(book.device, book.at)
					),
				isKept(book) &&
					h.span
						.class("kept-mark")
						.attr("title", `Kept on this device (${sizeIn(book.keptBytes)})`)
						.children(
							keptIcon(h),
							h.span.class("sr-only").children("Kept on this device")
						)
			),
			readBarView(h, book, isMissing)
		),
	];

	return isOpenable
		? h.a
				.key(book.id)
				.class("nightstand-card")
				.attr("href", roomHrefOf(book))
				.children(inner)
		: h.div
				.key(book.id)
				.class("nightstand-card is-inert")
				.attr("aria-disabled", "true")
				.children(inner);
};

const nightstandView = (
	h: H,
	sift: ShelfSift,
	books: ReadonlyArray<ShelfBook>
) => {
	const reading = nightstandBooks(sift, books);

	return (
		reading.length > 0 &&
		h.section
			.attr("aria-labelledby", "nightstand-heading")
			.children(
				h.div
					.class("section-head first")
					.children(
						h.h2
							.class("section-title")
							.id("nightstand-heading")
							.children("On the nightstand"),
						h.span
							.class("page-count tabular")
							.children(`${reading.length} reading`)
					),
				h.div
					.class("nightstand-rail")
					.children(
						reading.map((book) => nightstandCardView(h, book, sift.isOnline))
					)
			)
	);
};

const sortOf = (value: string): ShelfSort =>
	Schema.is(ShelfSort)(value) ? value : "recent";

const SORTS = [
	["recent", "Sort: Recent"],
	["author", "Sort: Author"],
	["title", "Sort: Title"],
] as const;

const pressedOf = (isPressed: boolean) => (isPressed ? "true" : "false");

const controlsView = (
	h: H,
	hub: HubShared,
	model: ShelfPageModel,
	books: ReadonlyArray<ShelfBook>
) => {
	const { query, sort, filter } = model;
	const layout = hub.shelfLayout;

	return h.div.class("shelf-controls").children(
		h.div.class("shelf-toolbar").children(
			h.div.class("search-wrap").children(
				h.span.class("search-icon").children(searchIcon(h)),
				h.label
					.class("sr-only")
					.attr("for", SHELF_SEARCH_ID)
					.children("Search books by title or author"),
				h.input
					.id(SHELF_SEARCH_ID)
					.class("input input-compact")
					.attrs({
						type: "search",
						placeholder: "Search title or author…",
						autocomplete: "off",
						"aria-keyshortcuts": "/",
					})
					.value(query)
					.on("input", ({ value }) =>
						ShelfPageMessage.ChangedShelfQuery({ value })
					),
				h.button
					.attrs({
						type: "button",
						"aria-label": "Clear search",
						hidden: query === "" ? "" : undefined,
					})
					.class("search-clear")
					.on("click", ShelfPageMessage.ClearedShelfQuery())
					.children(closeIcon(h))
			),
			h.div.class("shelf-toolbar-right").children(
				h.select
					.id("shelf-sort")
					.class("select select-compact")
					.attr("aria-label", "Sort books")
					.on("change", ({ value }) =>
						ShelfPageMessage.ChangedShelfSort({ sort: sortOf(value) })
					)
					.children(
						SORTS.map(([value, label]) =>
							h.option
								.attr("value", value)
								.selected(sort === value)
								.children(label)
						)
					),
				h.div
					.class("segmented")
					.attrs({ role: "group", "aria-label": "Library view" })
					.children(
						h.button
							.attrs({
								type: "button",
								"aria-label": "Grid view",
								"aria-keyshortcuts": "G",
								"aria-pressed": pressedOf(layout === "grid"),
							})
							.class("segmented-btn")
							.on(
								"click",
								ShelfPageMessage.SelectedShelfLayout({ layout: "grid" })
							)
							.children(gridIcon(h)),
						h.button
							.attrs({
								type: "button",
								"aria-label": "List view",
								"aria-keyshortcuts": "L",
								"aria-pressed": pressedOf(layout === "list"),
							})
							.class("segmented-btn")
							.on(
								"click",
								ShelfPageMessage.SelectedShelfLayout({ layout: "list" })
							)
							.children(listIcon(h))
					)
			)
		),
		h.div
			.class("chips")
			.attrs({ role: "group", "aria-label": "Filter library" })
			.children(
				chipsOf(books, filter).map((chip) =>
					h.button
						.key(chip.filter)
						.attrs({
							type: "button",
							"aria-pressed": pressedOf(filter === chip.filter),
						})
						.class("chip")
						.on(
							"click",
							ShelfPageMessage.SelectedShelfFilter({ filter: chip.filter })
						)
						.children(chip.label)
				)
			)
	);
};

const listingView = (
	h: H,
	hub: HubShared,
	model: ShelfPageModel,
	books: ReadonlyArray<ShelfBook>,
	listed: ReadonlyArray<ShelfBook>
) => {
	const sift = siftOf(hub, model);
	const asking = askingOf(hub, model);

	if (listed.length > 0) {
		return hub.shelfLayout === "grid"
			? h.ol
					.class("book-grid")
					.children(
						listed.map((book) => cardView(h, book, hub.isOnline, asking))
					)
			: h.ol
					.class("book-list")
					.children(
						listed.map((book) => rowView(h, book, hub.isOnline, asking))
					);
	}

	if (isKeptOnly(sift) && !isSifted(sift) && books.length > 0) {
		return emptyStateView(h, {
			level: 3,
			title: "Nothing kept on this device",
			body: "Books you keep on this device open here while you are offline.",
			action: [
				h.button
					.attr("type", "button")
					.class("btn btn-secondary")
					.on("click", ShelfPageMessage.ToggledOfflineAll())
					.children("Show all titles"),
			],
		});
	}

	return emptyStateView(h, {
		level: 3,
		title: "No matching books",
		body: "Nothing on the shelf matches your current search or filter.",
		action: [
			h.button
				.attr("type", "button")
				.class("btn btn-secondary")
				.on("click", ShelfPageMessage.ClearedShelfFilters())
				.children("Clear filters"),
		],
	});
};

const libraryView = (
	h: H,
	hub: HubShared,
	model: ShelfPageModel,
	books: ReadonlyArray<ShelfBook>
) => {
	const sift = siftOf(hub, model);
	const listed = listedBooks(sift, books);

	return h.section.attr("aria-labelledby", "library-heading").children(
		h.div.class("section-head").children(
			h.h2.class("section-title").id("library-heading").children("Every work"),
			h.span
				.class("page-count tabular")
				.attr("aria-live", "polite")
				.children(
					listed.length === books.length
						? ""
						: `${listed.length} of ${books.length}`
				)
		),
		controlsView(h, hub, model, books),
		listingView(h, hub, model, books, listed)
	);
};

const offlineView = (
	h: H,
	hub: HubShared,
	model: ShelfPageModel,
	books: ReadonlyArray<ShelfBook>
) =>
	!hub.isOnline &&
	offlineBannerView(h, offlineNotice(books, model.showAllOffline), [
		books.some((book) => !isKept(book)) &&
			h.button
				.attr("type", "button")
				.class("btn btn-secondary btn-sm")
				.on("click", ShelfPageMessage.ToggledOfflineAll())
				.children(model.showAllOffline ? "Kept only" : "Show all titles"),
	]);

const SKELETONS = ["82%", "74%", "88%", "70%", "80%", "76%"];

const IMPORT_KINDS: ReadonlyArray<readonly [ImportKind, string]> = [
	["article", "Article"],
	["note", "Note"],
	["post", "Post"],
	["document", "Document"],
];

const IMPORT_MODES: ReadonlyArray<readonly [ImportMode, string]> = [
	["link", "Link"],
	["text", "Text or file"],
];

const IMPORT_FORMATS: ReadonlyArray<readonly [ImportFormat, string]> = [
	["markdown", "Markdown"],
	["text", "Plain text"],
];

const canAddImport = (hub: HubShared): boolean =>
	hub.isOnline && isSignedIn(hub);

const addImportButtonView = (h: H) =>
	h.button
		.attr("type", "button")
		.class("btn btn-secondary btn-sm")
		.id("add-to-prosody-btn")
		.on("click", ShelfPageMessage.OpenedAddImport())
		.children("Add to Prosody");

const importKindOf = (value: string): ImportKind =>
	Schema.is(ImportKind)(value) ? value : "article";

const importFormatOf = (value: string): ImportFormat =>
	Schema.is(ImportFormat)(value) ? value : "markdown";

const countOfNoun = (count: number, noun: string): string =>
	`${count} ${noun}${count === 1 ? "" : "s"}`;

const imagesOf = ({ images = 0 }: ImportPreview): string =>
	images === 0 ? "" : `${countOfNoun(images, "image")} · `;

const sourceView = (h: H, source: string | null) =>
	Option.match(sourceLinkOf(source), {
		onNone: () => source,
		onSome: ({ href }) =>
			h.a
				.class("import-preview-source")
				.attrs({ href, target: "_blank", rel: "noopener noreferrer" })
				.children(sourceNameOf(source)),
	});

const pagesOf = ({ pages }: ImportPreview): string =>
	pages === undefined ? "" : `${countOfNoun(pages, "page")} · `;

const addImportPreviewView = (h: H, adding: AddImportDraft) =>
	Option.match(adding.staged, {
		onNone: () => [],
		onSome: ({ preview }) => [
			h.div.class("import-preview").children(
				h.p
					.class("import-preview-title")
					.attr("dir", "auto")
					.children(preview.title),
				(preview.byline !== null || preview.source !== null) &&
					h.p
						.class("import-preview-meta")
						.attr("dir", "auto")
						.children(
							preview.byline,
							preview.byline !== null && preview.source !== null && " · ",
							sourceView(h, preview.source)
						),
				h.p
					.class("import-preview-excerpt")
					.attr("dir", "auto")
					.children(preview.excerpt),
				h.p
					.class("import-preview-stats tabular")
					.children(
						`${countOfNoun(preview.sentences, "sentence")} · ${pagesOf(preview)}${imagesOf(preview)}Private to you`
					),
				(preview.missingImages ?? 0) > 0 &&
					h.p
						.class("import-preview-stats")
						.children(
							`${countOfNoun(preview.missingImages ?? 0, "image")} could not be saved. Any caption or description is kept.`
						)
			),
			Option.getOrUndefined(
				Option.map(adding.problem, (reason) =>
					h.p.class("import-error").attr("role", "alert").children(reason)
				)
			),
			h.div.class("dialog-actions").children(
				h.button
					.attr("type", "button")
					.class("btn btn-secondary")
					.disabled(adding.isSaving)
					.on("click", ShelfPageMessage.ReturnedToImportDraft())
					.children("Back to edit"),
				h.button
					.attr("type", "button")
					.class("btn btn-primary")
					.disabled(adding.isSaving)
					.on("click", ShelfPageMessage.ConfirmedSaveImport())
					.children(adding.isSaving ? "Saving…" : "Save to shelf")
			),
		],
	});

const importModeView = (h: H, adding: AddImportDraft) =>
	h.div
		.class("segmented import-mode")
		.attrs({ role: "group", "aria-label": "What to add" })
		.children(
			IMPORT_MODES.map(([mode, label]) =>
				h.button
					.attrs({
						type: "button",
						"aria-pressed": adding.mode === mode ? "true" : "false",
					})
					.class("segmented-btn")
					.on("click", ShelfPageMessage.SelectedImportMode({ mode }))
					.children(label)
			)
		);

const addImportLinkView = (h: H, adding: AddImportDraft) =>
	h.form
		.class("import-form")
		.attrs({ novalidate: "", "aria-label": "Save an article from a link" })
		.on("submit", ShelfPageMessage.RequestedPreviewImport())
		.children(
			h.label.class("import-field").children(
				h.span.class("import-label").children("Article link"),
				h.input
					.class("input")
					.attrs({
						type: "text",
						inputmode: "url",
						autocapitalize: "off",
						autocomplete: "off",
						spellcheck: "false",
						placeholder: "https://example.com/article",
					})
					.value(adding.link)
					.on("input", ({ value }) =>
						ShelfPageMessage.ChangedImportLink({ value })
					)
			),
			h.p
				.class("import-hint")
				.children(
					"Prosody saves its own copy, so you can read it even if the page changes or disappears."
				),
			Option.getOrUndefined(
				Option.map(adding.problem, (reason) =>
					h.div
						.class("import-problem")
						.children(
							h.p.class("import-error").attr("role", "alert").children(reason),
							h.button
								.attr("type", "button")
								.class("btn btn-secondary btn-sm")
								.on("click", ShelfPageMessage.ChosePastingInstead())
								.children("Paste the text instead")
						)
				)
			),
			h.div.class("dialog-actions").children(
				h.button
					.attr("type", "button")
					.class("btn btn-secondary")
					.on("click", ShelfPageMessage.ClosedAddImport())
					.children("Cancel"),
				h.button
					.attrs({
						type: "submit",
						"aria-busy": adding.isStaging ? "true" : "false",
					})
					.class("btn btn-primary")
					.disabled(adding.isStaging)
					.children(adding.isStaging ? "Fetching the page…" : "Preview")
			)
		);

const addImportTextView = (h: H, adding: AddImportDraft) =>
	h.div.class("import-form").children(
		h.div.class("import-form-row").children(
			h.label.class("import-field").children(
				h.span.class("import-label").children("Format"),
				h.select
					.class("select select-compact")
					.on("change", ({ value }) =>
						ShelfPageMessage.ChangedImportFormat({
							format: importFormatOf(value),
						})
					)
					.children(
						IMPORT_FORMATS.map(([value, label]) =>
							h.option
								.attr("value", value)
								.selected(adding.format === value)
								.children(label)
						)
					)
			),
			h.label.class("import-field").children(
				h.span.class("import-label").children("Kind"),
				h.select
					.class("select select-compact")
					.on("change", ({ value }) =>
						ShelfPageMessage.ChangedImportKind({ kind: importKindOf(value) })
					)
					.children(
						IMPORT_KINDS.map(([value, label]) =>
							h.option
								.attr("value", value)
								.selected(adding.kind === value)
								.children(label)
						)
					)
			),
			h.label.class("import-file-btn btn btn-secondary btn-sm").children(
				h.span.children("Choose file"),
				h.input
					.class("sr-only")
					.attrs({
						type: "file",
						accept:
							".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf",
					})
					.onMount(ReadImportFile())
			)
		),
		h.label.class("import-field").children(
			h.span.class("import-label").children("Text or Markdown"),
			h.textarea
				.id(ADD_IMPORT_TEXT_ID)
				.class("input import-textarea")
				.attrs({
					rows: "8",
					placeholder: "Paste an essay, note, or Markdown here…",
				})
				.value(adding.text)
				.on("input", ({ value }) =>
					ShelfPageMessage.ChangedImportText({ value })
				)
		),
		h.div.class("import-meta-grid").children(
			h.label.class("import-field").children(
				h.span.class("import-label").children("Title (optional)"),
				h.input
					.class("input input-compact")
					.attrs({ type: "text", placeholder: "Inferred from first heading" })
					.value(adding.title)
					.on("input", ({ value }) =>
						ShelfPageMessage.ChangedImportTitle({ value })
					)
			),
			h.label.class("import-field").children(
				h.span.class("import-label").children("Byline (optional)"),
				h.input
					.class("input input-compact")
					.attrs({ type: "text", placeholder: "Author or writer" })
					.value(adding.byline)
					.on("input", ({ value }) =>
						ShelfPageMessage.ChangedImportByline({ value })
					)
			),
			h.label.class("import-field").children(
				h.span.class("import-label").children("Source (optional)"),
				h.input
					.class("input input-compact")
					.attrs({ type: "text", placeholder: "Publication or site" })
					.value(adding.source)
					.on("input", ({ value }) =>
						ShelfPageMessage.ChangedImportSource({ value })
					)
			)
		),
		Option.getOrUndefined(
			Option.map(adding.problem, (reason) =>
				h.p.class("import-error").attr("role", "alert").children(reason)
			)
		),
		h.div.class("dialog-actions").children(
			h.button
				.attr("type", "button")
				.class("btn btn-secondary")
				.on("click", ShelfPageMessage.ClosedAddImport())
				.children("Cancel"),
			h.button
				.attr("type", "button")
				.class("btn btn-primary")
				.disabled(adding.isStaging)
				.on("click", ShelfPageMessage.RequestedPreviewImport())
				.children(adding.isStaging ? "Preparing preview…" : "Preview")
		)
	);

const addImportPdfView = (h: H, adding: AddImportDraft, file: File) =>
	h.form
		.class("import-form")
		.attrs({ novalidate: "", "aria-label": "Save a PDF" })
		.on("submit", ShelfPageMessage.RequestedPreviewImport())
		.children(
			h.div.class("import-form-row import-pdf").children(
				h.span
					.class("import-pdf-name")
					.attr("dir", "auto")
					.children(`${file.name} · ${sizeIn(file.size)}`),
				h.button
					.attr("type", "button")
					.class("btn btn-secondary btn-sm")
					.disabled(adding.isStaging)
					.on("click", ShelfPageMessage.RemovedPdf())
					.children("Remove")
			),
			h.label.class("import-field").children(
				h.span.class("import-label").children("Title (optional)"),
				h.input
					.class("input input-compact")
					.attrs({ type: "text", placeholder: "Taken from the first heading" })
					.value(adding.title)
					.on("input", ({ value }) =>
						ShelfPageMessage.ChangedImportTitle({ value })
					)
			),
			h.label.class("import-field").children(
				h.span.class("import-label").children("Author (optional)"),
				h.input
					.class("input input-compact")
					.attrs({ type: "text", placeholder: "Taken from the file, if named" })
					.value(adding.byline)
					.on("input", ({ value }) =>
						ShelfPageMessage.ChangedImportByline({ value })
					)
			),
			h.p
				.class("import-hint")
				.children(
					"Prosody takes the text out so you can read and listen to it, and keeps a picture of each page. Charts, tables and equations may only make sense on the original pages."
				),
			Option.getOrUndefined(
				Option.map(adding.problem, (reason) =>
					h.p.class("import-error").attr("role", "alert").children(reason)
				)
			),
			h.div.class("dialog-actions").children(
				h.button
					.attr("type", "button")
					.class("btn btn-secondary")
					.on("click", ShelfPageMessage.ClosedAddImport())
					.children("Cancel"),
				h.button
					.attrs({
						type: "submit",
						"aria-busy": adding.isStaging ? "true" : "false",
					})
					.class("btn btn-primary")
					.disabled(adding.isStaging)
					.children(adding.isStaging ? "Reading the PDF…" : "Preview")
			)
		);

const addImportDialogView = (h: H, adding: AddImportDraft) =>
	adding.isOpen &&
	h.dialog
		.id(ADD_IMPORT_DIALOG_ID)
		.class("confirm-dialog import-dialog")
		.attrs({ "aria-labelledby": "add-import-title" })
		.modal(true)
		.on("cancel", () => ShelfPageMessage.ClosedAddImport())
		.onMount(
			ConfirmBackdrop().pipe(
				Mount.map(() => ShelfPageMessage.ClosedAddImport())
			)
		)
		.children(
			h.div.class("confirm-dialog-panel import-dialog-panel").children(
				h.h2
					.class("dialog-title")
					.id("add-import-title")
					.children(
						Option.isSome(adding.staged)
							? "Review before saving"
							: "Add to Prosody"
					),
				h.p
					.class("dialog-body")
					.children("Saved privately to your shelf. Only you can read it."),
				Option.isSome(adding.staged)
					? addImportPreviewView(h, adding)
					: [
							importModeView(h, adding),
							adding.mode === "link"
								? addImportLinkView(h, adding)
								: Option.match(adding.pdf, {
										onNone: () => addImportTextView(h, adding),
										onSome: (file) => addImportPdfView(h, adding, file),
									}),
						]
			)
		);

const headerView = (h: H, status: string, showAdd: boolean) =>
	h.div
		.class("page-header")
		.children(
			h.h1.class("page-title").children("The shelf"),
			h.div
				.class("shelf-header-actions")
				.children(
					h.span
						.class("page-count tabular")
						.attr("aria-live", "polite")
						.children(status),
					showAdd && addImportButtonView(h)
				)
		);

const openingView = (h: H) =>
	h.section
		.attrs({ "aria-busy": "true", "aria-label": "Opening the shelf" })
		.children(
			headerView(h, "Opening the shelf…", false),
			h.div
				.class("book-grid")
				.attr("aria-hidden", "true")
				.children(
					SKELETONS.map((width) =>
						h.div
							.class("skel-card")
							.children(
								h.div.class("skeleton shelf-skel-cover"),
								h.div.class("skeleton shelf-skel-title").style({ width }),
								h.div.class("skeleton shelf-skel-author")
							)
					)
				)
		);

const unreachableOf = (hub: HubShared): string =>
	Option.match(hub.error, {
		onNone: () => "Can't reach the shelf",
		onSome: (reason) => `Can't reach the shelf: ${reason}`,
	});

const statusLineOf = (hub: HubShared, count: number): string =>
	Option.isSome(hub.error) || (Option.isNone(hub.shelf) && !hub.isOnline)
		? unreachableOf(hub)
		: countOf(count);

const roomHrefOf = (book: ShelfBook): string => roomHref(WorkId.make(book.id));

const shelfView = (h: H, hub: HubShared, model: ShelfPageModel) => {
	const books = booksOf(hub);

	const isUnreachable =
		Option.isNone(hub.shelf) && (!hub.isOnline || Option.isSome(hub.error));

	if (books.length === 0 && isUnreachable) {
		return h.div.children(
			offlineView(h, hub, model, books),
			emptyStateView(h, {
				level: 1,
				title: unreachableOf(hub),
				body: "Books you keep on this device open here while you are offline. The rest of the shelf returns when you are back.",
				action: [],
			})
		);
	}

	if (!hub.hasAnswered && Option.isNone(hub.shelf) && !isUnreachable) {
		return h.div.children(openingView(h));
	}

	if (books.length === 0) {
		return h.div.children(
			emptyStateView(h, {
				level: 1,
				title: "Nothing on the shelf yet",
				body: "Your library lives here. Books with text and audio joined are synced; books with one edition open to read, hear, or turn page by page. Each opens where you left it across your devices.",
				action: [
					canAddImport(hub) && addImportButtonView(h),
					h.a
						.class("btn btn-primary")
						.attr("href", deskPath)
						.children("Ask at the desk"),
				],
			}),
			addImportDialogView(h, model.adding)
		);
	}

	return h.div.children(
		headerView(h, statusLineOf(hub, books.length), canAddImport(hub)),
		offlineView(h, hub, model, books),
		nightstandView(h, siftOf(hub, model), books),
		libraryView(h, hub, model, books),
		addImportDialogView(h, model.adding)
	);
};

export const ShelfPage = ShelfPageDef.make({
	init: ($) => $.set(INITIAL_SHELF_PAGE).run(TakeShare.make()),
	update: {
		ChangedShelfQuery: ($, { value }) => $.evolve({ query: value }),
		ClearedShelfQuery: clearedShelfQuery,
		ClearedShelfFilters: clearedShelfFilters,
		ChangedShelfSort: ($, { sort }) => $.evolve({ sort }),
		SelectedShelfFilter: ($, { filter }) => $.evolve({ filter }),
		SelectedShelfLayout: selectedShelfLayout,
		ToggledOfflineAll: ($) => $.evolve({ showAllOffline: (shown) => !shown }),
		PressedSearchShortcut: ($) => $.set($.model).run(FocusShelfSearch.make()),
		WentOnline: wentOnline,
		ClickedWantMissing: clickedWantMissing,
		AnsweredShelfWant: answeredShelfWant,
		ReceivedShare: receivedShare,
		OpenedAddImport: openedAddImport,
		ClosedAddImport: closedAddImport,
		SelectedImportMode: selectedImportMode,
		ChangedImportLink: changedImportLink,
		ChosePastingInstead: chosePastingInstead,
		ChangedImportFormat: changedImportFormat,
		ChangedImportKind: changedImportKind,
		ChangedImportText: changedImportText,
		ChangedImportTitle: changedImportTitle,
		ChangedImportByline: changedImportByline,
		ChangedImportSource: changedImportSource,
		LoadedImportFile: loadedImportFile,
		ChosePdf: chosePdf,
		RemovedPdf: removedPdf,
		FailedImportFile: failedImportFile,
		RequestedPreviewImport: requestedPreviewImport,
		AllocatedRetryKey: allocatedRetryKey,
		ReceivedStagedImport: receivedStagedImport,
		FailedStageImport: failedStageImport,
		ReturnedToImportDraft: returnedToImportDraft,
		ConfirmedSaveImport: confirmedSaveImport,
		StampedSaveImport: stampedSaveImport,
		AnsweredSaveImport: answeredSaveImport,
	},
	subscriptions: () => [shelfShortcuts],
	head: () => [Head.title("Prosody")],
	view: (h, model) => shelfView(h, h.reads.hub, model),
});
