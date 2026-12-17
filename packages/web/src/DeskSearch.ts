import { comparableName } from "@prosody/domain/Library/Catalogue";
import type {
	CatalogueAuthorHit,
	CatalogueBook,
	CatalogueSearchResult,
} from "@prosody/domain/Library/Catalogue";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command } from "effect/ui";
import type { Html } from "effect/ui/html";

import {
	CatalogueMatch,
	catalogueMatcherOf,
	isLibraryReady,
	matchCatalogueBook,
} from "./CatalogueMatch.ts";
import {
	bookActionsView,
	booksSkeletonView,
	countOf,
	pictureView,
	placeOf,
} from "./CatalogueParts.ts";
import { SearchCatalogueAgain } from "./CatalogueQueries.ts";
import {
	changeDesk,
	changeSearch,
	DeskPageDef,
	DeskPageMessage,
	FocusOnDesk,
	MintWork,
	withProblem,
} from "./DeskUpdate.ts";
import type { DeskPageModel } from "./DeskUpdate.ts";
import { formatPickerView } from "./Formatting.ts";
import { HubKey } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { closeIcon, searchIcon } from "./Icons.ts";
import type { DeskSearch } from "./Model.ts";
import { WantBook } from "./Prosody.ts";
import { authorHref } from "./Route.ts";
import {
	addedOf,
	clearProblem,
	OFFLINE_PROBLEM,
	toastOf,
	toOutcome,
	wantHeadingOf,
} from "./Wants.ts";

type H = Html.H<DeskPageMessage>;

export const DESK_SEARCH_ID = "desk-search";

export const SEARCH_FORMAT = "search-format";

export const MANUAL_FORM_ID = "desk-manual-form";

export const BLANK_QUERY = "Enter a title or an author to search for.";

const MOST_LETTERS = 200;

const SEARCH_OFFLINE =
	"Can't reach the catalogue. Your search is still in the box.";

const searched = (model: DeskPageModel, query: string): DeskPageModel =>
	changeSearch(clearProblem(model), (search) => ({
		...search,
		query,
		submitted: query,
	}));

export const changedDeskQuery = DeskPageDef.update(
	"ChangedDeskQuery",
	($, { value }) => {
		const typed = changeSearch($.model, (search) => ({
			...search,
			query: value,
		}));

		return value.trim() === ""
			? typed
			: changeDesk(typed, (desk) => ({
					...desk,
					problem: Option.filter(
						desk.problem,
						(problem) => problem !== BLANK_QUERY
					),
				}));
	}
);

export const submittedDeskQuery = DeskPageDef.update(
	"SubmittedDeskQuery",
	($) => {
		const query = $.model.search.query.trim();

		if (query === "") {
			return $.set(withProblem($.model, BLANK_QUERY)).run(
				FocusOnDesk.make({ id: DESK_SEARCH_ID })
			);
		}

		if (!$.reads.hub.isOnline) {
			return withProblem($.model, SEARCH_OFFLINE);
		}

		const step = $.set(searched($.model, query));

		return query === $.model.search.submitted &&
			AsyncResult.isFailure($.queries.catalogue)
			? step.run(SearchCatalogueAgain.make({ q: query }))
			: step;
	}
);

export const clearedDeskQuery = DeskPageDef.update("ClearedDeskQuery", ($) =>
	$.set(searched($.model, "")).run(FocusOnDesk.make({ id: DESK_SEARCH_ID }))
);

export const pickedSearchFormat = DeskPageDef.update(
	"PickedSearchFormat",
	($, { format }) => changeSearch($.model, (search) => ({ ...search, format }))
);

export const clickedSearchCatalogueAgain = DeskPageDef.update(
	"ClickedSearchCatalogueAgain",
	($) =>
		$.reads.hub.isOnline && $.model.search.submitted !== ""
			? $.run(
					SearchCatalogueAgain.make({ q: $.model.search.submitted }),
					FocusOnDesk.make({ id: DESK_SEARCH_ID })
				)
			: $.model
);

export const toggledManualForm = DeskPageDef.update("ToggledManualForm", ($) =>
	changeSearch($.model, (search) => ({
		...search,
		isManualOpen: !search.isManualOpen,
	}))
);

export const clickedViewWant = DeskPageDef.update(
	"ClickedViewWant",
	($, { work }) =>
		$.evolve({ deskUi: (ui) => ({ ...ui, tab: "wants" as const }) }).run(
			FocusOnDesk.make({ id: wantHeadingOf(work) })
		)
);

const isReady = (hub: HubShared): boolean =>
	hub.isOnline && isLibraryReady(hub);

