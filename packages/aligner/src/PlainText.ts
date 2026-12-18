import type { Document } from "./Document.ts";
import {
	DEFAULT_SECTION_PATH,
	escapeXmlText,
	nonEmptyTrimmed,
	wrapXhtmlDocument,
} from "./Document.ts";

export interface PlainTextOptions {
	readonly path?: string | undefined;
	readonly title?: string | undefined;
	readonly byline?: string | undefined;
	readonly language?: string | undefined;
	readonly source?: string | undefined;
}

const MAX_INFERRED_TITLE = 80;

const inferTitle = (
	paragraphs: ReadonlyArray<ReadonlyArray<string>>
): string | undefined => {
	const firstLine = paragraphs[0]?.[0]?.trim() ?? "";

	if (firstLine === "") {
		return undefined;
	}

	if (firstLine.length <= MAX_INFERRED_TITLE) {
		return firstLine;
	}

	const cut = firstLine.slice(0, MAX_INFERRED_TITLE);
	const space = cut.lastIndexOf(" ");

	return (space > MAX_INFERRED_TITLE / 2 ? cut.slice(0, space) : cut).trim();
};

const paragraphsOf = (sourceText: string): Array<Array<string>> => {
	const normalized = sourceText
		.replace(/^\uFEFF/u, "")
		.replaceAll("\r\n", "\n")
		.replaceAll("\r", "\n");

	return normalized.split(/\n[ \t]*\n+/u).flatMap((block) => {
		const trimmed = block.trim();

		if (trimmed === "") {
			return [];
		}

		return [trimmed.split("\n")];
	});
};

export const fromPlainText = (
	sourceText: string,
	options?: PlainTextOptions
): Document => {
	const path = nonEmptyTrimmed(options?.path) ?? DEFAULT_SECTION_PATH;
	const paragraphs = paragraphsOf(sourceText);
	const title = nonEmptyTrimmed(options?.title) ?? inferTitle(paragraphs);
	const byline = nonEmptyTrimmed(options?.byline);
	const language = nonEmptyTrimmed(options?.language);
	const source = nonEmptyTrimmed(options?.source);

	const body = paragraphs
		.map((lines) => `<p>${lines.map(escapeXmlText).join("<br/>")}</p>`)
		.join("");

	const markup = wrapXhtmlDocument({ title, language, body });

	return {
		title,
		byline,
		language,
		source,
		sections: [{ path, title, markup }],
		skipUnread: false,
	};
};
