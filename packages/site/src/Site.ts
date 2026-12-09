import { Head, Router } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";

import { blogView, postView } from "./Blog.ts";
import { FIRST } from "./Content.ts";
import type { Content, Page } from "./Content.ts";
import { docView } from "./Docs.ts";
import { homeView } from "./Home.ts";
import { pageView } from "./Layout.ts";
import { QUIET, SiteMessage, SiteModel, SiteProps } from "./Model.ts";
import type { Listening } from "./Model.ts";
import { PASSAGE, sentenceAt } from "./Passage.ts";
import { Pause, Play, PlayFrom, Seek } from "./Player.ts";
import {
	AppRoute,
	blogHref,
	docHref,
	docsHref,
	homeHref,
	postHref,
	routeOf,
} from "./Route.ts";

const HOME_TITLE = "Prosody: read and listen to the same book, in sync";

const HOME_DESCRIPTION =
	"Prosody is a self-hosted app for DRM-free ebooks, audiobooks and PDFs. It aligns audiobooks to ebooks sentence by sentence on your own machine and keeps one place per book across your devices.";

const BLOG_DESCRIPTION =
	"Notes on building Prosody and measuring how it works.";

const NOT_FOUND_TITLE = "Page not found · Prosody";

const NOT_FOUND_DESCRIPTION = "This page does not exist on the Prosody site.";

const notFoundView = (h: Html.H<SiteMessage>) =>
	h.div
		.class("column")
		.children(
			h.h1("Page not found"),
			h.p.class("lede").children("Nothing is shelved at this address."),
			h.p
				.class("calls")
				.children(
					h.a.attr("href", homeHref).class("call").children("Back to Prosody"),
					h.a
						.attr("href", docsHref)
						.class("link-inline")
						.children("Read the docs →"),
					h.a.attr("href", blogHref).class("link-inline").children("Blog →")
				)
		);

const titleFrom = (page: Page | undefined): string =>
	page === undefined ? NOT_FOUND_TITLE : `${page.title} · Prosody`;

export const titleOf = (content: Content, route: AppRoute): string =>
	AppRoute.match(routeOf(content, route), {
		Home: () => HOME_TITLE,
		Docs: () => titleFrom(content.docOf(FIRST)),
		Doc: ({ params }) => titleFrom(content.docOf(params.slug)),
		Blog: () => "Blog · Prosody",
		Post: ({ params }) => titleFrom(content.postOf(params.slug)),
		NotFound: () => NOT_FOUND_TITLE,
	});

const descriptionOf = (content: Content, route: AppRoute): string =>
	AppRoute.match(routeOf(content, route), {
		Home: () => HOME_DESCRIPTION,
		Docs: () => content.docOf(FIRST)?.summary ?? HOME_DESCRIPTION,
		Doc: ({ params }) =>
			content.docOf(params.slug)?.summary ?? NOT_FOUND_DESCRIPTION,
		Blog: () => BLOG_DESCRIPTION,
		Post: ({ params }) =>
			content.postOf(params.slug)?.summary ?? NOT_FOUND_DESCRIPTION,
		NotFound: () => NOT_FOUND_DESCRIPTION,
	});

const canonicalPathOf = (content: Content, route: AppRoute): string | null =>
	AppRoute.match(routeOf(content, route), {
		Home: () => homeHref,
		Docs: () => docsHref,
		Doc: ({ params }) => {
			const page = content.docOf(params.slug);

			return page === undefined ? null : docHref(page);
		},
		Blog: () => blogHref,
		Post: ({ params }) => {
			const page = content.postOf(params.slug);

			return page === undefined ? null : postHref(page);
		},
		NotFound: () => null,
	});

const headOf = (
	content: Content,
	route: AppRoute,
	origin: string
): ReadonlyArray<HtmlHead.Entry> => {
	const resolved = routeOf(content, route);
	const title = titleOf(content, resolved);
	const description = descriptionOf(content, resolved);
	const path = canonicalPathOf(content, resolved);
	const type = AppRoute.guards.Post(resolved) ? "article" : "website";
	const image = `${origin}/preview/shelf-desktop.png`;

	const entries: Array<HtmlHead.Entry> = [
		Head.title(title),
		HtmlHead.meta({ name: "description", content: description }),
		HtmlHead.meta({ property: "og:title", content: title }),
		HtmlHead.meta({ property: "og:description", content: description }),
		HtmlHead.meta({ property: "og:type", content: type }),
		HtmlHead.meta({ property: "og:image", content: image }),
		HtmlHead.meta({ name: "twitter:card", content: "summary_large_image" }),
	];

	if (path !== null) {
		const url = `${origin}${path}`;

		entries.push(
			HtmlHead.meta({ property: "og:url", content: url }),
			HtmlHead.link({ rel: "canonical", href: url })
		);
	}

	return entries;
};

