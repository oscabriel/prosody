import { Markdown } from "@effect/ui/html";
import type { Html } from "@effect/ui/html";
import { Predicate } from "effect";

import type { SiteMessage } from "./Model.ts";

export interface Anchor {
	readonly id: string;
	readonly text: string;
}

const isHeading = Predicate.isTagged("Heading");

const plain = (inline: Markdown.Inline): string => {
	if ("value" in inline) {
		return inline.value;
	}

	return "content" in inline ? inline.content.map(plain).join("") : "";
};

const anchorOf = (content: ReadonlyArray<Markdown.Inline>): Anchor => {
	const text = content.map(plain).join("");

	return {
		id: text
			.toLowerCase()
			.replaceAll(/[^a-z0-9]+/gu, "-")
			.replaceAll(/^-|-$/gu, ""),
		text,
	};
};

export const anchorsOf = (document: Markdown.Document): Array<Anchor> =>
	document.blocks.flatMap((block) =>
		isHeading(block) && block.level === 2 ? [anchorOf(block.content)] : []
	);

export const proseView = (
	h: Html.H<SiteMessage>,
	document: Markdown.Document
) =>
	Markdown.view(h, document, {
		views: {
			Heading: (_tags, { level, content }, children) =>
				level <= 2
					? h.h2.id(anchorOf(content).id).children(children)
					: h.h3.id(anchorOf(content).id).children(children),
			Table: (_tags, _table, headerRow, bodyRows) =>
				h.div
					.class("table")
					.children(
						h.table.children(
							h.thead.children(headerRow),
							h.tbody.children(bodyRows)
						)
					),
		},
	}).class("prose");
