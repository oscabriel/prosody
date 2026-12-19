import { isTag, isText } from "domhandler";
import type { AnyNode, Element } from "domhandler";
import { Option } from "effect";
import { parseDocument } from "htmlparser2";

import type { Document } from "./Document.ts";
import {
	DEFAULT_SECTION_PATH,
	escapeXmlAttribute,
	escapeXmlText,
	nonEmptyTrimmed,
	wrapXhtmlDocument,
} from "./Document.ts";

export interface ArticleOptions {
	readonly title?: string | undefined;
	readonly byline?: string | undefined;
	readonly language?: string | undefined;
	readonly source?: string | undefined;
	readonly files?: ReadonlyMap<string, Uint8Array> | undefined;
}

const MAX_DEPTH = 300;

const OPENING_LENGTH = 400;

const EMPTY_FILES: ReadonlyMap<string, Uint8Array> = new Map();

const DROPPED = new Set([
	"area",
	"audio",
	"base",
	"button",
	"canvas",
	"dialog",
	"embed",
	"form",
	"frame",
	"frameset",
	"head",
	"iframe",
	"input",
	"link",
	"map",
	"math",
	"meta",
	"nav",
	"noembed",
	"noframes",
	"noscript",
	"object",
	"param",
	"script",
	"select",
	"source",
	"style",
	"svg",
	"template",
	"textarea",
	"title",
	"track",
	"video",
]);

const BLOCKS: ReadonlyMap<string, string> = new Map([
	["address", "div"],
	["article", "div"],
	["aside", "div"],
	["blockquote", "blockquote"],
	["center", "div"],
	["dd", "dd"],
	["details", "div"],
	["div", "div"],
	["dl", "dl"],
	["dt", "dt"],
	["figcaption", "figcaption"],
	["figure", "figure"],
	["footer", "div"],
	["h1", "h2"],
	["h2", "h2"],
	["h3", "h3"],
	["h4", "h4"],
	["h5", "h5"],
	["h6", "h6"],
	["header", "div"],
	["li", "li"],
	["main", "div"],
	["ol", "ol"],
	["p", "p"],
	["pre", "pre"],
	["section", "div"],
	["summary", "p"],
	["ul", "ul"],
]);

const INLINES = new Set([
	"abbr",
	"b",
	"bdi",
	"bdo",
	"cite",
	"code",
	"del",
	"dfn",
	"em",
	"i",
	"ins",
	"kbd",
	"mark",
	"q",
	"s",
	"samp",
	"small",
	"strong",
	"sub",
	"sup",
	"time",
	"u",
	"var",
]);

const TABLE_PARTS = new Set([
	"caption",
	"table",
	"tbody",
	"td",
	"tfoot",
	"th",
	"thead",
	"tr",
]);

const CELLS = new Set(["td", "th"]);

const LANGUAGE = /^[a-z]{2,8}(?:-[a-z\d]{1,8})*$/iu;

const DIRECTION = /^(?:ltr|rtl|auto)$/u;

const SPAN = /^[1-9]\d?$/u;

const ORDINAL = /^-?\d{1,6}$/u;

const LOCAL_IMAGE = /^images\/[\w-]+\.(?:jpg|png|gif|webp)$/u;

const urlOf = Option.liftThrowable((value: string) => new URL(value));

const attribute = (name: string, value: string | undefined, allowed: RegExp) =>
	value !== undefined && allowed.test(value)
		? ` ${name}="${escapeXmlAttribute(value)}"`
		: "";

const commonAttributes = ({ attribs }: Element): string =>
	attribute("lang", attribs.lang, LANGUAGE) +
	attribute("dir", attribs.dir, DIRECTION);

const ownedRows = (
	nodes: ReadonlyArray<AnyNode>
): ReadonlyArray<ReadonlyArray<Element>> =>
	nodes.flatMap((node) => {
		if (!isTag(node) || node.name === "table") {
			return [];
		}

		if (node.name !== "tr") {
			return ownedRows(node.children);
		}

		const cells = node.children.filter(isTag);

		return [cells.filter(({ name }) => CELLS.has(name))];
	});

const holdsData = (table: Element): boolean => {
	if (/^(?:presentation|none)$/u.test(table.attribs.role ?? "")) {
		return false;
	}

	const rows = ownedRows(table.children);

	return (
		rows.length > 1 &&
		rows.filter((cells) => cells.length > 1).length > rows.length / 2
	);
};

