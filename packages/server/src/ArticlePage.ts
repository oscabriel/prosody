import { Readability } from "@mozilla/readability";
import { Element, isTag, isText, Text } from "domhandler";
import type { AnyNode, ChildNode } from "domhandler";
import { Option, Result, Schema } from "effect";
import { parseDocument, Parser } from "htmlparser2";
import { DOMParser } from "linkedom";

import { isPublicLink, webUrlOf } from "./PublicLink.ts";

const MAX_DEPTH = 128;

const MAX_NESTED_TEXT = 30_000_000;

const MAX_ELEMENTS = 25_000;

const PARSE_STEP = 16_384;

const MIN_ARTICLE_TEXT = 400;

const MAX_TEASER_TEXT = 2500;

const MAX_SIGN_IN_TEXT = 1000;

const MAX_BYLINE = 120;

const WANTED_IMAGE_WIDTH = 1200;

const CHARSET_SCAN = 2048;

const KEPT_ATTRIBUTES = new Set([
	"alt",
	"colspan",
	"dir",
	"lang",
	"reversed",
	"role",
	"rowspan",
	"start",
]);

const MAX_ATTRIBUTE = 300;

const MAX_LONG_ATTRIBUTE = 4096;

const LONG_ATTRIBUTES = new Map([
	["a", "href"],
	["meta", "content"],
]);

const READ_ATTRIBUTES = new Set([
	"aria-hidden",
	"aria-modal",
	"class",
	"colspan",
	"datatable",
	"dir",
	"hidden",
	"id",
	"itemprop",
	"itemscope",
	"itemtype",
	"lang",
	"name",
	"property",
	"rel",
	"reversed",
	"role",
	"rowspan",
	"start",
	"style",
	"summary",
	"type",
]);

const VOID_ELEMENTS = new Set([
	"area",
	"br",
	"col",
	"hr",
	"img",
	"meta",
	"source",
	"track",
	"wbr",
]);

const REMOVED_BEFORE_READING = new Set([
	"base",
	"button",
	"canvas",
	"embed",
	"form",
	"iframe",
	"input",
	"link",
	"object",
	"select",
	"style",
	"svg",
	"template",
	"textarea",
]);

const ASKS_FOR_ACCOUNT =
	/\b(?:(?:subscribe|sign in|sign up|log in|register)\s+(?:now\s+)?(?:to|and)\s+(?:continue|keep|read|unlock|view|finish)|create (?:a free |an )?account to|for (?:paid |paying )?subscribers only|(?:post|story|article) is for (?:paid |paying )?(?:subscribers|members))\b/iu;

const NOT_FREE = /"isAccessibleForFree"\s*:\s*"?false/iu;

export class ArticleUnreadable extends Schema.TaggedError<ArticleUnreadable>()(
	"ArticleUnreadable",
	{
		problem: Schema.Literals([
			"encoding",
			"too-complex",
			"too-little",
			"locked",
		]),
	}
) {}

export interface ArticlePage {
	readonly title: string | null;
	readonly byline: string | null;
	readonly language: string | null;
	readonly images: ReadonlyArray<URL>;
	readonly withImages: (files: ReadonlyMap<string, string>) => {
		readonly html: string;
		readonly missing: number;
	};
}

const Extracted = Schema.Struct({
	title: Schema.optional(Schema.NullOr(Schema.String)),
	byline: Schema.optional(Schema.NullOr(Schema.String)),
	lang: Schema.optional(Schema.NullOr(Schema.String)),
	content: Schema.String,
	textContent: Schema.String,
});

type Extracted = typeof Extracted.Type;

const charsetIn = (text: string): string | undefined =>
	/charset\s*=\s*["']?(?<label>[\w.:-]+)/iu.exec(text)?.groups?.label;

const markedEncodingOf = (bytes: Uint8Array): string | undefined => {
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		return "utf-8";
	}

	if (bytes[0] === 0xff && bytes[1] === 0xfe) {
		return "utf-16le";
	}

	return bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : undefined;
};

const textOfPage = Option.liftThrowable(
	(bytes: Uint8Array, contentType: string) => {
		const declared = new TextDecoder("latin1").decode(
			bytes.subarray(0, CHARSET_SCAN)
		);

		const label =
			markedEncodingOf(bytes) ??
			charsetIn(contentType) ??
			charsetIn(declared) ??
			"utf-8";

		return new TextDecoder(label).decode(bytes);
	}
);

