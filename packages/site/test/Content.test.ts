import { MarkdownParser } from "@effect/ui/html";
import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import { Frontmatter } from "../src/Frontmatter.ts";
import { PASSAGE, sentenceAt } from "../src/Passage.ts";
import { AppRoute, routeOf } from "../src/Route.ts";
import { ON_DISK, sourcesIn } from "./OnDisk.ts";

const docs = sourcesIn("docs");

const posts = sourcesIn("blog");

const paths = new Set([
	"/",
	"/docs",
	"/blog",
	...docs.map(({ slug }) => `/docs/${slug}`),
	...posts.map(({ slug }) => `/blog/${slug}`),
]);

const linksIn = (source: string): Array<string> =>
	[...source.matchAll(/\]\((?<path>\/[^)#]*)/gu)].map(
		(match) => match.groups?.path ?? ""
	);

const parsed = (path: string) => AppRoute.parse(path);

const shown = (path: string) =>
	Option.map(AppRoute.parse(path), (route) => routeOf(ON_DISK, route));

describe("the site's pages", () => {
	it("each say what they are, in words the build accepts", () => {
		for (const { source } of [...docs, ...posts]) {
			const { frontmatter } = MarkdownParser.parseMarkdownWithFrontmatter(
				source,
				{ frontmatter: Frontmatter }
			);

			expect(Option.isSome(frontmatter)).toBeTruthy();
		}
	});

	it("link only to pages that exist", () => {
		const broken = [...docs, ...posts].flatMap(({ slug, source }) =>
			linksIn(source)
				.filter((path) => !paths.has(path))
				.map((path) => `${slug}: ${path}`)
		);

		expect(broken).toStrictEqual([]);
	});

	it("are written without a dash for a pause", () => {
		const dashed = [...docs, ...posts].flatMap(({ slug, source }) =>
			source.includes("—") ? [slug] : []
		);

		expect(dashed).toStrictEqual([]);
	});
});

describe("the site's addresses", () => {
	it("are the docs, a page of them, the blog and a post", () => {
		expect(parsed("/docs")).toStrictEqual(Option.some(AppRoute.Docs()));
		expect(parsed("/docs/installing")).toStrictEqual(
			Option.some(AppRoute.Doc({ params: { slug: "installing" } }))
		);
		expect(parsed("/blog/introducing-prosody")).toStrictEqual(
			Option.some(AppRoute.Post({ params: { slug: "introducing-prosody" } }))
		);
		expect(parsed("/nowhere/at/all")).toStrictEqual(
			Option.some(AppRoute.NotFound({ params: { "*": "nowhere/at/all" } }))
		);
	});

	it("show a page that is not written as not found", () => {
		expect(shown("/docs/installing")).toStrictEqual(
			Option.some(AppRoute.Doc({ params: { slug: "installing" } }))
		);
		expect(shown("/docs/nowhere")).toStrictEqual(
			Option.some(AppRoute.NotFound({ params: { "*": "docs/nowhere" } }))
		);
		expect(shown("/docs/index")).toStrictEqual(
			Option.some(AppRoute.NotFound({ params: { "*": "docs/index" } }))
		);
		expect(shown("/blog/nowhere")).toStrictEqual(
			Option.some(AppRoute.NotFound({ params: { "*": "blog/nowhere" } }))
		);
	});
});

describe("an address with a slash at its end", () => {
	it("is the same page as without it", () => {
		expect(parsed("/blog/")).toStrictEqual(Option.some(AppRoute.Blog()));
		expect(parsed("/")).toStrictEqual(Option.some(AppRoute.Home()));
	});
});

describe("the passage on the front page", () => {
	it("has no sentence before the first is spoken", () => {
		expect(sentenceAt(0)).toBeNull();
	});

	it("stays on a sentence through the quiet after it", () => {
		expect(sentenceAt(1.9)).toBe(0);
		expect(sentenceAt(2.3)).toBe(1);
	});

	it("is in the order it is spoken, with no sentence over another", () => {
		const overlaps = PASSAGE.filter(
			(spoken, index) => spoken.end > (PASSAGE[index + 1]?.start ?? Infinity)
		);

		expect(overlaps).toStrictEqual([]);
	});
});