export const clickedFindOffers = DeskPageDef.update(
	"ClickedFindOffers",
	($, { key, title, author }) => {
		const { hub } = $.reads;
		const { search } = $.model;

		if (!hub.isOnline) {
			return withProblem($.model, OFFLINE_PROBLEM);
		}

		if (!isReady(hub) || search.asked.includes(key)) {
			return $.model;
		}

		const named = { title, author };

		const asked = $.set(
			changeSearch(clearProblem($.model), (current) => ({
				...current,
				asked: [...current.asked, key],
			}))
		).evolve({ deskUi: (ui) => ({ ...ui, tab: "wants" as const }) });

		return CatalogueMatch.match(matchCatalogueBook(hub, title, author), {
			OnShelfBoth: () => $.model,
			AlreadyWanted: () => $.model,
			OnShelfOne: ({ work, missing }) =>
				asked
					.run(
						WantBook.make({
							input: { work, title, author, format: missing },
						}).pipe(Command.map(toOutcome))
					)
					.send(HubKey, toastOf(addedOf(named, missing))),
			Available: ({ work }) =>
				(work === null
					? asked.run(MintWork.make({ title, author, format: search.format }))
					: asked.run(
							WantBook.make({
								input: { work, title, author, format: search.format },
							}).pipe(Command.map(toOutcome))
						)
				).send(HubKey, toastOf(addedOf(named, search.format))),
		});
	}
);

const searchBoxView = (
	h: H,
	search: DeskSearch,
	isOnline: boolean,
	isBlank: boolean
) =>
	h.div.class("search-wrap desk-search-box").children(
		h.span.class("search-icon").children(searchIcon(h)),
		h.label
			.class("sr-only")
			.attr("for", DESK_SEARCH_ID)
			.children("Search for a book or an author"),
		h.input
			.id(DESK_SEARCH_ID)
			.class("input")
			.attrs({
				type: "search",
				name: "q",
				placeholder: "Title or author…",
				autocomplete: "off",
				enterkeyhint: "search",
				maxlength: String(MOST_LETTERS),
				"aria-invalid": isBlank ? "true" : undefined,
			})
			.value(search.query)
			.disabled(!isOnline)
			.on("input", ({ value }) => DeskPageMessage.ChangedDeskQuery({ value })),
		h.button
			.attrs({
				type: "button",
				"aria-label": "Clear search",
				hidden: search.query === "" && search.submitted === "" ? "" : undefined,
			})
			.class("search-clear")
			.on("click", DeskPageMessage.ClearedDeskQuery())
			.children(closeIcon(h))
	);

export const searchFormView = (h: H, hub: HubShared, model: DeskPageModel) =>
	h.form
		.class("desk-search")
		.attrs({ role: "search", novalidate: "", "aria-label": "Find a book" })
		.on("submit", DeskPageMessage.SubmittedDeskQuery())
		.children(
			h.div
				.class("desk-search-row")
				.children(
					searchBoxView(
						h,
						model.search,
						hub.isOnline,
						Option.contains(model.desk.problem, BLANK_QUERY)
					),
					h.button
						.attr("type", "submit")
						.class("btn btn-primary desk-search-go")
						.disabled(!hub.isOnline)
						.children("Search")
				),
			formatPickerView(h, {
				name: SEARCH_FORMAT,
				format: model.search.format,
				isDisabled: !hub.isOnline,
				onPick: (format) => DeskPageMessage.PickedSearchFormat({ format }),
			})
		);

const distinctAuthors = (
	authors: ReadonlyArray<CatalogueAuthorHit>
): ReadonlyArray<CatalogueAuthorHit> => {
	const names = authors.map(({ name }) => comparableName(name));

	return authors.filter(
		({ name }, index) => names.indexOf(comparableName(name)) === index
	);
};

const authorView = (h: H, author: CatalogueAuthorHit, isOnline: boolean) => {
	const inner = [
		h.span.attr("dir", "auto").children(author.name),
		author.bookCount !== null &&
			h.span
				.class("author-count")
				.children(countOf(author.bookCount, "book", "books")),
	];

	return h.li
		.key(author.id)
		.children(
			isOnline
				? h.a.class("chip").attr("href", authorHref(author.id)).children(inner)
				: h.span.class("chip is-inert").children(inner)
		);
};

const authorsView = (
	h: H,
	authors: ReadonlyArray<CatalogueAuthorHit>,
	isOnline: boolean
) =>
	authors.length > 0 &&
	h.div.children(
		h.h2.class("results-heading").children("Authors"),
		h.ul
			.class("author-hits")
			.children(
				distinctAuthors(authors).map((author) =>
					authorView(h, author, isOnline)
				)
			)
	);

interface Offered {
	readonly book: CatalogueBook;
	readonly match: CatalogueMatch;
	readonly isReady: boolean;
	readonly isAsked: boolean;
}

export const viewWantView = (h: H, title: string, work: string) =>
	h.button
		.attrs({ type: "button", "aria-label": `View want: ${title}` })
		.class("btn btn-ghost btn-sm")
		.on("click", DeskPageMessage.ClickedViewWant({ work }))
		.children("View want");

