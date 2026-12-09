import { Schema } from "effect";
import { Markdown } from "effect/ui/html";

import { Frontmatter } from "./Frontmatter.ts";

export interface Written {
	readonly default: Markdown.DocumentEncoded;
	readonly frontmatter: Readonly<Record<string, string>> | undefined;
}

export interface Page {
	readonly slug: string;
	readonly title: string;
	readonly summary: string;
	readonly section: string;
	readonly order: number;
	readonly date: string;
	readonly document: Markdown.Document;
}

export interface Content {
	readonly docs: ReadonlyArray<Page>;
	readonly posts: ReadonlyArray<Page>;
	readonly docOf: (slug: string) => Page | undefined;
	readonly postOf: (slug: string) => Page | undefined;
}

export const FIRST = "index";

const about = Schema.decodeUnknownSync(Frontmatter);

const pagesOf = (written: Readonly<Record<string, Written>>): Array<Page> =>
	Object.entries(written).map(([path, file]) => {
		const { title, summary, section, order, date } = about(file.frontmatter);

		return {
			slug: path.slice(path.lastIndexOf("/") + 1, -".md".length),
			title,
			summary,
			section: section ?? "",
			order: order ?? 0,
			date: date ?? "",
			document: Markdown.decodeDocument(file.default),
		};
	});

export const contentOf = (
	docs: Readonly<Record<string, Written>>,
	posts: Readonly<Record<string, Written>>
): Content => {
	const sortedDocs = pagesOf(docs).toSorted((a, b) => a.order - b.order);

	const sortedPosts = pagesOf(posts).toSorted((a, b) =>
		b.date.localeCompare(a.date)
	);

	return {
		docs: sortedDocs,
		posts: sortedPosts,
		docOf: (slug) => sortedDocs.find((page) => page.slug === slug),
		postOf: (slug) => sortedPosts.find((page) => page.slug === slug),
	};
};
