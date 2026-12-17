import type {
	AuthorBibliography,
	AuthorSeriesGroup,
	AuthorWork,
} from "@prosody/domain/Library/Catalogue";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head } from "effect/ui";
import type { Html } from "effect/ui/html";

import {
	answeredWant,
	answeredWatch,
	AuthorPageDef,
	AuthorPageMessage,
	authorWorkIdOf,
	cancelledConfirm,
	changedHub,
	clickedFindOffers,
	clickedReadAgain,
	clickedStopWatching,
	clickedWatch,
	confirmedAction,
	INITIAL_AUTHOR_PAGE,
	isWatchedIn,
	mintedAuthorWork,
	resolvedAuthor,
	WATCH_AUTHOR_ID,
} from "./AuthorUpdate.ts";
import type { AuthorPageModel } from "./AuthorUpdate.ts";
import { catalogueMatcherOf, isLibraryReady } from "./CatalogueMatch.ts";
import type { CatalogueMatch } from "./CatalogueMatch.ts";
import {
	bookActionsView,
	booksSkeletonView,
	countOf,
	pictureView,
	placeOf,
} from "./CatalogueParts.ts";
import { AuthorProblem } from "./CatalogueQueries.ts";
import { formatPickerView } from "./Formatting.ts";
import { AuthorTarget } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { isAdmin } from "./Readers.ts";
import { deskPath } from "./Route.ts";
import {
	adminsOnlyView,
	confirmDialogView,
	emptyStateView,
	offlineBannerView,
} from "./Ui.ts";

export {
	AuthorPageMessage,
	AuthorPageModel,
	AuthorPageProps,
} from "./AuthorUpdate.ts";

type H = Html.H<AuthorPageMessage>;

type Found = AsyncResult.AsyncResult<AuthorBibliography, AuthorProblem>;

export const AUTHOR_FORMAT = "author-format";

export const EXTRAS_ID = "author-extras";

const BIO_ID = "author-bio";

const LONG_BIO = 280;

const NO_REASON = "The catalogue did not answer. Try again in a moment.";

const backView = (h: H) =>
	h.p
		.class("author-back")
		.children(
			h.a.class("desk-link").attr("href", deskPath).children("Back to the desk")
		);

interface Listing {
	readonly hub: HubShared;
	readonly model: AuthorPageModel;
	readonly author: string;
	readonly aliases: ReadonlyArray<string>;
	readonly matchOf: (
		title: string,
		author: string,
		aliases?: ReadonlyArray<string>
	) => CatalogueMatch;
}

const metaOf = ({ series, year }: AuthorWork, isInSeries: boolean): string =>
	[
		isInSeries && series !== null ? placeOf(series) : "",
		year === null ? "" : String(year),
	]
		.filter((part) => part !== "")
		.join(" · ");

const workView = (
	h: H,
	{ hub, model, author, aliases, matchOf }: Listing,
	work: AuthorWork,
	isInSeries: boolean
) => {
	const { key, title } = work;
	const meta = metaOf(work, isInSeries);

	return h.li
		.key(key)
		.id(authorWorkIdOf(key))
		.class("catalogue-book")
		.children(
			pictureView(h, { name: title, src: work.cover }),
			h.div.class("catalogue-book-body").children(
				h.h3.class("catalogue-book-title").attr("dir", "auto").children(title),
				meta !== "" && h.p.class("desk-meta").children(meta),
				bookActionsView(h, {
					title,
					match: matchOf(title, author, aliases),
					isReady: hub.isOnline && isLibraryReady(hub),
					isAsked: model.asked.some((asked) => asked.key === key),
					onFind: AuthorPageMessage.ClickedFindOffers({
						book: { key, title, author, aliases },
					}),
					wantedView: () => [],
				})
			)
		);
};

const worksView = (
	h: H,
	listing: Listing,
	works: ReadonlyArray<AuthorWork>,
	isInSeries: boolean
) =>
	h.ul
		.class("catalogue-books")
		.children(works.map((work) => workView(h, listing, work, isInSeries)));

const groupView = (
	h: H,
	listing: Listing,
	{ name, works }: AuthorSeriesGroup,
	id: string,
	isSeries: boolean
) =>
	h.section
		.key(id)
		.class("author-group")
		.attr("aria-labelledby", id)
		.children(
			h.div
				.class("section-head")
				.children(
					h.h2.id(id).class("section-title").attr("dir", "auto").children(name),
					h.span
						.class("page-count tabular")
						.children(countOf(works.length, "book", "books"))
				),
			worksView(h, listing, works, isSeries)
		);