const bookView = (h: H, offered: Offered) => {
	const { book } = offered;

	return h.li
		.key(book.key)
		.class("catalogue-book")
		.children(
			pictureView(h, { name: book.title, src: book.cover }),
			h.div.class("catalogue-book-body").children(
				h.h3
					.class("catalogue-book-title")
					.attr("dir", "auto")
					.children(book.title),
				h.p
					.class("desk-meta")
					.attr("dir", "auto")
					.children(
						book.year === null ? book.author : `${book.author} · ${book.year}`
					),
				book.series !== null &&
					h.span
						.class("badge catalogue-series")
						.attr("dir", "auto")
						.children(`${book.series.name} ${placeOf(book.series)}`.trim()),
				bookActionsView(h, {
					title: book.title,
					match: offered.match,
					isReady: offered.isReady,
					isAsked: offered.isAsked,
					onFind: DeskPageMessage.ClickedFindOffers({
						key: book.key,
						title: book.title,
						author: book.author,
					}),
					wantedView: (work) => [viewWantView(h, book.title, work)],
				})
			)
		);
};

const booksView = (
	h: H,
	hub: HubShared,
	search: DeskSearch,
	books: ReadonlyArray<CatalogueBook>
) => {
	const matchOf = catalogueMatcherOf(hub);

	return (
		books.length > 0 &&
		h.div.children(
			h.h2.class("results-heading").children("Books"),
			h.ul.class("catalogue-books").children(
				books.map((book) =>
					bookView(h, {
						book,
						match: matchOf(book.title, book.author),
						isReady: isReady(hub),
						isAsked: search.asked.includes(book.key),
					})
				)
			)
		)
	);
};

const failedView = (h: H, reason: string, isOnline: boolean) =>
	h.div
		.class("banner banner-danger")
		.attr("role", "alert")
		.children(
			h.span.children(reason),
			h.button
				.attr("type", "button")
				.class("btn btn-secondary btn-sm")
				.disabled(!isOnline)
				.on("click", DeskPageMessage.ClickedSearchCatalogueAgain())
				.children("Try again")
		);

const NO_REASON = "The catalogue did not answer. Try again in a moment.";

type Found = AsyncResult.AsyncResult<CatalogueSearchResult, string>;

const isLoading = (found: Found): boolean =>
	AsyncResult.isInitial(found) ||
	(AsyncResult.isFailure(found) && found.waiting);

const foundSummaryOf = (
	{ books, authors }: CatalogueSearchResult,
	submitted: string
): string => {
	if (books.length === 0 && authors.length === 0) {
		return `No books found for “${submitted}”. Check the spelling, or enter the title and author manually.`;
	}

	const counted = [
		countOf(books.length, "book", "books"),
		countOf(distinctAuthors(authors).length, "author", "authors"),
	];

	return `${counted.join(" and ")} for “${submitted}”`;
};

const summaryOf = (search: DeskSearch, found: Found): string => {
	if (search.submitted === "") {
		return "";
	}

	if (isLoading(found)) {
		return `Searching for “${search.submitted}”…`;
	}

	return AsyncResult.isSuccess(found)
		? foundSummaryOf(found.value, search.submitted)
		: "";
};

const resultsBodyView = (
	h: H,
	hub: HubShared,
	search: DeskSearch,
	found: Found
) =>
	isLoading(found)
		? booksSkeletonView(h)
		: AsyncResult.match(found, {
				onInitial: () => booksSkeletonView(h),
				onFailure: () =>
					failedView(
						h,
						Option.getOrElse(AsyncResult.error(found), () => NO_REASON),
						hub.isOnline
					),
				onSuccess: ({ value }) =>
					h.div.children(
						authorsView(h, value.authors, hub.isOnline),
						booksView(h, hub, search, value.books)
					),
			});

export const searchResultsView = (
	h: H,
	hub: HubShared,
	model: DeskPageModel,
	found: Found
) =>
	h.section
		.class("desk-results")
		.attrs({
			"aria-label": "Search results",
			"aria-busy":
				model.search.submitted !== "" && isLoading(found) ? "true" : "false",
		})
		.children(
			h.p
				.class("desk-results-summary")
				.attrs({ role: "status", dir: "auto" })
				.children(summaryOf(model.search, found)),
			model.search.submitted !== "" &&
				resultsBodyView(h, hub, model.search, found)
		);

export const manualToggleView = (h: H, isOpen: boolean) =>
	h.button
		.attrs({
			type: "button",
			"aria-expanded": isOpen ? "true" : "false",
			"aria-controls": MANUAL_FORM_ID,
		})
		.class("btn btn-ghost btn-sm desk-manual-toggle")
		.on("click", DeskPageMessage.ToggledManualForm())
		.children("Enter title and author manually");
