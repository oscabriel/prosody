import { comparableName } from "@prosody/domain/Library/Catalogue";
import type {
	CatalogueAuthorHit,
	CatalogueBook,
	CatalogueSearchResult,
	SeriesPosition,
} from "@prosody/domain/Library/Catalogue";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command } from "effect/ui";
import type { Html } from "effect/ui/html";

import {
	CatalogueMatch,
	catalogueMatcherOf,
	matchCatalogueBook,
} from "./CatalogueMatch.ts";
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
import { roomHref } from "./Route.ts";
import { badgeView, firstLetterOf, HideBrokenCover } from "./Ui.ts";
import {
	addedOf,
	clearProblem,
	OFFLINE_PROBLEM,
	toastOf,
	toOutcome,
	wantHeadingOf,
} from "./Wants.ts";
import { EDITION_LABEL } from "./WantStatus.ts";
import type { Edition } from "./WantStatus.ts";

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

export const clickedAuthorHit = DeskPageDef.update(
	"ClickedAuthorHit",
	($, { name }) =>
		$.reads.hub.isOnline
			? $.set(searched($.model, name)).run(
					FocusOnDesk.make({ id: DESK_SEARCH_ID })
				)
			: withProblem($.model, SEARCH_OFFLINE)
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
	hub.isOnline &&
	Option.isSome(hub.wanted) &&
	(Option.isSome(hub.shelf) || (hub.hasAnswered && Option.isNone(hub.error)));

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

const countOf = (count: number, one: string, many: string): string =>
	count === 1 ? `1 ${one}` : `${count} ${many}`;

const distinctAuthors = (
	authors: ReadonlyArray<CatalogueAuthorHit>
): ReadonlyArray<CatalogueAuthorHit> => {
	const names = authors.map(({ name }) => comparableName(name));

	return authors.filter(
		({ name }, index) => names.indexOf(comparableName(name)) === index
	);
};

const authorView = (
	h: H,
	author: CatalogueAuthorHit,
	submitted: string,
	isOnline: boolean
) =>
	h.li.key(author.id).children(
		h.button
			.attrs({
				type: "button",
				"aria-pressed":
					comparableName(author.name) === comparableName(submitted)
						? "true"
						: "false",
				title: `Search for books by ${author.name}`,
			})
			.class("chip")
			.disabled(!isOnline)
			.on("click", DeskPageMessage.ClickedAuthorHit({ name: author.name }))
			.children(
				h.span.attr("dir", "auto").children(author.name),
				author.bookCount !== null &&
					h.span
						.class("author-count")
						.children(countOf(author.bookCount, "book", "books"))
			)
	);

const authorsView = (
	h: H,
	authors: ReadonlyArray<CatalogueAuthorHit>,
	submitted: string,
	isOnline: boolean
) =>
	authors.length > 0 &&
	h.div.children(
		h.h2.class("results-heading").children("Authors"),
		h.ul
			.class("author-hits")
			.children(
				distinctAuthors(authors).map((author) =>
					authorView(h, author, submitted, isOnline)
				)
			)
	);

const seriesOf = ({ name, position }: SeriesPosition): string =>
	position === null || position.trim() === "" ? name : `${name} #${position}`;

const coverView = (h: H, book: CatalogueBook) =>
	h.div.class("cover-frame").children(
		h.span
			.class("cover-initial")
			.attr("aria-hidden", "true")
			.children(firstLetterOf(book.title)),
		book.cover !== null &&
			h.img
				.key(book.cover)
				.class("cover-img")
				.attrs({
					src: book.cover,
					alt: "",
					loading: "lazy",
					decoding: "async",
					referrerpolicy: "no-referrer",
				})
				.onMount(HideBrokenCover())
	);

interface Offered {
	readonly book: CatalogueBook;
	readonly match: CatalogueMatch;
	readonly isReady: boolean;
	readonly isAsked: boolean;
}

const findView = (
	h: H,
	{ book, isReady: isOpen, isAsked }: Offered,
	label: string
) =>
	h.button
		.attrs({
			type: "button",
			"aria-label": `${isAsked ? "Adding" : label}: ${book.title}`,
			"aria-disabled": isAsked ? "true" : undefined,
		})
		.class("btn btn-secondary btn-sm")
		.disabled(!isOpen)
		.on(
			"click",
			DeskPageMessage.ClickedFindOffers({
				key: book.key,
				title: book.title,
				author: book.author,
			})
		)
		.children(isAsked ? "Adding…" : label);

const FIND_LABEL: Readonly<Record<Edition, string>> = {
	text: "Find ebook",
	audio: "Find audiobook",
};

const bookActionsView = (h: H, offered: Offered) => {
	const { book } = offered;
	const actions = h.div.class("catalogue-actions");

	return CatalogueMatch.match(offered.match, {
		OnShelfBoth: ({ work }) =>
			actions.children(
				badgeView(h, "On shelf", "ok", false),
				h.a
					.class("btn btn-ghost btn-sm")
					.attrs({ href: roomHref(work), "aria-label": `Open: ${book.title}` })
					.children("Open")
			),
		OnShelfOne: ({ owned, missing }) =>
			actions.children(
				badgeView(h, `${EDITION_LABEL[owned]} on shelf`, "ok", false),
				findView(h, offered, FIND_LABEL[missing])
			),
		AlreadyWanted: ({ work }) =>
			actions.children(
				badgeView(h, "Wanted", "ink", false),
				h.button
					.attrs({
						type: "button",
						"aria-label": `View want: ${book.title}`,
					})
					.class("btn btn-ghost btn-sm")
					.on("click", DeskPageMessage.ClickedViewWant({ work }))
					.children("View want")
			),
		Available: () =>
			actions.children(false, findView(h, offered, "Find offers")),
	});
};

const bookView = (h: H, offered: Offered) => {
	const { book } = offered;

	return h.li
		.key(book.key)
		.class("catalogue-book")
		.children(
			coverView(h, book),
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
						.children(seriesOf(book.series)),
				bookActionsView(h, offered)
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

const skeletonView = (h: H) =>
	h.div
		.class("catalogue-books")
		.attr("aria-hidden", "true")
		.children(
			["62%", "48%", "70%", "54%"].map((width) =>
				h.div
					.class("catalogue-book")
					.children(
						h.div.class("skeleton catalogue-skel-cover"),
						h.div
							.class("catalogue-book-body")
							.children(
								h.div.class("skeleton catalogue-skel-title").style({ width }),
								h.div.class("skeleton catalogue-skel-meta")
							)
					)
			)
		);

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
		? skeletonView(h)
		: AsyncResult.match(found, {
				onInitial: () => skeletonView(h),
				onFailure: () =>
					failedView(
						h,
						Option.getOrElse(AsyncResult.error(found), () => NO_REASON),
						hub.isOnline
					),
				onSuccess: ({ value }) =>
					h.div.children(
						authorsView(h, value.authors, search.submitted, hub.isOnline),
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