const hasContent = (markup: string): boolean =>
	markup.includes("<img") || /(?:^|>)\s*[^\s<]/u.test(markup);

const openingOf = (markup: string): string =>
	markup
		.slice(0, OPENING_LENGTH)
		.replaceAll(/<[^>]*>/gu, " ")
		.replaceAll(/\s+/gu, " ");

const linkOf = ({ attribs }: Element, inner: string): string =>
	urlOf(attribs.href ?? "").pipe(
		Option.filter(
			({ protocol, username, password }) =>
				["http:", "https:"].includes(protocol) &&
				username === "" &&
				password === ""
		),
		Option.match({
			onNone: () => inner,
			onSome: ({ href }) =>
				`<a href="${escapeXmlAttribute(href)}" rel="noopener noreferrer">${inner}</a>`,
		})
	);

export const fromArticle = (
	html: string,
	options?: ArticleOptions
): Document => {
	const files = options?.files ?? EMPTY_FILES;
	const title = nonEmptyTrimmed(options?.title);
	const byline = nonEmptyTrimmed(options?.byline);
	const language = nonEmptyTrimmed(options?.language);
	const source = nonEmptyTrimmed(options?.source);

	const imageOf = ({ attribs }: Element): string => {
		const src = attribs.src ?? "";
		const alt = attribs.alt ?? "";

		return LOCAL_IMAGE.test(src) && files.has(src)
			? `<img src="${escapeXmlAttribute(src)}" alt="${escapeXmlAttribute(alt)}"/>`
			: escapeXmlText(alt);
	};

	const rebuilt = (
		nodes: ReadonlyArray<AnyNode>,
		depth: number,
		keepsTable: boolean
	): string =>
		nodes
			.map((node) => {
				if (isText(node)) {
					return escapeXmlText(node.data);
				}

				return isTag(node) && depth < MAX_DEPTH
					? elementOf(node, depth + 1, keepsTable)
					: "";
			})
			.join("");

	const tablePartOf = (
		element: Element,
		depth: number,
		keepsTable: boolean
	): string => {
		const { name, attribs } = element;
		const keeps = name === "table" ? holdsData(element) : keepsTable;
		const inner = rebuilt(element.children, depth, keeps);

		if (!keeps) {
			const isPart = CELLS.has(name) || name === "caption";

			return isPart && hasContent(inner) ? `<div>${inner}</div>` : inner;
		}

		const spans = CELLS.has(name)
			? attribute("colspan", attribs.colspan, SPAN) +
				attribute("rowspan", attribs.rowspan, SPAN)
			: "";

		return `<${name}${spans}${commonAttributes(element)}>${inner}</${name}>`;
	};

	const elementOf = (
		element: Element,
		depth: number,
		keepsTable: boolean
	): string => {
		const { name, attribs } = element;

		if (DROPPED.has(name)) {
			return "";
		}

		if (name === "img") {
			return imageOf(element);
		}

		if (name === "br" || name === "hr") {
			return `<${name}/>`;
		}

		if (TABLE_PARTS.has(name)) {
			return tablePartOf(element, depth, keepsTable);
		}

		const inner = rebuilt(element.children, depth, keepsTable);

		if (name === "a") {
			return linkOf(element, inner);
		}

		if (INLINES.has(name)) {
			return inner === ""
				? ""
				: `<${name}${commonAttributes(element)}>${inner}</${name}>`;
		}

		const block = BLOCKS.get(name);

		if (block === undefined) {
			return inner;
		}

		if (!hasContent(inner)) {
			return "";
		}

		const start =
			block === "ol" ? attribute("start", attribs.start, ORDINAL) : "";

		return `<${block}${start}${commonAttributes(element)}>${inner}</${block}>`;
	};

	const heading = title === undefined ? "" : `<h1>${escapeXmlText(title)}</h1>`;

	const article = rebuilt(parseDocument(html).children, 0, false);

	const isCredited =
		byline === undefined || openingOf(article).includes(byline);

	const credit = isCredited ? "" : `<p>${escapeXmlText(`By ${byline}`)}</p>`;

	return {
		title,
		byline,
		language,
		source,
		sections: [
			{
				path: DEFAULT_SECTION_PATH,
				title,
				markup: wrapXhtmlDocument({
					title,
					language,
					body: hasContent(article) ? `${heading}${credit}${article}` : "",
				}),
			},
		],
		files,
		skipUnread: false,
	};
};
