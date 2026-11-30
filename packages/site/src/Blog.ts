import type { Html } from "@effect/ui/html";

import type { Page } from "./Content.ts";
import type { SiteMessage } from "./Model.ts";
import { proseView } from "./Prose.ts";
import { blogHref, postHref } from "./Route.ts";

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

export const dayOf = (date: string): string => {
	const [year, month, day] = date.split("-").map(Number);

	return `${day ?? 1} ${MONTHS[(month ?? 1) - 1] ?? ""} ${year ?? ""}`;
};

export const blogView = (h: Html.H<SiteMessage>, posts: ReadonlyArray<Page>) =>
	h.div
		.class("column")
		.children(
			h.h1("Blog"),
			h.p
				.class("lede")
				.children(
					"Notes on building Prosody, and what changes in each release."
				),
			h.ol
				.class("posts")
				.children(
					posts.map((post) =>
						h.li(
							h.p.class("label").children(dayOf(post.date)),
							h.h2(h.a.attr("href", postHref(post)).children(post.title)),
							h.p(post.summary)
						)
					)
				)
		);

export const postView = (h: Html.H<SiteMessage>, post: Page) =>
	h.article
		.class("column")
		.children(
			h.p.class("label").children(dayOf(post.date)),
			h.h1(post.title),
			h.p.class("lede").children(post.summary),
			proseView(h, post.document),
			h.p
				.class("turns")
				.children(h.a.attr("href", blogHref).children("← All posts"))
		);
