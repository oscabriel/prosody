import { Head, Router } from "@effect/ui";
import { Html } from "@effect/ui/html";

import { blogView, postView } from "./Blog.ts";
import { FIRST } from "./Content.ts";
import type { Content, Page } from "./Content.ts";
import { docView } from "./Docs.ts";
import { homeView } from "./Home.ts";
import { pageView } from "./Layout.ts";
import { QUIET, SiteMessage, SiteModel, SiteProps } from "./Model.ts";
import type { Listening } from "./Model.ts";
import { PASSAGE, sentenceAt } from "./Passage.ts";
import { Pause, Play, PlayFrom } from "./Player.ts";
import { AppRoute, homeHref, routeOf } from "./Route.ts";

const notFoundView = (h: Html.H<SiteMessage>) =>
	h.div
		.class("column")
		.children(
			h.h1("Nothing is shelved here"),
			h.p
				.class("lede")
				.children(
					"This page does not exist. ",
					h.a.attr("href", homeHref).children("Go back to the start →")
				)
		);

const NOT_FOUND_TITLE = "Not found · Prosody";

const titleFrom = (page: Page | undefined): string =>
	page === undefined ? NOT_FOUND_TITLE : `${page.title} · Prosody`;

export const titleOf = (content: Content, route: AppRoute): string =>
	AppRoute.match(routeOf(content, route), {
		Home: () => "Prosody: read and listen to the same book, in sync",
		Docs: () => titleFrom(content.docOf(FIRST)),
		Doc: ({ params }) => titleFrom(content.docOf(params.slug)),
		Blog: () => "Blog · Prosody",
		Post: ({ params }) => titleFrom(content.postOf(params.slug)),
		NotFound: () => NOT_FOUND_TITLE,
	});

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

export const siteOf = (content: Content) =>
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
				ClickedPlay: () =>
					$.run($.model.listening.isPlaying ? Pause.make() : Play.make()),
				ClickedSentence: ({ index }) =>
					$.evolve({
						listening: (listening) => ({ ...listening, sentence: index }),
					}).run(PlayFrom.make({ time: PASSAGE[index]?.start ?? 0 })),
				Played: () =>
					$.evolve({
						listening: (listening) => ({ ...listening, isPlaying: true }),
					}),
				Paused: () =>
					$.evolve({
						listening: (listening) => ({ ...listening, isPlaying: false }),
					}),
				Ticked: ({ time }) =>
					$.evolve({
						listening: (listening) => ({
							...listening,
							time,
							sentence: sentenceAt(time),
						}),
					}),
			}),
		subscriptions: ({ model }) => [
			Router.subscription(AppRoute, model.route, (route) =>
				SiteMessage.ChangedRoute({ route })
			),
		],
		head: ({ model }) => [Head.title(titleOf(content, model.route))],
		view: (h, model) =>
			pageView(
				h,
				routeOf(content, model.route),
				pageOf(h, content, model.route, model.listening)
			),
	});
