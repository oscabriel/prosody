import type { Html } from "@effect/ui/html";

import type { Page } from "./Content.ts";
import type { SiteMessage } from "./Model.ts";
import { anchorsOf, proseView } from "./Prose.ts";
import { docHref } from "./Route.ts";

const listView = (
	h: Html.H<SiteMessage>,
	docs: ReadonlyArray<Page>,
	page: Page
) =>
	h.ol(
		docs.map((other) =>
			h.li(
				h.a
					.attrs({
						href: docHref(other),
						"aria-current": other.slug === page.slug ? "page" : "false",
					})
					.children(other.title)
			)
		)
	);

const turnView = (
	h: Html.H<SiteMessage>,
	other: Page | undefined,
	label: string,
	side: string
) =>
	other !== undefined &&
	h.a
		.attr("href", docHref(other))
		.class(side)
		.children(h.span.class("label").children(label), h.span(other.title));

export const docView = (
	h: Html.H<SiteMessage>,
	docs: ReadonlyArray<Page>,
	page: Page
) => {
	const at = docs.findIndex((other) => other.slug === page.slug);
	const anchors = anchorsOf(page.document);

	return h.div.class("docs").children(
		h.nav
			.class("docs-list wide")
			.attr("aria-label", "Docs")
			.children(h.p.class("label").children("Docs"), listView(h, docs, page)),
		h.details
			.class("docs-list narrow")
			.children(
				h.summary.class("label").children("All of the docs"),
				listView(h, docs, page)
			),
		h.article(
			h.h1(page.title),
			h.p.class("lede").children(page.summary),
			proseView(h, page.document),
			h.nav
				.class("turns")
				.attr("aria-label", "Next and previous")
				.children(
					turnView(h, docs[at - 1], "Before", "back"),
					turnView(h, docs[at + 1], "Next", "on")
				)
		),
		h.nav
			.class("docs-here")
			.attr("aria-label", "On this page")
			.children(
				anchors.length >= 2 && [
					h.p.class("label").children("On this page"),
					h.ol(
						anchors.map((anchor) =>
							h.li(h.a.attr("href", `#${anchor.id}`).children(anchor.text))
						)
					),
				]
			)
	);
};
