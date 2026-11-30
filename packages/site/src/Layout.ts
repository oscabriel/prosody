import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { SiteMessage } from "./Model.ts";
import { AppRoute, blogHref, docsHref, homeHref } from "./Route.ts";

export const SOURCE = "https://github.com/oscabriel/prosody";

const isDocs = (route: AppRoute): boolean =>
	AppRoute.guards.Docs(route) || AppRoute.guards.Doc(route);

const isBlog = (route: AppRoute): boolean =>
	AppRoute.guards.Blog(route) || AppRoute.guards.Post(route);

const linkView = (
	h: Html.H<SiteMessage>,
	href: string,
	text: string,
	isHere: boolean
) =>
	h.a.attrs({ href, "aria-current": isHere ? "page" : "false" }).children(text);

const headView = (h: Html.H<SiteMessage>, route: AppRoute) =>
	h.header.class("head").children(
		h.a.attr("href", homeHref).class("wordmark").children("Prosody"),
		h.nav
			.class("label")
			.attr("aria-label", "Site")
			.children(
				linkView(h, docsHref, "Docs", isDocs(route)),
				linkView(h, blogHref, "Blog", isBlog(route)),
				h.a.attr("href", SOURCE).children("Source")
			)
	);

const footView = (h: Html.H<SiteMessage>) =>
	h.footer
		.class("foot")
		.children(
			h.p(
				"Prosody is open-source software under the MIT licence. Self-hosted on your own machine."
			),
			h.nav
				.class("label")
				.attr("aria-label", "More")
				.children(
					h.a.attr("href", docsHref).children("Docs"),
					h.a.attr("href", blogHref).children("Blog"),
					h.a.attr("href", SOURCE).children("Source")
				)
		);

export const pageView = (
	h: Html.H<SiteMessage>,
	route: AppRoute,
	content: View.Input<SiteMessage>
) =>
	h.div
		.class("site")
		.children(headView(h, route), h.main.children(content), footView(h));