const isBounded = (html: string): boolean => {
	const seen = { depth: 0, deepest: 0, elements: 0, nestedText: 0 };

	const parser = new Parser({
		onopentagname: () => {
			seen.depth += 1;
			seen.elements += 1;
			seen.deepest = Math.max(seen.deepest, seen.depth);
		},
		onclosetag: () => {
			seen.depth -= 1;
		},
		ontext: (data) => {
			seen.nestedText += data.length * seen.depth;
		},
	});

	for (let at = 0; at < html.length; at += PARSE_STEP) {
		parser.write(html.slice(at, at + PARSE_STEP));

		if (
			seen.deepest > MAX_DEPTH ||
			seen.elements > MAX_ELEMENTS ||
			seen.nestedText > MAX_NESTED_TEXT
		) {
			return false;
		}
	}

	return true;
};

const descendantsOf = (nodes: ReadonlyArray<AnyNode>): Array<Element> =>
	nodes.flatMap((node) =>
		isTag(node) ? [node, ...descendantsOf(node.children)] : []
	);

const shownText = (nodes: ReadonlyArray<AnyNode>): string =>
	nodes
		.map((node) => {
			if (isText(node)) {
				return node.data;
			}

			return isTag(node) && node.name !== "script"
				? shownText(node.children)
				: "";
		})
		.join("");

const escaped = (text: string): string =>
	text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");

const markupOf = (nodes: ReadonlyArray<AnyNode>): string =>
	nodes
		.map((node) => {
			if (isText(node)) {
				return escaped(node.data);
			}

			if (!isTag(node)) {
				return "";
			}

			const attributes = Object.entries(node.attribs)
				.map(([name, value]) => ` ${name}="${escaped(value)}"`)
				.join("");

			if (VOID_ELEMENTS.has(node.name)) {
				return `<${node.name}${attributes}>`;
			}

			const inner =
				node.name === "script"
					? node.children
							.map((child) => (isText(child) ? child.data : ""))
							.join("")
					: markupOf(node.children);

			return `<${node.name}${attributes}>${inner}</${node.name}>`;
		})
		.join("");

const cleaned = (value: string | null | undefined): string | null => {
	const text = (value ?? "").replaceAll(/\s+/gu, " ").trim();

	return text === "" ? null : text;
};

const bylineOf = (value: string | null | undefined): string | null => {
	const name = cleaned(cleaned(value)?.replace(/^by\s+/iu, ""));

	return name === null || name.length > MAX_BYLINE || /^https?:/iu.test(name)
		? null
		: name;
};

interface ReadPage {
	readonly found: Option.Option<Extracted>;
	readonly origin: Origin;
	readonly hasPassword: boolean;
	readonly asksForAccount: boolean;
}

const isRead = (node: ChildNode): boolean => {
	if (!isTag(node)) {
		return isText(node);
	}

	return node.name === "script"
		? node.attribs.type === "application/ld+json"
		: !REMOVED_BEFORE_READING.has(node.name);
};

interface PageParts {
	readonly head: ReadonlyArray<ChildNode>;
	readonly body: ReadonlyArray<ChildNode>;
}

const partsOf = (nodes: ReadonlyArray<ChildNode>): PageParts => {
	const head: Array<ChildNode> = [];
	const body: Array<ChildNode> = [];

	for (const node of nodes) {
		if (!isTag(node)) {
			body.push(node);
		} else if (node.name === "html") {
			const inner = partsOf(node.children);

			head.push(...inner.head);
			body.push(...inner.body);
		} else if (node.name === "head") {
			head.push(...node.children);
		} else if (node.name === "body") {
			body.push(...node.children);
		} else if (node.name === "title" || node.name === "meta") {
			head.push(node);
		} else {
			body.push(node);
		}
	}

	return { head, body };
};

interface Candidate {
	readonly reference: string;
	readonly width: number;
}

const widthOf = (descriptor: string): number => {
	const size = Number(descriptor.slice(0, -1));

	if (descriptor === "" || Number.isNaN(size)) {
		return WANTED_IMAGE_WIDTH / 2;
	}

	return descriptor.endsWith("w") ? size : (size * WANTED_IMAGE_WIDTH) / 2;
};

const candidatesIn = (srcset: string): ReadonlyArray<Candidate> => {
	const found: Array<Candidate> = [];
	let reference = "";

	for (const token of srcset.split(/\s+/u)) {
		const [descriptor = "", ...next] = token.split(",");

		if (reference !== "") {
			found.push({ reference, width: widthOf(descriptor) });
			reference = next.join(",");
		} else if (token.endsWith(",")) {
			found.push({ reference: token.slice(0, -1), width: widthOf("1x") });
		} else {
			reference = token;
		}
	}

	if (reference !== "") {
		found.push({ reference, width: widthOf("1x") });
	}

	return found;
};

