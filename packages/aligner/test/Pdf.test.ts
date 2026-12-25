import { assert, describe, it } from "@effect/vitest";

import { markDocument } from "../src/MarkedSections.ts";
import { fromPdf } from "../src/Pdf.ts";
import { pdfPagesOf } from "../src/PdfLayout.ts";
import { pdfBlocksOf } from "../src/PdfText.ts";

interface Row {
	readonly text: string;
	readonly left?: number;
	readonly right?: number;
	readonly top: number;
	readonly size?: number;
}

type Block = ReadonlyArray<Row>;

const rowOf = ({ text, left = 60, right = 540, top, size = 10 }: Row) => {
	const words = text.split(" ");
	const width = (right - left) / words.length;

	const spans = words.map((word, index) => {
		const start = left + index * width;

		return `<word xMin="${start}" yMin="${top}" xMax="${start + width - 2}" yMax="${top + size}">${word}</word>`;
	});

	return `<line xMin="${left}" yMin="${top}" xMax="${right}" yMax="${top + size}">${spans.join("")}</line>`;
};

const layoutOf = (pages: ReadonlyArray<ReadonlyArray<Block>>) =>
	`<doc>${pages
		.map(
			(blocks) =>
				`<page width="600" height="800"><flow>${blocks
					.map((rows) => `<block>${rows.map(rowOf).join("")}</block>`)
					.join("")}</flow></page>`
		)
		.join("")}</doc>`;

const read = (pages: ReadonlyArray<ReadonlyArray<Block>>) =>
	pdfBlocksOf(pdfPagesOf(layoutOf(pages))).map(({ kind, runs }) => ({
		kind,
		text: runs.map(({ text }) => text).join(""),
		pages: runs.map(({ page }) => page),
	}));

const prose = (
	name: string,
	top: number,
	count: number,
	side: Partial<Row> = {}
): Block =>
	Array.from({ length: count }, (_, index) => ({
		...side,
		top: top + index * 12,
		text: `${name} words continue along the ${index === count - 1 ? "end." : "row"}`,
	}));

const numbered = (index: number, rows: Block) => [
	[{ text: "Report 100-1", top: 30, right: 140 }],
	rows,
	[{ text: `Page ${index}`, top: 770, left: 280, right: 320 }],
];

const LEFT = { left: 50, right: 290 };

const RIGHT = { left: 310, right: 550 };

describe("the text of a PDF", () => {
	it("reads the left column before the right whatever order they are stored in", () => {
		const texts = read([
			[
				prose("Third", 300, 6, RIGHT),
				prose("First", 200, 6, LEFT),
				prose("Second", 400, 6, LEFT),
			],
		]).map(({ text }) => text.split(" ")[0]);

		assert.deepStrictEqual(texts, ["First", "Second", "Third"]);
	});

	it("carries a sentence across a page and leaves out running heads and page numbers", () => {
		const blocks = read([
			numbered(1, [{ text: "This sentence begins here and", top: 700 }]),
			numbered(2, [{ text: "ends on the following page.", top: 100 }]),
			numbered(3, prose("Later", 100, 5)),
		]);

		assert.strictEqual(
			blocks[0]?.text,
			"This sentence begins here and ends on the following page."
		);
		assert.deepStrictEqual(blocks[0]?.pages, [1, 2]);
		assert.isFalse(blocks.some(({ text }) => /Report|Page/u.test(text)));
	});

	it("joins words split at a line end and keeps hyphens that belong", () => {
		const [first] = read([
			[
				[
					{ text: "The long-term plan is well under-", top: 100 },
					{ text: "stood by everyone in the long-", top: 112 },
					{ text: "term group, and it is under review.", top: 124 },
				],
			],
		]);

		assert.strictEqual(
			first?.text,
			"The long-term plan is well understood by everyone in the long-term group, and it is under review."
		);

		const [counted] = read([
			[
				[
					{ text: "Water moved through all of the 34-", top: 100 },
					{ text: "metre channel in under a minute.", top: 112 },
				],
			],
		]);

		assert.strictEqual(
			counted?.text,
			"Water moved through all of the 34-metre channel in under a minute."
		);
	});

	it("sets headings, captions and footnotes apart from the paragraph they interrupt", () => {
		const blocks = read([
			[
				[{ text: "A Study of Rivers", top: 90, right: 300, size: 18 }],
				[{ text: "1 Introduction", top: 130, right: 160 }],
				[{ text: "Rivers shape the land that they cross and", top: 160 }],
				[{ text: "Figure 1. A river seen from above.", top: 400, size: 8 }],
				[{ text: "1 Measured in the spring of that year.", top: 700, size: 7 }],
			],
			[
				[{ text: "they carry soil toward the sea.", top: 100 }],
				prose("More", 200, 6),
			],
		]);

		assert.deepStrictEqual(
			blocks.slice(0, 5).map(({ kind, text }) => [kind, text]),
			[
				["heading", "A Study of Rivers"],
				["heading", "1 Introduction"],
				[
					"paragraph",
					"Rivers shape the land that they cross and they carry soil toward the sea.",
				],
				["aside", "Figure 1. A river seen from above."],
				["aside", "1 Measured in the spring of that year."],
			]
		);
	});

	it("leaves out chart labels, loose numbers and sideways print", () => {
		const texts = read([
			[
				prose("Real", 100, 6),
				[{ text: "20 10 5", top: 300, left: 100, right: 140 }],
				[{ text: "x1 y2", top: 320, left: 100, right: 130 }],
				[{ text: "34-layer", top: 340, left: 100, right: 160, size: 14 }],
				[{ text: "method", top: 360, left: 100, right: 160 }],
				[{ text: "Stamp", top: 200, left: 10, right: 20, size: 300 }],
			],
		]);

		assert.lengthOf(texts, 1);
	});

	it("marks every paragraph with its page and starts a section at each heading", () => {
		const document = fromPdf(
			layoutOf([
				[
					[{ text: "Rivers & Land", top: 90, right: 300, size: 18 }],
					prose("Opening", 130, 6),
				],
				[
					[{ text: "2 Methods", top: 90, right: 160 }],
					prose("Closing", 130, 6),
				],
			])
		);

		const marked = markDocument(document);

		assert.strictEqual(document.title, "Rivers & Land");
		assert.deepStrictEqual(
			marked.sections.map(({ title }) => title),
			["Rivers & Land", "2 Methods"]
		);
		assert.include(
			marked.markups.get("section-2.xhtml") ?? "",
			'<p data-original-page="2">'
		);
	});

	it("has no sections when there is no text", () => {
		assert.lengthOf(fromPdf(layoutOf([[]])).sections, 0);
	});
});
