import type { DiscoveredWork } from "@prosody/domain/Acquisition/RecordAuthorReleases.command";
import type { WatchedAuthor } from "@prosody/domain/Acquisition/Wanted.view";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type { Html } from "effect/ui/html";

import { catalogueMatcherOf, isLibraryReady } from "./CatalogueMatch.ts";
import {
	bookActionsView,
	countOf,
	pictureView,
	placeOf,
} from "./CatalogueParts.ts";
import { viewWantView } from "./DeskSearch.ts";
import { DeskPageMessage } from "./DeskUpdate.ts";
import type { DeskPageModel } from "./DeskUpdate.ts";
import type { HubShared } from "./HubContract.ts";
import { ConfirmAction } from "./Model.ts";
import { authorHref } from "./Route.ts";
import { badgeView, emptyStateView } from "./Ui.ts";
import { releaseIdOf } from "./Watches.ts";

type H = Html.H<DeskPageMessage>;

type Watches = Readonly<Record<string, WatchedAuthor>>;

export interface ListedRelease {
	readonly author: AuthorId;
	readonly watched: WatchedAuthor;
	readonly work: DiscoveredWork;
}

const datedOf = ({ releaseDate, year }: DiscoveredWork): string =>
	releaseDate ?? (year === null ? "" : String(year));

const inOrder = (a: ListedRelease, b: ListedRelease): number => {
	if (a.work.timing !== b.work.timing) {
		return a.work.timing === "outNow" ? -1 : 1;
	}

	return a.work.timing === "outNow"
		? datedOf(b.work).localeCompare(datedOf(a.work), "en") ||
				b.work.seenAt - a.work.seenAt
		: datedOf(a.work).localeCompare(datedOf(b.work), "en");
};

export const newReleasesOf = (watches: Watches): ReadonlyArray<ListedRelease> =>
	Object.entries(watches)
		.flatMap(([author, watched]) =>
			watched.discovered.map((work) => ({
				author: AuthorId.make(author),
				watched,
				work,
			}))
		)
		.toSorted(inOrder);

export const newReleasesSummaryOf = (watches: Watches): string => {
	const count = newReleasesOf(watches).length;

	return count === 0
		? ""
		: `${countOf(count, "new release", "new releases")} from watched authors`;
};

const LONG_DATE = {
	day: "numeric",
	month: "long",
	year: "numeric",
} as const;

export const releasedOn = ({
	releaseDate,
	year,
}: Pick<DiscoveredWork, "releaseDate" | "year">): string => {
	const at = releaseDate === null ? Number.NaN : Date.parse(releaseDate);

	if (Number.isNaN(at)) {
		return year === null ? "" : String(year);
	}

	return new Date(at).toLocaleDateString("en-GB", {
		...LONG_DATE,
		timeZone: "UTC",
	});
};

const watchedSince = (at: number): string =>
	`Watching since ${new Date(at).toLocaleDateString("en-GB", LONG_DATE)}`;

const timingView = (h: H, { timing }: DiscoveredWork) =>
	timing === "outNow"
		? badgeView(h, "Out now", "ok", false)
		: badgeView(h, "Upcoming", "ink", false);

const authorLinkView = (
	h: H,
	author: AuthorId,
	name: string,
	isOnline: boolean
) =>
	isOnline
		? h.a.class("desk-link").attr("href", authorHref(author)).children(name)
		: h.span.children(name);

const metaOf = (work: DiscoveredWork): string => {
	const parts = [
		work.series === null
			? ""
			: `${work.series.name} ${placeOf(work.series)}`.trim(),
		releasedOn(work),
	];

	return parts.flatMap((part) => (part === "" ? [] : [` · ${part}`])).join("");
};