const bestOf = (candidates: ReadonlyArray<Candidate>): string | undefined => {
	const ordered = candidates.toSorted((a, b) => a.width - b.width);

	return (
		ordered.find(({ width }) => width >= WANTED_IMAGE_WIDTH) ?? ordered.at(-1)
	)?.reference;
};

const SUPPORTED_SOURCE = /^image\/(?:jpe?g|png|gif|webp)$/iu;

const srcsetsOf = (image: Element): ReadonlyArray<string> => {
	const own = image.attribs.srcset ?? image.attribs["data-srcset"] ?? "";
	const { parent } = image;

	if (parent === null || !isTag(parent) || parent.name !== "picture") {
		return [own];
	}

	const offered = descendantsOf(parent.children).flatMap((source) =>
		source.name === "source" &&
		SUPPORTED_SOURCE.test(source.attribs.type ?? "image/jpeg")
			? [source.attribs.srcset ?? source.attribs["data-srcset"] ?? ""]
			: []
	);

	return [own, ...offered];
};

const isTrackingPixel = ({ attribs }: Element): boolean =>
	[attribs.width, attribs.height].some(
		(side) => side !== undefined && /^[0-2](?:px)?$/u.test(side.trim())
	);

interface Origin {
	readonly base: URL;
	readonly isSecure: boolean;
}

const imageUrlOf = (
	image: Element,
	{ base, isSecure }: Origin
): Option.Option<URL> => {
	const references = [
		...srcsetsOf(image).map((srcset) => bestOf(candidatesIn(srcset))),
		image.attribs["data-src"],
		image.attribs["data-original"],
		image.attribs.src,
	];

	for (const reference of references) {
		if (reference === undefined || reference.trim() === "") {
			continue;
		}

		const found = webUrlOf(reference, base);

		if (Option.isNone(found)) {
			continue;
		}

		if (isSecure) {
			found.value.protocol = "https:";
		}

		if (isPublicLink(found.value)) {
			return found;
		}
	}

	return Option.none();
};

const readAttributesOf = (element: Element, origin: Origin) => {
	const { name, attribs } = element;

	if (name === "img") {
		return {
			src: Option.match(imageUrlOf(element, origin), {
				onNone: () => "",
				onSome: ({ href }) => href,
			}),
			alt: (attribs.alt ?? "").slice(0, MAX_LONG_ATTRIBUTE),
			width: (attribs.width ?? "").slice(0, MAX_ATTRIBUTE),
			height: (attribs.height ?? "").slice(0, MAX_ATTRIBUTE),
		};
	}

	const kept = Object.entries(attribs).flatMap(([attribute, value]) => {
		if (LONG_ATTRIBUTES.get(name) === attribute) {
			return [[attribute, value.slice(0, MAX_LONG_ATTRIBUTE)] as const];
		}

		return READ_ATTRIBUTES.has(attribute)
			? [[attribute, value.slice(0, MAX_ATTRIBUTE)] as const]
			: [];
	});

	return Object.fromEntries(kept);
};

const readPage = (html: string, pageUrl: URL): ReadPage => {
	const page = parseDocument(html);
	const elements = descendantsOf(page.children);

	const base = Option.getOrElse(
		webUrlOf(
			elements.find(({ name }) => name === "base")?.attribs.href ?? "",
			pageUrl
		),
		() => pageUrl
	);

	const origin = { base, isSecure: pageUrl.protocol === "https:" };

	const hasPassword = elements.some(
		({ name, attribs }) =>
			name === "input" && attribs.type?.toLowerCase() === "password"
	);

	const reduced = elements.map((element) => ({
		element,
		attributes: readAttributesOf(element, origin),
	}));

	for (const { element, attributes } of reduced) {
		element.attribs = attributes;
		element.children = element.children.filter(isRead);
	}

	const { head, body } = partsOf(page.children);
	const asksForAccount = ASKS_FOR_ACCOUNT.test(shownText(body));

	const language =
		elements.find(({ name }) => name === "html")?.attribs.lang ?? "";

	const readable = new DOMParser().parseFromString(
		`<!doctype html><html lang="${escaped(language)}"><head>${markupOf(head)}</head><body>${markupOf(body)}</body></html>`,
		"text/html"
	);

	return {
		found: Schema.decodeUnknownOption(Extracted)(
			new Readability(readable).parse()
		),
		origin,
		hasPassword,
		asksForAccount,
	};
};

