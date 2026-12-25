import type { Document, DocumentSection } from "./Document.ts";
import {
	escapeXmlText,
	nonEmptyTrimmed,
	wrapXhtmlDocument,
} from "./Document.ts";
import { pdfPagesOf } from "./PdfLayout.ts";
import { pdfBlocksOf } from "./PdfText.ts";
import type { PdfBlock } from "./PdfText.ts";

export interface PdfOptions {
	readonly title?: string | undefined;
	readonly byline?: string | undefined;
	readonly language?: string | undefined;
	readonly source?: string | undefined;
}

const MAX_SECTION_TITLE = 120;

const textOf = ({ runs }: PdfBlock): string =>
	runs.map(({ text }) => text).join("");

const markupOf = (block: PdfBlock): string => {
	const tag = block.kind === "heading" ? "h2" : "p";
	const [first, ...rest] = block.runs;

	const opening = first === undefined ? "" : escapeXmlText(first.text);

	const later = rest
		.map(
			({ page, text }) =>
				`<span data-original-page="${page}">${escapeXmlText(text)}</span>`
		)
		.join("");

	const small = block.kind === "aside" ? ' class="pdf-aside"' : "";

	return `<${tag}${small} data-original-page="${first?.page ?? 1}">${opening}${later}</${tag}>`;
};

const chaptersOf = (
	blocks: ReadonlyArray<PdfBlock>
): ReadonlyArray<ReadonlyArray<PdfBlock>> => {
	const chapters: Array<Array<PdfBlock>> = [];

	for (const block of blocks) {
		const last = chapters.at(-1);
		const hasProse = last?.some(({ kind }) => kind !== "heading") ?? false;

		if (last === undefined || (block.kind === "heading" && hasProse)) {
			chapters.push([block]);
		} else {
			last.push(block);
		}
	}

	return chapters;
};

export const fromPdf = (layout: string, options?: PdfOptions): Document => {
	const blocks = pdfBlocksOf(pdfPagesOf(layout));
	const heading = blocks.find(({ kind }) => kind === "heading");

	const title =
		nonEmptyTrimmed(options?.title) ??
		(heading === undefined
			? undefined
			: textOf(heading).slice(0, MAX_SECTION_TITLE));

	const language = nonEmptyTrimmed(options?.language);

	const sections = chaptersOf(blocks).map((chapter, index): DocumentSection => {
		const [first] = chapter;

		const name =
			first?.kind === "heading"
				? textOf(first).slice(0, MAX_SECTION_TITLE)
				: title;

		return {
			path: `section-${index + 1}.xhtml`,
			title: name,
			markup: wrapXhtmlDocument({
				title: name,
				language,
				body: chapter.map(markupOf).join(""),
			}),
		};
	});

	return {
		title,
		byline: nonEmptyTrimmed(options?.byline),
		language,
		source: nonEmptyTrimmed(options?.source),
		sections,
		skipUnread: false,
	};
};
