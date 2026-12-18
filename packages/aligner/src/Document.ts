import { strFromU8 } from "fflate";

import type { Book } from "./Epub.ts";

export interface DocumentSection {
	readonly path: string;
	readonly title?: string | undefined;
	readonly markup: string;
}

export interface Document {
	readonly title?: string | undefined;
	readonly byline?: string | undefined;
	readonly language?: string | undefined;
	readonly source?: string | undefined;
	readonly sections: ReadonlyArray<DocumentSection>;
	readonly files?: ReadonlyMap<string, Uint8Array> | undefined;
	readonly cover?: string | undefined;
	readonly skipUnread?: boolean | undefined;
}

export interface XhtmlDocumentOptions {
	readonly title?: string | undefined;
	readonly language?: string | undefined;
	readonly body: string;
}

export const DEFAULT_SECTION_PATH = "section-1.xhtml";

export const nonEmptyTrimmed = (
	value: string | undefined
): string | undefined => {
	const trimmed = value?.trim();

	return trimmed === undefined || trimmed === "" ? undefined : trimmed;
};

const isValidXmlCodePoint = (code: number): boolean =>
	code === 0x09 ||
	code === 0x0a ||
	code === 0x0d ||
	(code >= 0x20 && code <= 0xd7_ff) ||
	(code >= 0xe0_00 && code <= 0xff_fd) ||
	(code >= 0x1_00_00 && code <= 0x10_ff_ff);

export const stripInvalidXml = (text: string): string => {
	let out = "";

	for (const char of text) {
		const code = char.codePointAt(0);

		if (code !== undefined && isValidXmlCodePoint(code)) {
			out += char;
		}
	}

	return out;
};

export const escapeXmlText = (text: string): string =>
	stripInvalidXml(text)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");

export const escapeXmlAttribute = (value: string): string =>
	escapeXmlText(value).replaceAll('"', "&quot;");

export const wrapXhtmlDocument = (options: XhtmlDocumentOptions): string => {
	const language = nonEmptyTrimmed(options.language);

	const languageAttrs =
		language === undefined
			? ""
			: ` xml:lang="${escapeXmlAttribute(language)}" lang="${escapeXmlAttribute(language)}"`;

	const title = escapeXmlText(options.title ?? "");

	return (
		`<html xmlns="http://www.w3.org/1999/xhtml"${languageAttrs}>` +
		`<head><meta charset="utf-8"/><title>${title}</title></head>` +
		`<body>${options.body}</body></html>`
	);
};

export const fromEpub = (book: Book): Document => ({
	sections: book.sections.flatMap((section) =>
		section.narrated
			? [
					{
						path: section.path,
						title: book.titles.get(section.path),
						markup: strFromU8(book.files.get(section.path) ?? new Uint8Array()),
					},
				]
			: []
	),
	files: book.files,
	cover: book.cover,
	skipUnread: true,
});