const extrasView = (
	h: H,
	listing: Listing,
	extras: ReadonlyArray<AuthorWork>
) => {
	const isOpen = listing.model.isExtrasOpen;

	return (
		extras.length > 0 &&
		h.section
			.key("extras")
			.class("author-group author-extras")
			.attr("aria-label", "Compilations and extras")
			.children(
				h.h2.class("author-extras-heading").children(
					h.button
						.attrs({
							type: "button",
							"aria-expanded": isOpen ? "true" : "false",
							"aria-controls": EXTRAS_ID,
						})
						.class("btn btn-ghost btn-sm desk-manual-toggle")
						.on("click", AuthorPageMessage.ToggledExtras())
						.children(`Compilations & extras (${extras.length})`)
				),
				h.div
					.id(EXTRAS_ID)
					.attr("hidden", isOpen ? undefined : "")
					.children(isOpen && worksView(h, listing, extras, false))
			)
	);
};

const bioView = (h: H, bio: string | null, isOpen: boolean) => {
	if (bio === null) {
		return false;
	}

	const isLong = bio.length > LONG_BIO;

	return h.div.children(
		h.p
			.id(BIO_ID)
			.class(isLong && !isOpen ? "author-bio is-clamped" : "author-bio")
			.attr("dir", "auto")
			.children(bio),
		isLong &&
			h.button
				.attrs({
					type: "button",
					"aria-expanded": isOpen ? "true" : "false",
					"aria-controls": BIO_ID,
				})
				.class("btn btn-ghost btn-sm desk-manual-toggle")
				.on("click", AuthorPageMessage.ToggledBio())
				.children(isOpen ? "Show less" : "Show more")
	);
};

const countedIn = ({
	series,
	standalone,
	extras,
}: AuthorBibliography): number =>
	series.flatMap(({ works }) => works).length +
	standalone.length +
	extras.length;

const watchView = (
	h: H,
	{ id, name }: AuthorBibliography,
	{ hub, model }: Listing
) => {
	const isWatched = isWatchedIn(hub, id);

	return h.div.class("author-watch").children(
		h.button
			.id(WATCH_AUTHOR_ID)
			.attrs({
				type: "button",
				title: isWatched ? `Stop watching ${name}` : undefined,
				"aria-haspopup": isWatched ? "dialog" : undefined,
				"aria-disabled": Option.isSome(model.watching) ? "true" : undefined,
			})
			.class("btn btn-secondary btn-sm")
			.disabled(!(hub.isOnline && isLibraryReady(hub)))
			.on(
				"click",
				isWatched
					? AuthorPageMessage.ClickedStopWatching()
					: AuthorPageMessage.ClickedWatch()
			)
			.children(isWatched ? "Watching" : "Watch author")
	);
};

const headerView = (h: H, page: AuthorBibliography, listing: Listing) => {
	const { hub, model } = listing;
	const count = countedIn(page);

	return h.header.class("author-header").children(
		page.image !== null &&
			h.div
				.class("author-photo")
				.children(pictureView(h, { name: page.name, src: page.image })),
		h.div.class("author-lead").children(
			h.h1.class("page-title").attr("dir", "auto").children(page.name),
			h.p
				.class("page-count author-tally")
				.attr("role", "status")
				.children(countOf(count, "book", "books")),
			watchView(h, page, listing),
			bioView(h, page.bio, model.isBioOpen),
			count > 0 &&
				formatPickerView(h, {
					name: AUTHOR_FORMAT,
					format: model.format,
					isDisabled: !hub.isOnline,
					onPick: (format) => AuthorPageMessage.PickedAuthorFormat({ format }),
				})
		)
	);
};

const pageView = (
	h: H,
	hub: HubShared,
	model: AuthorPageModel,
	page: AuthorBibliography
) => {
	const listing: Listing = {
		hub,
		model,
		author: page.name,
		aliases: page.aliases,
		matchOf: catalogueMatcherOf(hub),
	};

	return h.div.key("author-page").children(
		headerView(h, page, listing),
		page.series.map((group, index) =>
			groupView(h, listing, group, `author-series-${index}`, true)
		),
		page.standalone.length > 0 &&
			groupView(
				h,
				listing,
				{ name: "Standalone", works: page.standalone },
				"author-standalone",
				false
			),
		extrasView(h, listing, page.extras),
		countedIn(page) === 0 &&
			emptyStateView(h, {
				level: 2,
				title: "No books listed",
				body: "The catalogue knows this author but lists none of their books. Search for a title at the desk instead.",
				action: [],
			}),
		confirmDialogView(h, {
			action: model.confirm,
			onConfirm: AuthorPageMessage.ConfirmedAction(),
			onCancel: AuthorPageMessage.CancelledConfirm(),
		})
	);
};

