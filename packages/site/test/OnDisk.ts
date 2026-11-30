import { readdirSync, readFileSync } from "node:fs";

import { Markdown, MarkdownParser } from "@effect/ui/html";
import { Option } from "effect";

import { contentOf } from "../src/Content.ts";
import type { Content, Written } from "../src/Content.ts";
import { Frontmatter } from "../src/Frontmatter.ts";

const CONTENT = `${import.meta.dirname}/../content`;

export interface Source {
	readonly slug: string;
	readonly source: string;
}

export const sourcesIn = (folder: string): Array<Source> =>
	readdirSync(`${CONTENT}/${folder}`).map((file) => ({
		slug: file.replace(/\.md$/u, ""),
		source: readFileSync(`${CONTENT}/${folder}/${file}`, "utf-8"),
	}));

const writtenOf = (source: string): Written => {
	const { document, frontmatter } = MarkdownParser.parseMarkdownWithFrontmatter(
		source,
		{
			frontmatter: Frontmatter,
		}
	);

	return {
		default: Markdown.encodeDocument(document),
		frontmatter: Option.getOrUndefined(frontmatter),
	};
};

const writtenIn = (folder: string): Record<string, Written> =>
	Object.fromEntries(
		sourcesIn(folder).map(({ slug, source }) => [
			`../content/${folder}/${slug}.md`,
			writtenOf(source),
		])
	);

export const ON_DISK: Content = contentOf(writtenIn("docs"), writtenIn("blog"));
