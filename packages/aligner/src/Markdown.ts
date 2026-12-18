import { Match, Option } from "effect";
import { Markdown, MarkdownParser } from "effect/ui/html";

import type { Document } from "./Document.ts";
import {
	DEFAULT_SECTION_PATH,
	escapeXmlAttribute,
	escapeXmlText,
	nonEmptyTrimmed,
	wrapXhtmlDocument,
} from "./Document.ts";
import { relative, resolve } from "./Epub.ts";

export interface MarkdownOptions {
	readonly path?: string | undefined;
	readonly title?: string | undefined;
	readonly byline?: string | undefined;
	readonly language?: string | undefined;
	readonly source?: string | undefined;
	readonly files?: ReadonlyMap<string, Uint8Array> | undefined;
	readonly cover?: string | undefined;
}

interface RenderContext {
	readonly files: ReadonlyMap<string, Uint8Array>;
	readonly sectionPath: string;
}

const EMPTY_FILES: ReadonlyMap<string, Uint8Array> = new Map();

const SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

const SAFE_LANGUAGE = /^[a-z0-9_+-]+$/iu;

const ALIGNMENT_STYLE: Readonly<Record<Markdown.Alignment, string>> = {
	None: "",
	Left: ' style="text-align:left"',
	Center: ' style="text-align:center"',
	Right: ' style="text-align:right"',
};

const safeResolve = Option.liftThrowable(resolve);

const localAssetSrc = (
	context: RenderContext,
	url: string
): string | undefined => {
	const href = url.trim();

	if (
		href === "" ||
		href.startsWith("#") ||
		href.startsWith("//") ||
		SCHEME.test(href)
	) {
		return undefined;
	}

	const pathPart = (href.split("?")[0] ?? "").split("#")[0] ?? "";
	const resolved = safeResolve(context.sectionPath, pathPart);

	if (Option.isNone(resolved)) {
		return undefined;
	}

	const target = resolved.value;

	if (target === "" || target.endsWith("/") || !context.files.has(target)) {
		return undefined;
	}

	return relative(context.sectionPath, target);
};

const titleAttrOf = (title: Option.Option<string>): string =>
	Option.match(title, {
		onNone: () => "",
		onSome: (value) => ` title="${escapeXmlAttribute(value)}"`,
	});

const plainInlines = (inlines: ReadonlyArray<Markdown.Inline>): string =>
	inlines
		.map((node) =>
			Match.valueTags(node, {
				Text: (text) => text.value,
				InlineCode: (code) => code.value,
				HardBreak: () => " ",
				Emphasis: (em) => plainInlines(em.content),
				Strong: (strong) => plainInlines(strong.content),
				Strikethrough: (del) => plainInlines(del.content),
				Link: (link) => plainInlines(link.content),
				Image: (image) => image.alt,
			})
		)
		.join("");

const headingTextOf = (block: Markdown.Block): Option.Option<string> =>
	Match.value(block).pipe(
		Match.tag("Heading", (heading) =>
			Option.fromUndefinedOr(
				nonEmptyTrimmed(plainInlines(heading.content).replaceAll(/\s+/gu, " "))
			)
		),
		Match.orElse(() => Option.none())
	);

const firstHeadingTitle = (
	blocks: ReadonlyArray<Markdown.Block>
): string | undefined => {
	for (const block of blocks) {
		const heading = headingTextOf(block);

		if (Option.isSome(heading)) {
			return heading.value;
		}
	}

	return undefined;
};

const renderInlines = (
	inlines: ReadonlyArray<Markdown.Inline>,
	context: RenderContext
): string =>
	inlines
		.map((node) =>
			Match.valueTags(node, {
				Text: (text) => escapeXmlText(text.value),
				InlineCode: (code) => `<code>${escapeXmlText(code.value)}</code>`,
				HardBreak: () => "<br/>",
				Emphasis: (em) => `<em>${renderInlines(em.content, context)}</em>`,
				Strong: (strong) =>
					`<strong>${renderInlines(strong.content, context)}</strong>`,
				Strikethrough: (del) =>
					`<del>${renderInlines(del.content, context)}</del>`,
				Link: (link) => {
					const inner = renderInlines(link.content, context);

					if (!Markdown.isAllowedUrl(link.url)) {
						return inner;
					}

					return `<a href="${escapeXmlAttribute(link.url)}"${titleAttrOf(link.title)}>${inner}</a>`;
				},
				Image: (image) => {
					const src = localAssetSrc(context, image.url);

					if (src === undefined) {
						return escapeXmlText(image.alt);
					}

					return `<img src="${escapeXmlAttribute(src)}" alt="${escapeXmlAttribute(image.alt)}"${titleAttrOf(image.title)}/>`;
				},
			})
		)
		.join("");

