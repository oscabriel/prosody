import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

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
	h.a
		.attrs(isHere ? { href, "aria-current": "page" } : { href })
		.children(text);

const sourceLinkView = (h: Html.H<SiteMessage>) =>
	h.a
		.attrs({ href: SOURCE, rel: "noopener noreferrer" })
		.children(
			"Source",
			h.span.class("ext").attr("aria-hidden", "true").children(" ↗")
		);

const headView = (h: Html.H<SiteMessage>, route: AppRoute) =>
	h.header.class("head").children(
		h.a.attr("href", homeHref).class("wordmark").children("Prosody"),
		h.nav
			.class("nav")
			.attr("aria-label", "Site")
			.children(
				linkView(h, docsHref, "Docs", isDocs(route)),
				linkView(h, blogHref, "Blog", isBlog(route)),
				sourceLinkView(h)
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
				.class("nav")
				.attr("aria-label", "More")
				.children(
					h.a.attr("href", docsHref).children("Docs"),
					h.a.attr("href", blogHref).children("Blog"),
					sourceLinkView(h)
				)
		);

export const pageView = (
	h: Html.H<SiteMessage>,
	route: AppRoute,
	content: View.Input<SiteMessage>
) =>
	h.div
		.class("site")
		.children(
			h.a.attr("href", "#main").class("skip").children("Skip to content"),
			headView(h, route),
			h.main.id("main").attr("tabindex", "-1").children(content),
			footView(h)
		);
