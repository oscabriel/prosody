import { Effect, Stream } from "effect";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { Page } from "./Content.ts";
import type { SiteMessage } from "./Model.ts";
import { anchorsOf, proseView } from "./Prose.ts";
import type { Anchor } from "./Prose.ts";
import { docHref } from "./Route.ts";

interface DocGroup {
	readonly name: string;
	readonly pages: Array<Page>;
}

const groupsOf = (docs: ReadonlyArray<Page>): Array<DocGroup> => {
	const groups: Array<DocGroup> = [];

	for (const doc of docs) {
		const name = doc.section === "" ? "Docs" : doc.section;
		const last = groups.at(-1);

		if (last !== undefined && last.name === name) {
			last.pages.push(doc);
		} else {
			groups.push({ name, pages: [doc] });
		}
	}

	return groups;
};

const chevronIcon = (h: Html.H<SiteMessage>) =>
	h.svg
		.class("chevron")
		.attrs({
			width: "14",
			height: "14",
			viewBox: "0 0 16 16",
			fill: "none",
			stroke: "currentColor",
			"stroke-width": "1.6",
			"stroke-linecap": "round",
			"stroke-linejoin": "round",
			"aria-hidden": "true",
		})
		.children(h.path.attr("d", "M4 6l4 4 4-4"));

const listView = (
	h: Html.H<SiteMessage>,
	docs: ReadonlyArray<Page>,
	page: Page
) =>
	h.div
		.class("docs-groups")
		.children(
			groupsOf(docs).map((group) =>
				h.div
					.class("docs-group")
					.children(
						h.p.class("docs-group-label").children(group.name),
						h.ol(
							group.pages.map((other) =>
								h.li(
									h.a
										.attrs(
											other.slug === page.slug
												? { href: docHref(other), "aria-current": "page" }
												: { href: docHref(other) }
										)
										.children(other.title)
								)
							)
						)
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

export const ObserveHeadings = Mount.makeStream(
	"ObserveHeadings",
	{},
	(nav: HTMLElement): Stream.Stream<SiteMessage> => {
		if (
			!(nav instanceof HTMLElement) ||
			!("IntersectionObserver" in globalThis)
		) {
			return Stream.empty;
		}

		return Stream.callback<SiteMessage>(() =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const links = [...nav.querySelectorAll("a[href^='#']")];

					const headings = links.flatMap((link) => {
						const id = link.getAttribute("href")?.slice(1) ?? "";

						if (id === "") {
							return [];
						}

						const heading = document.querySelector(`#${CSS.escape(id)}`);

						return heading instanceof HTMLElement ? [heading] : [];
					});

					const mark = (activeId: string) => {
						for (const link of links) {
							if (link.getAttribute("href") === `#${activeId}`) {
								link.setAttribute("aria-current", "location");
							} else {
								link.removeAttribute("aria-current");
							}
						}
					};

					const observer = new IntersectionObserver(
						(entries) => {
							const visible = entries
								.filter((entry) => entry.isIntersecting)
								.toSorted(
									(a, b) => a.boundingClientRect.top - b.boundingClientRect.top
								);

							const first = visible[0]?.target.id;

							if (first !== undefined) {
								mark(first);
							}
						},
						{ rootMargin: "-10% 0px -70% 0px", threshold: 0 }
					);

					for (const heading of headings) {
						observer.observe(heading);
					}

					return observer;
				}),
				(observer) =>
					Effect.sync(() => {
						observer.disconnect();
					})
			)
		);
	}
);

const anchorListView = (
	h: Html.H<SiteMessage>,
	anchors: ReadonlyArray<Anchor>
) =>
	h.ol(
		anchors.map((anchor) =>
			h.li(h.a.attr("href", `#${anchor.id}`).children(anchor.text))
		)
	);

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
			.children(listView(h, docs, page)),
		h.details
			.key(`docs-menu-${page.slug}`)
			.class("docs-list narrow")
			.children(
				h.summary
					.class("docs-summary")
					.children(
						h.span.class("label").children("Docs"),
						h.span.class("docs-summary-title").children(page.title),
						chevronIcon(h)
					),
				listView(h, docs, page)
			),
		h.article(
			h.h1(page.title),
			h.p.class("lede").children(page.summary),
			anchors.length >= 2 &&
				h.details
					.key(`docs-toc-${page.slug}`)
					.class("docs-here-narrow")
					.children(
						h.summary
							.class("docs-summary")
							.children(
								h.span.class("label").children("On this page"),
								chevronIcon(h)
							),
						anchorListView(h, anchors)
					),
			proseView(h, page.document),
			h.nav
				.class("turns")
				.attr("aria-label", "Next and previous")
				.children(
					turnView(h, docs[at - 1], "Previous", "back"),
					turnView(h, docs[at + 1], "Next", "on")
				)
		),
		anchors.length >= 2 &&
			h.nav
				.key(`docs-here-${page.slug}`)
				.class("docs-here")
				.attr("aria-label", "On this page")
				.onMount(ObserveHeadings())
				.children(
					h.p.class("label").children("On this page"),
					anchorListView(h, anchors)
				)
	);
};