const pageOf = (
	h: Html.H<SiteMessage>,
	content: Content,
	route: AppRoute,
	listening: Listening
) => {
	const docOrMissing = (page: Page | undefined) =>
		page === undefined ? notFoundView(h) : docView(h, content.docs, page);

	const postOrMissing = (page: Page | undefined) =>
		page === undefined ? notFoundView(h) : postView(h, page);

	return AppRoute.match(routeOf(content, route), {
		Home: () => homeView(h, listening),
		Docs: () => docOrMissing(content.docOf(FIRST)),
		Doc: ({ params }) => docOrMissing(content.docOf(params.slug)),
		Blog: () => blogView(h, content.posts),
		Post: ({ params }) => postOrMissing(content.postOf(params.slug)),
		NotFound: () => notFoundView(h),
	});
};

const clampedIndex = (current: number | null, delta: number): number => {
	const start = current ?? 0;

	return Math.min(PASSAGE.length - 1, Math.max(0, start + delta));
};

export const siteOf = (
	content: Content,
	origin = "https://prosody.example.com"
) =>
	Html.component({
		name: "Site",
		props: SiteProps,
		model: SiteModel,
		message: SiteMessage,
		restore: false,
	}).make({
		init: ($) => ({ route: $.props.route, listening: QUIET }),
		update: ($, message) =>
			SiteMessage.match(message, {
				ChangedRoute: ({ route }) => ({ route, listening: QUIET }),
				ClickedPlay: () => {
					const { status } = $.model.listening;

					if (status === "playing") {
						return $.run(Pause.make());
					}

					if (status === "ended") {
						return $.evolve({
							listening: (listening) => ({
								...listening,
								status: "loading",
								time: 0,
								sentence: 0,
							}),
						}).run(Play.make());
					}

					return $.evolve({
						listening: (listening) => ({ ...listening, status: "loading" }),
					}).run(Play.make());
				},
				ClickedSentence: ({ index }) =>
					$.evolve({
						listening: (listening) => ({
							...listening,
							status: "loading",
							time: PASSAGE[index]?.start ?? 0,
							sentence: index,
						}),
					}).run(PlayFrom.make({ time: PASSAGE[index]?.start ?? 0 })),
				SteppedSentence: ({ delta }) => {
					const index = clampedIndex($.model.listening.sentence, delta);
					const time = PASSAGE[index]?.start ?? 0;

					return $.evolve({
						listening: (listening) => ({
							...listening,
							status: "loading",
							time,
							sentence: index,
						}),
					}).run(PlayFrom.make({ time }));
				},
				Scrubbed: ({ time }) =>
					$.evolve({
						listening: (listening) => ({
							...listening,
							status:
								listening.status === "ended" || listening.status === "error"
									? "paused"
									: listening.status,
							time,
							sentence: sentenceAt(time) ?? 0,
						}),
					}).run(Seek.make({ time })),
				Buffering: () =>
					$.evolve({
						listening: (listening) => ({ ...listening, status: "loading" }),
					}),
				Played: () =>
					$.evolve({
						listening: (listening) => ({ ...listening, status: "playing" }),
					}),
				Paused: () =>
					$.evolve({
						listening: (listening) => ({
							...listening,
							status: listening.status === "error" ? "error" : "paused",
						}),
					}),
				Ended: () =>
					$.evolve({
						listening: (listening) => ({
							...listening,
							status: "ended",
							sentence: PASSAGE.length - 1,
						}),
					}),
				Failed: () =>
					$.evolve({
						listening: (listening) => ({ ...listening, status: "error" }),
					}),
				Ticked: ({ time }) =>
					$.evolve({
						listening: (listening) => ({
							...listening,
							time,
							sentence: sentenceAt(time) ?? listening.sentence,
						}),
					}),
			}),
		subscriptions: ({ model }) => [
			Router.subscription(AppRoute, model.route, (route) =>
				SiteMessage.ChangedRoute({ route })
			),
		],
		head: ({ model }) => headOf(content, model.route, origin),
		view: (h, model) =>
			pageView(
				h,
				routeOf(content, model.route),
				pageOf(h, content, model.route, model.listening)
			),
	});
