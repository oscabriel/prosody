import { isTag } from "domhandler";
import type { AnyNode, Element } from "domhandler";
import { strFromU8 } from "fflate";
import { parseDocument } from "htmlparser2";

import type { Book } from "./Epub.ts";
import { resolve } from "./Epub.ts";
import { headingOf } from "./Sections.ts";
import { mark } from "./Sentences.ts";

export interface TitledSection {
	readonly path: string;
	readonly title: string;
	readonly sentences: number;
}

export interface MarkedSections {
	readonly markups: ReadonlyMap<string, string>;
	readonly sections: ReadonlyArray<TitledSection>;
	readonly sentences: ReadonlyArray<{
		readonly key: string;
		readonly text: string;
	}>;
	readonly assets: ReadonlyArray<string>;
}

const DROPPED = new Set(["script", "style", "link", "meta", "title"]);

const SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

const localOf = (element: Element) =>
	element.name.toLowerCase().replace(/^.*:/u, "");

const findBody = (nodes: ReadonlyArray<AnyNode>): Element | undefined => {
	for (const node of nodes) {
		if (isTag(node)) {
			if (localOf(node) === "body") {
				return node;
			}

			const found = findBody(node.children);

			if (found !== undefined) {
				return found;
			}
		}
	}

	return undefined;
};

const shown = (nodes: ReadonlyArray<AnyNode>): Array<Element> =>
	nodes.flatMap((node) =>
		isTag(node) && !DROPPED.has(localOf(node))
			? [node, ...shown(node.children)]
			: []
	);

const referencesOf = (element: Element): Array<string> =>
	localOf(element) === "a"
		? []
		: Object.entries(element.attribs).flatMap(([name, value]) => {
				const key = name.toLowerCase();

				return key === "src" || key === "href" || key.endsWith(":href")
					? [value]
					: [];
			});

export const assetsOf = (
	book: Book,
	path: string,
	markup: string
): Array<string> => {
	const body =
		findBody(parseDocument(markup, { xmlMode: true }).children) ??
		findBody(parseDocument(markup).children);

	if (body === undefined) {
		return [];
	}

	return shown(body.children).flatMap((element) =>
		referencesOf(element).flatMap((reference) => {
			const href = reference.trim();

			if (
				href === "" ||
				href.startsWith("#") ||
				href.startsWith("//") ||
				SCHEME.test(href)
			) {
				return [];
			}

			const target = resolve(path, href.split("?")[0] ?? "");

			return target === "" || target.endsWith("/") || !book.files.has(target)
				? []
				: [target];
		})
	);
};

export const markSections = (book: Book): MarkedSections => {
	const markups = new Map<string, string>();
	const sections: Array<TitledSection> = [];
	const assets = new Set<string>();

	const sentences = book.sections
		.filter((section) => section.narrated)
		.flatMap((section) => {
			const marked = mark(
				strFromU8(book.files.get(section.path) ?? new Uint8Array()),
				"ps-"
			);

			markups.set(section.path, marked.markup);

			if (marked.sentences.length > 0) {
				sections.push({
					path: section.path,
					title: book.titles.get(section.path) ?? headingOf(marked.markup),
					sentences: marked.sentences.length,
				});

				for (const asset of assetsOf(book, section.path, marked.markup)) {
					assets.add(asset);
				}
			}

			return marked.sentences.map((sentence) => ({
				key: `${section.path}#${sentence.id}`,
				text: sentence.text,
			}));
		});

	return { markups, sections, sentences, assets: [...assets].toSorted() };
};