const renderRow = (
	row: Markdown.TableRow,
	alignments: ReadonlyArray<Markdown.Alignment>,
	isHeader: boolean,
	context: RenderContext
): string => {
	const tag = isHeader ? "th" : "td";

	const cells = row.cells
		.map((cell, index) => {
			const alignment = alignments[index] ?? "None";
			const style = ALIGNMENT_STYLE[alignment];

			return `<${tag}${style}>${renderInlines(cell.content, context)}</${tag}>`;
		})
		.join("");

	return `<tr>${cells}</tr>`;
};

const renderListItem = (
	item: Markdown.ListItem,
	context: RenderContext
): string => {
	const checkbox = Option.match(item.checked, {
		onNone: () => "",
		onSome: (checked) =>
			checked
				? '<input type="checkbox" disabled="disabled" checked="checked"/>'
				: '<input type="checkbox" disabled="disabled"/>',
	});

	return `<li>${checkbox}${renderBlocks(item.blocks, context)}</li>`;
};

const renderBlocks = (
	blocks: ReadonlyArray<Markdown.Block>,
	context: RenderContext
): string =>
	blocks
		.map((block) =>
			Match.valueTags(block, {
				Heading: (heading) =>
					`<h${heading.level}>${renderInlines(heading.content, context)}</h${heading.level}>`,
				Paragraph: (paragraph) =>
					`<p>${renderInlines(paragraph.content, context)}</p>`,
				CodeBlock: (code) => {
					const classAttr = Option.match(code.language, {
						onNone: () => "",
						onSome: (lang) =>
							SAFE_LANGUAGE.test(lang)
								? ` class="language-${escapeXmlAttribute(lang)}"`
								: "",
					});

					return `<pre><code${classAttr}>${escapeXmlText(code.value)}</code></pre>`;
				},
				List: (list) => {
					const items = list.items
						.map((item) => renderListItem(item, context))
						.join("");

					if (!list.isOrdered) {
						return `<ul>${items}</ul>`;
					}

					const startAttr = Option.match(list.startNumber, {
						onNone: () => "",
						onSome: (start) => (start === 1 ? "" : ` start="${start}"`),
					});

					return `<ol${startAttr}>${items}</ol>`;
				},
				Blockquote: (quote) =>
					`<blockquote>${renderBlocks(quote.blocks, context)}</blockquote>`,
				ThematicBreak: () => "<hr/>",
				Table: (table) => {
					const head = `<thead>${renderRow(table.headerRow, table.alignments, true, context)}</thead>`;

					const body =
						table.bodyRows.length === 0
							? ""
							: `<tbody>${table.bodyRows.map((row) => renderRow(row, table.alignments, false, context)).join("")}</tbody>`;

					return `<table>${head}${body}</table>`;
				},
				Island: (island) => renderBlocks(island.blocks, context),
			})
		)
		.join("");

export const fromMarkdown = (
	sourceText: string,
	options?: MarkdownOptions
): Document => {
	const path = nonEmptyTrimmed(options?.path) ?? DEFAULT_SECTION_PATH;
	const files = options?.files ?? EMPTY_FILES;

	const { document } = MarkdownParser.parseMarkdownLenient(sourceText, {
		islands: {},
	});

	const title =
		nonEmptyTrimmed(options?.title) ?? firstHeadingTitle(document.blocks);

	const byline = nonEmptyTrimmed(options?.byline);
	const language = nonEmptyTrimmed(options?.language);
	const source = nonEmptyTrimmed(options?.source);

	const body = renderBlocks(document.blocks, {
		files,
		sectionPath: path,
	});

	const markup = wrapXhtmlDocument({ title, language, body });

	const cover =
		options?.cover !== undefined && files.has(options.cover)
			? options.cover
			: undefined;

	return {
		title,
		byline,
		language,
		source,
		sections: [{ path, title, markup }],
		files,
		cover,
		skipUnread: false,
	};
};