const captionOf = (image: Element): string => {
	for (let at = image.parent; at !== null; at = at.parent) {
		if (isTag(at) && at.name === "figure") {
			return shownText(
				descendantsOf(at.children).filter(({ name }) => name === "figcaption")
			);
		}
	}

	return "";
};

const imagesIn = (content: string, origin: Origin): ReadonlyArray<URL> => {
	const found = new Map<string, URL>();

	for (const element of descendantsOf(parseDocument(content).children)) {
		if (element.name === "img" && !isTrackingPixel(element)) {
			const url = imageUrlOf(element, origin);

			if (Option.isSome(url)) {
				found.set(url.value.href, url.value);
			}
		}
	}

	return [...found.values()];
};

const withImages =
	(content: string, origin: Origin): ArticlePage["withImages"] =>
	(files) => {
		let missing = 0;

		const imageFrom = (image: Element): Array<ChildNode> => {
			if (isTrackingPixel(image)) {
				return [];
			}

			const file = imageUrlOf(image, origin).pipe(
				Option.flatMap((url) => Option.fromUndefinedOr(files.get(url.href)))
			);

			const alt = cleaned(image.attribs.alt) ?? "";

			if (Option.isSome(file)) {
				return [new Element("img", { src: file.value, alt })];
			}

			missing += 1;

			return alt === "" || captionOf(image).includes(alt)
				? []
				: [new Text(alt)];
		};

		const rebuilt = (nodes: ReadonlyArray<AnyNode>): Array<ChildNode> =>
			nodes.flatMap((node): Array<ChildNode> => {
				if (isText(node)) {
					return [new Text(node.data)];
				}

				if (!isTag(node) || node.name === "source") {
					return [];
				}

				if (node.name === "img") {
					return imageFrom(node);
				}

				const children = rebuilt(node.children);

				if (node.name === "picture") {
					return children;
				}

				const attributes = Object.fromEntries(
					Object.entries(node.attribs).filter(([name]) =>
						KEPT_ATTRIBUTES.has(name)
					)
				);

				const reference = node.attribs.href ?? "#";

				const link =
					node.name === "a" && !reference.startsWith("#")
						? webUrlOf(reference, origin.base)
						: Option.none<URL>();

				if (Option.isSome(link)) {
					attributes.href = link.value.href;
				}

				return [new Element(node.name, attributes, children)];
			});

		const html = markupOf(rebuilt(parseDocument(content).children));

		return { html, missing };
	};

export const articlePageOf = (input: {
	readonly url: URL;
	readonly contentType: string;
	readonly body: Uint8Array;
}): Result.Result<ArticlePage, ArticleUnreadable> => {
	const html = textOfPage(input.body, input.contentType);

	if (Option.isNone(html)) {
		return Result.fail(new ArticleUnreadable({ problem: "encoding" }));
	}

	if (!isBounded(html.value)) {
		return Result.fail(new ArticleUnreadable({ problem: "too-complex" }));
	}

	return Result.flatMap(
		Result.try({
			try: () => readPage(html.value, input.url),
			catch: () => new ArticleUnreadable({ problem: "too-complex" }),
		}),
		({ found, origin, hasPassword, asksForAccount }) => {
			const length = Option.match(found, {
				onNone: () => 0,
				onSome: ({ textContent }) => cleaned(textContent)?.length ?? 0,
			});

			const isTeaser =
				length < MAX_TEASER_TEXT &&
				(asksForAccount || NOT_FREE.test(html.value));

			if (isTeaser || (hasPassword && length < MAX_SIGN_IN_TEXT)) {
				return Result.fail(new ArticleUnreadable({ problem: "locked" }));
			}

			if (Option.isNone(found) || length < MIN_ARTICLE_TEXT) {
				return Result.fail(new ArticleUnreadable({ problem: "too-little" }));
			}

			const { title, byline, lang, content } = found.value;

			return Result.succeed({
				title: cleaned(title),
				byline: bylineOf(byline),
				language: cleaned(lang),
				images: imagesIn(content, origin),
				withImages: withImages(content, origin),
			});
		}
	);
};

export const isWebPage = (contentType: string): boolean => {
	const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";

	return ["text/html", "application/xhtml+xml"].includes(type);
};