const missingView = (h: H) =>
	emptyStateView(h, {
		level: 1,
		title: "Author not found",
		body: "No catalogue lists an author by that name. Search for one of their books at the desk instead.",
		action: [
			h.a
				.class("btn btn-primary")
				.attr("href", deskPath)
				.children("Go to the desk"),
		],
	});

const isGone = (found: Found): boolean =>
	!found.waiting &&
	Option.isNone(AsyncResult.value(found)) &&
	Option.exists(AsyncResult.error(found), AuthorProblem.guards.Missing);

const nameOf = (target: AuthorTarget): string =>
	AuthorTarget.match(target, {
		ById: () => "Author",
		ByName: ({ name }) => name,
	});

const headingView = (h: H, target: AuthorTarget) =>
	h.h1.class("page-title").attr("dir", "auto").children(nameOf(target));

const failedView = (
	h: H,
	reason: string,
	isOnline: boolean,
	target: AuthorTarget
) =>
	h.div.children(
		headingView(h, target),
		h.div
			.class("banner banner-danger author-failed")
			.attr("role", "alert")
			.children(
				h.span.children(reason),
				h.button
					.attr("type", "button")
					.class("btn btn-secondary btn-sm")
					.disabled(!isOnline)
					.on("click", AuthorPageMessage.ClickedReadAgain())
					.children("Try again")
			)
	);

const waitingView = (h: H, target: AuthorTarget) =>
	h.div
		.attr("aria-busy", "true")
		.children(
			headingView(h, target),
			h.p
				.class("page-count author-tally")
				.attr("role", "status")
				.children("Looking up their books…"),
			booksSkeletonView(h)
		);

const offlineView = (h: H, target: AuthorTarget) =>
	h.div
		.key("author-offline")
		.children(
			headingView(h, target),
			h.p
				.class("page-count author-tally")
				.children("Connect to look up this author.")
		);

const foundView = (
	h: H,
	hub: HubShared,
	model: AuthorPageModel,
	found: Found,
	target: AuthorTarget
) => {
	const page = AsyncResult.value(found);

	if (Option.isSome(page) && AuthorTarget.guards.ById(target)) {
		return pageView(h, hub, model, page.value);
	}

	if (!hub.isOnline && Option.isNone(page)) {
		return offlineView(h, target);
	}

	if (!AsyncResult.isFailure(found) || found.waiting) {
		return waitingView(h, target);
	}

	return Option.match(AsyncResult.error(found), {
		onNone: () => failedView(h, NO_REASON, hub.isOnline, target),
		onSome: (problem) =>
			AuthorProblem.match(problem, {
				Missing: () => missingView(h),
				Failed: ({ reason }) => failedView(h, reason, hub.isOnline, target),
			}),
	});
};

const titleOf = (found: Found, target: AuthorTarget): string => {
	if (isGone(found)) {
		return "Author not found";
	}

	return Option.match(AsyncResult.value(found), {
		onNone: () => nameOf(target),
		onSome: ({ name }) => name,
	});
};

export const AuthorPage = AuthorPageDef.make({
	init: () => INITIAL_AUTHOR_PAGE,
	update: {
		LoadedAuthor: ($) => ({ ...$.model, hasLoaded: true }),
		ResolvedAuthor: resolvedAuthor,
		ChangedHub: changedHub,
		ClickedReadAgain: clickedReadAgain,
		PickedAuthorFormat: ($, { format }) => ({ ...$.model, format }),
		ToggledBio: ($) => $.evolve({ isBioOpen: (isOpen) => !isOpen }),
		ToggledExtras: ($) => $.evolve({ isExtrasOpen: (isOpen) => !isOpen }),
		ClickedFindOffers: clickedFindOffers,
		MintedAuthorWork: mintedAuthorWork,
		AnsweredWant: answeredWant,
		ClickedWatch: clickedWatch,
		ClickedStopWatching: clickedStopWatching,
		ConfirmedAction: confirmedAction,
		CancelledConfirm: cancelledConfirm,
		AnsweredWatch: answeredWatch,
	},
	head: ({ props, queries }) => {
		const found = AuthorTarget.guards.ById(props.target)
			? queries.bibliography
			: queries.named;

		return [Head.title(`${titleOf(found, props.target)} · Prosody`)];
	},
	view: (h, model) => {
		const { hub } = h.reads;
		const { target } = h.props;

		const found = AuthorTarget.guards.ById(target)
			? h.queries.bibliography
			: h.queries.named;

		if (!isAdmin(hub)) {
			return adminsOnlyView(h);
		}

		return h.div.children(
			!isGone(found) && backView(h),
			!hub.isOnline &&
				offlineBannerView(h, "Offline — connect to find offers.", []),
			foundView(h, hub, model, found, target)
		);
	},
});