const releaseView = (
	h: H,
	hub: HubShared,
	model: DeskPageModel,
	matchOf: ReturnType<typeof catalogueMatcherOf>,
	{ author, watched: { name, aliases }, work }: ListedRelease
) => {
	const { title } = work;
	const release = { author, key: work.key };
	const id = releaseIdOf(release);
	const isAsked = model.releases.asked.includes(id);
	const isBusy = isAsked || model.releases.dismissing.includes(id);

	return h.li
		.key(id)
		.class("catalogue-book")
		.children(
			pictureView(h, { name: title, src: work.cover }),
			h.div.class("catalogue-book-body").children(
				h.h3.class("catalogue-book-title").attr("dir", "auto").children(title),
				h.p
					.class("desk-meta")
					.attr("dir", "auto")
					.children(
						authorLinkView(h, author, name, hub.isOnline),
						metaOf(work)
					),
				h.p.class("release-timing").children(timingView(h, work)),
				h.div.class("release-actions").children(
					bookActionsView(h, {
						title,
						match: matchOf(title, name, aliases),
						isReady: hub.isOnline && isLibraryReady(hub),
						isAsked,
						onFind: DeskPageMessage.ClickedFindRelease({ release }),
						wantedView: (want) => [viewWantView(h, title, want)],
					}),
					h.button
						.attrs({
							type: "button",
							"aria-label": `Dismiss: ${title}`,
							"aria-disabled": isBusy ? "true" : undefined,
						})
						.class("btn btn-ghost btn-sm")
						.disabled(!hub.isOnline)
						.on("click", DeskPageMessage.ClickedDismissRelease({ release }))
						.children("Dismiss")
				)
			)
		);
};

const releasesView = (
	h: H,
	hub: HubShared,
	model: DeskPageModel,
	watches: Watches
) => {
	const releases = newReleasesOf(watches);
	const matchOf = catalogueMatcherOf(hub);

	return h.section
		.class("grab-group")
		.attr("aria-labelledby", "new-releases")
		.children(
			h.h2.class("section-title").id("new-releases").children("New releases"),
			releases.length === 0
				? h.p
						.class("desk-meta")
						.children(
							"Nothing new yet. Prosody checks the authors you watch once a day."
						)
				: h.ul
						.class("catalogue-books")
						.children(
							releases.map((each) => releaseView(h, hub, model, matchOf, each))
						)
		);
};

const watchedView = (
	h: H,
	author: AuthorId,
	{ name, watchedAt }: WatchedAuthor,
	isOnline: boolean
) =>
	h.li
		.key(author)
		.class("watched-author")
		.children(
			h.div.class("watched-author-main").children(
				h.h3
					.class("watched-author-name")
					.attr("dir", "auto")
					.children(authorLinkView(h, author, name, isOnline)),
				h.p.class("desk-meta").children(watchedSince(watchedAt))
			),
			h.button
				.attrs({ type: "button", "aria-label": `Stop watching: ${name}` })
				.class("btn btn-danger-ghost btn-sm")
				.disabled(!isOnline)
				.on(
					"click",
					DeskPageMessage.RequestedConfirm({
						action: ConfirmAction.UnwatchAuthor({ author, name }),
					})
				)
				.children("Stop watching")
		);

const authorsView = (h: H, watches: Watches, isOnline: boolean) =>
	h.section
		.class("grab-group")
		.attr("aria-labelledby", "watched-authors")
		.children(
			h.h2
				.class("section-title")
				.id("watched-authors")
				.children("Watched authors"),
			h.ul.class("desk-list").children(
				Object.entries(watches)
					.toSorted(([, a], [, b]) => a.name.localeCompare(b.name, "en"))
					.map(([author, watched]) =>
						watchedView(h, AuthorId.make(author), watched, isOnline)
					)
			)
		);

export const watchingView = (
	h: H,
	hub: HubShared,
	model: DeskPageModel,
	watches: Watches
) =>
	Object.keys(watches).length === 0
		? [
				emptyStateView(h, {
					level: 2,
					title: "Not watching anyone yet",
					body: "Open an author's page and choose Watch author. Their new books then appear here for you to look over.",
					action: [],
				}),
			]
		: [
				releasesView(h, hub, model, watches),
				authorsView(h, watches, hub.isOnline),
			];
