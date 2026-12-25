import { Parser } from "htmlparser2";

export interface PdfWord {
	readonly text: string;
	readonly left: number;
	readonly right: number;
	readonly height: number;
}

export interface PdfLine {
	readonly block: number;
	readonly words: ReadonlyArray<PdfWord>;
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
}

export interface PdfPage {
	readonly width: number;
	readonly height: number;
	readonly lines: ReadonlyArray<PdfLine>;
}

const MAX_TILT = 3;

const numberIn = (
	attributes: Readonly<Record<string, string>>,
	name: string
): number => {
	const value = Number(attributes[name]);

	return Number.isFinite(value) ? value : 0;
};

const isUpright = ({ left, right, top, bottom }: PdfLine): boolean =>
	bottom - top <= (right - left) * MAX_TILT;

export const pdfPagesOf = (layout: string): ReadonlyArray<PdfPage> => {
	const pages: Array<PdfPage> = [];
	let lines: Array<PdfLine> = [];
	let words: Array<PdfWord> = [];
	let text = "";

	let page = { width: 0, height: 0 };
	let line = { left: 0, right: 0, top: 0, bottom: 0 };
	let word = { left: 0, right: 0, height: 0 };
	let block = 0;

	const parser = new Parser(
		{
			onopentag: (name, attributes) => {
				const at = (key: string) => numberIn(attributes, key);

				if (name === "page") {
					page = { width: at("width"), height: at("height") };
					lines = [];
				} else if (name === "block") {
					block += 1;
				} else if (name === "line") {
					line = {
						left: at("xMin"),
						right: at("xMax"),
						top: at("yMin"),
						bottom: at("yMax"),
					};
					words = [];
				} else if (name === "word") {
					word = {
						left: at("xMin"),
						right: at("xMax"),
						height: at("yMax") - at("yMin"),
					};
					text = "";
				}
			},
			ontext: (data) => {
				text += data;
			},
			onclosetag: (name) => {
				if (name === "word") {
					const trimmed = text.normalize("NFKC").trim();

					if (trimmed !== "") {
						words.push({ ...word, text: trimmed });
					}
				} else if (name === "line") {
					const found = { ...line, block, words };

					if (words.length > 0 && isUpright(found)) {
						lines.push(found);
					}
				} else if (name === "page") {
					pages.push({ ...page, lines });
				}
			},
		},
		{ xmlMode: true }
	);

	parser.write(layout);
	parser.end();

	return pages;
};
