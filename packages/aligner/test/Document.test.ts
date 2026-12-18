import { assert, describe, it } from "@effect/vitest";
import { isTag } from "domhandler";
import type { AnyNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";

import { fromMarkdown } from "../src/Markdown.ts";
import { markDocument } from "../src/MarkedSections.ts";
import { fromPlainText } from "../src/PlainText.ts";
import { mark } from "../src/Sentences.ts";

const elementsOf = (nodes: ReadonlyArray<AnyNode>): Array<Element> =>
	nodes.flatMap((node) =>
		isTag(node) ? [node, ...elementsOf(node.children)] : []
	);

const parseStrictXml = (markup: string): Array<Element> => {
	const parsed = parseDocument(markup, {
		xmlMode: true,
		recognizeSelfClosing: true,
	});

	return elementsOf(parsed.children);
};

const ORDINAL = /(?<ordinal>\d+)$/u;

const COPY_DROPPED = new Set(["script", "style", "link", "meta", "title"]);

const FORBIDDEN_ELEMENTS = new Set([
	"script",
	"style",
	"iframe",
	"form",
	"svg",
]);

const verifyReadingRoomContract = (
	path: string,
	markup: string,
	expectedSentences: number
) => {
	const elements = parseStrictXml(markup);
	const html = elements.find((el) => el.name === "html");
	const body = elements.find((el) => el.name === "body");

	assert.isDefined(html);
	assert.isDefined(body);

	const bodyElements = body === undefined ? [] : elementsOf(body.children);

	for (const element of bodyElements) {
		const name = element.name.toLowerCase();

		assert.isFalse(COPY_DROPPED.has(name));
		assert.isFalse(FORBIDDEN_ELEMENTS.has(name));

		for (const [attr, value] of Object.entries(element.attribs)) {
			const lowerAttr = attr.toLowerCase();

			assert.isFalse(lowerAttr.startsWith("on"));

			if (
				name !== "a" &&
				(lowerAttr === "src" ||
					lowerAttr === "href" ||
					lowerAttr.endsWith(":href"))
			) {
				const base = `https://example.com/copies/w-0123456789ab/text/${path}`;
				const resolved = new URL(value, base);

				assert.strictEqual(resolved.origin, "https://example.com");
				assert.isTrue(
					resolved.pathname.startsWith("/copies/w-0123456789ab/text/")
				);
			}
		}
	}

	const spanIds = bodyElements.flatMap((el) => {
		const { id } = el.attribs;

		return el.name === "span" && id !== undefined && id.startsWith("ps-")
			? [id]
			: [];
	});

	assert.strictEqual(spanIds.length, expectedSentences);

	for (const [index, id] of spanIds.entries()) {
		const ordinal = Number(ORDINAL.exec(id)?.groups?.ordinal ?? Number.NaN);

		assert.strictEqual(ordinal, index + 1);
	}
};

describe("plain text adapter", () => {
	it("normalizes line endings, splits paragraphs on blank lines, preserves line breaks, and escapes XML", () => {
		const input =
			'\uFEFFFirst line.\r\nSecond line with <tags> & "quotes".\r\n  \t \r\nThird & final line.\rFourth line.';

		const doc = fromPlainText(input, {
			byline: "  Ada  ",
			language: "en",
			source: "https://example.com/note",
		});

		assert.strictEqual(doc.title, "First line.");
		assert.strictEqual(doc.byline, "Ada");
		assert.strictEqual(doc.language, "en");
		assert.strictEqual(doc.source, "https://example.com/note");
		assert.isFalse(doc.skipUnread);

		const marked = markDocument(doc);
		const markup = marked.markups.get("section-1.xhtml") ?? "";

		assert.isTrue(markup.includes('xml:lang="en" lang="en"'));
		assert.isTrue(markup.includes("<br/>"));
		assert.isTrue(markup.includes("&lt;tags&gt; &amp;"));
		assert.deepStrictEqual(marked.sections, [
			{ path: "section-1.xhtml", title: "First line.", sentences: 4 },
		]);
		assert.deepStrictEqual(marked.sentences, [
			{ key: "section-1.xhtml#ps-1", text: "First line." },
			{
				key: "section-1.xhtml#ps-2",
				text: 'Second line with <tags> & "quotes".',
			},
			{ key: "section-1.xhtml#ps-3", text: "Third & final line." },
			{ key: "section-1.xhtml#ps-4", text: "Fourth line." },
		]);

		verifyReadingRoomContract("section-1.xhtml", markup, 4);
	});

	it("uses explicit title over inferred title and strips invalid XML control characters", () => {
		const input = `Hello${String.fromCodePoint(0, 7, 11)} world.\n\nSecond paragraph.`;

		const doc = fromPlainText(input, {
			path: "notes/entry.xhtml",
			title: "Custom Title",
		});

		assert.strictEqual(doc.title, "Custom Title");

		const marked = markDocument(doc);
		const markup = marked.markups.get("notes/entry.xhtml") ?? "";

		assert.isFalse(markup.includes(String.fromCodePoint(0)));
		assert.isFalse(markup.includes(String.fromCodePoint(7)));
		assert.deepStrictEqual(marked.sections, [
			{ path: "notes/entry.xhtml", title: "Custom Title", sentences: 2 },
		]);

		verifyReadingRoomContract("notes/entry.xhtml", markup, 2);
	});

	it("truncates long inferred titles cleanly", () => {
		const longLine =
			"This is a very long opening line without an explicit title that runs well past eighty characters in total length.";

		const doc = fromPlainText(longLine);

		assert.isDefined(doc.title);
		assert.isAtMost((doc.title ?? "").length, 80);
		assert.isTrue(doc.title?.startsWith("This is a very long"));
	});

	it("handles empty and whitespace-only plain text cleanly", () => {
		for (const empty of ["", "   \n\t\r\n   "]) {
			const doc = fromPlainText(empty);
			const marked = markDocument(doc);

			assert.isUndefined(doc.title);
			assert.deepStrictEqual(marked.sentences, []);
			assert.deepStrictEqual(marked.sections, []);
			assert.deepStrictEqual(marked.assets, []);

			const markup = marked.markups.get("section-1.xhtml") ?? "";

			verifyReadingRoomContract("section-1.xhtml", markup, 0);
		}
	});
});

describe("Markdown adapter", () => {
	it("converts headings, paragraphs, code blocks, lists, task lists, blockquotes, tables, and inline formatting", () => {
		const md = [
			"# Essay on *Rivers*",
			"",
			"First sentence with **strong**, *emphasis*, ~~old~~, `inlineCode`, and a [link](https://example.com/ref).",
			"Hard break here\\  ",
			"Continues cleanly.",
			"",
			"## Lists",
			"",
			"- Unordered one.",
			"- Unordered two.",
			"",
			"3. Ordered start.",
			"4. Ordered next.",
			"",
			"- [x] Done task.",
			"- [ ] Open task.",
			"",
			"> Outer quote.",
			">",
			"> > Nested quote.",
			"",
			"---",
			"",
			"| Column A | Column B | Column C |",
			"| :--- | :---: | ---: |",
			"| Left cell | Center cell | Right cell |",
			"",
			"```ts",
			"const check = a < b && c > d;",
			"```",
		].join("\n");

		const doc = fromMarkdown(md, {
			byline: "Grace",
			language: "en-US",
			source: "https://example.com/rivers",
		});

		assert.strictEqual(doc.title, "Essay on Rivers");
		assert.strictEqual(doc.byline, "Grace");
		assert.strictEqual(doc.language, "en-US");
		assert.strictEqual(doc.source, "https://example.com/rivers");
		assert.isFalse(doc.skipUnread);

		const marked = markDocument(doc);
		const markup = marked.markups.get("section-1.xhtml") ?? "";
		const elements = parseStrictXml(markup);
		const names = new Set(elements.map((el) => el.name));

		for (const tag of [
			"h1",
			"h2",
			"p",
			"strong",
			"em",
			"del",
			"code",
			"a",
			"ul",
			"ol",
			"li",
			"input",
			"blockquote",
			"hr",
			"table",
			"thead",
			"tbody",
			"tr",
			"th",
			"td",
			"pre",
		]) {
			assert.isTrue(names.has(tag));
		}

		assert.isTrue(markup.includes('<ol start="3">'));
		assert.isTrue(markup.includes('class="language-ts"'));
		assert.isTrue(
			markup.includes("const check = a &lt; b &amp;&amp; c &gt; d;")
		);
		assert.isTrue(markup.includes('style="text-align:left"'));
		assert.isTrue(markup.includes('style="text-align:center"'));
		assert.isTrue(markup.includes('style="text-align:right"'));

		const checkboxes = elements.filter((el) => el.name === "input");

		assert.strictEqual(checkboxes.length, 2);
		assert.strictEqual(checkboxes[0]?.attribs.checked, "checked");
		assert.strictEqual(checkboxes[0]?.attribs.disabled, "disabled");
		assert.isUndefined(checkboxes[1]?.attribs.checked);
		assert.strictEqual(checkboxes[1]?.attribs.disabled, "disabled");

		assert.deepStrictEqual(marked.sections, [
			{
				path: "section-1.xhtml",
				title: "Essay on Rivers",
				sentences: marked.sentences.length,
			},
		]);
		assert.isTrue(marked.sentences.some((s) => s.text === "Done task."));
		assert.isTrue(marked.sentences.some((s) => s.text === "Open task."));
		assert.isTrue(marked.sentences.some((s) => s.text === "Nested quote."));

		verifyReadingRoomContract(
			"section-1.xhtml",
			markup,
			marked.sentences.length
		);
	});

	it("only emits img src for declared local assets and never leaks remote URLs", () => {
		const files = new Map<string, Uint8Array>([
			["images/local.png", new Uint8Array([1, 2, 3])],
		]);

		const md = [
			"# Pictures",
			"",
			"Local: ![Local diagram](./images/local.png?v=1)",
			"",
			"Remote: ![Remote photo](https://example.com/secret.jpg)",
			"",
			"Protocol relative: ![Proto](//example.com/proto.jpg)",
			"",
			"Data URI: ![Inline](data:image/png;base64,AAAA)",
			"",
			"Missing local: ![Missing](images/missing.png)",
			"",
			"Malformed path: ![Broken](%ZZ.png)",
		].join("\n");

		const doc = fromMarkdown(md, { files });
		const marked = markDocument(doc);
		const markup = marked.markups.get("section-1.xhtml") ?? "";
		const images = parseStrictXml(markup).filter((el) => el.name === "img");

		assert.strictEqual(images.length, 1);
		assert.strictEqual(images[0]?.attribs.src, "images/local.png");
		assert.strictEqual(images[0]?.attribs.alt, "Local diagram");
		assert.deepStrictEqual(marked.assets, ["images/local.png"]);

		assert.isFalse(markup.includes("https://example.com/secret.jpg"));
		assert.isFalse(markup.includes("//example.com/proto.jpg"));
		assert.isFalse(markup.includes('src="data:'));
		assert.isFalse(markup.includes("images/missing.png"));
		assert.isTrue(markup.includes("Remote photo"));
		assert.isTrue(markup.includes("Missing local:"));
		assert.isTrue(markup.includes("Missing"));
		assert.isTrue(markup.includes("Broken"));

		verifyReadingRoomContract(
			"section-1.xhtml",
			markup,
			marked.sentences.length
		);
	});

	it("escapes raw HTML injection attempts and disables interactive directives", () => {
		const md = [
			"# Safe Reading",
			"",
			"<script>alert(1)</script>",
			"",
			"<style>body { display: none; }</style>",
			"",
			'<iframe src="https://example.com/frame"></iframe>',
			"",
			'<form action="/steal"><input name="x"/></form>',
			"",
			'<img src="x" onerror="alert(1)"/>',
			"",
			'<svg onload="alert(1)"><script>bad()</script></svg>',
			"",
			"[Bad link](javascript:alert(1))",
			"",
			'::Counter{start="1"}',
			"",
			":::Callout",
			"Inside directive text.",
			":::",
		].join("\n");

		const doc = fromMarkdown(md);
		const marked = markDocument(doc);
		const markup = marked.markups.get("section-1.xhtml") ?? "";
		const elements = parseStrictXml(markup);

		for (const el of elements) {
			assert.isFalse(FORBIDDEN_ELEMENTS.has(el.name.toLowerCase()));
			assert.notStrictEqual(el.name.toLowerCase(), "img");
			assert.notStrictEqual(el.name.toLowerCase(), "input");

			for (const attr of Object.keys(el.attribs)) {
				assert.isFalse(attr.toLowerCase().startsWith("on"));
			}
		}

		assert.isTrue(markup.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.isTrue(markup.includes('::Counter{start="1"}'));
		assert.isTrue(
			marked.sentences.some((s) => s.text === "Inside directive text.")
		);

		verifyReadingRoomContract(
			"section-1.xhtml",
			markup,
			marked.sentences.length
		);
	});

	it("handles empty and whitespace-only Markdown cleanly", () => {
		for (const empty of ["", "   \n\n\t  "]) {
			const doc = fromMarkdown(empty);
			const marked = markDocument(doc);

			assert.isUndefined(doc.title);
			assert.deepStrictEqual(marked.sentences, []);
			assert.deepStrictEqual(marked.sections, []);
			assert.deepStrictEqual(marked.assets, []);

			verifyReadingRoomContract(
				"section-1.xhtml",
				marked.markups.get("section-1.xhtml") ?? "",
				0
			);
		}
	});

	it("preserves an imported essay titled Notes and headings named References or Footnotes", () => {
		const md = [
			"# Notes",
			"",
			"First observation. Second observation.",
			"",
			"## References",
			"",
			"A book worth revisiting.",
			"",
			"## Footnotes",
			"",
			"One final remark.",
		].join("\n");

		const doc = fromMarkdown(md);
		const marked = markDocument(doc);

		assert.strictEqual(doc.title, "Notes");
		assert.deepStrictEqual(marked.sections, [
			{ path: "section-1.xhtml", title: "Notes", sentences: 7 },
		]);
		assert.deepStrictEqual(
			marked.sentences.map((s) => s.text),
			[
				"Notes",
				"First observation.",
				"Second observation.",
				"References",
				"A book worth revisiting.",
				"Footnotes",
				"One final remark.",
			]
		);

		const sectionMarkup = doc.sections[0]?.markup ?? "";
		const epubStyle = mark(sectionMarkup, "ps-");

		assert.deepStrictEqual(epubStyle.sentences, []);
	});

	it("respects explicit title over first heading", () => {
		const doc = fromMarkdown("# Heading One\n\nBody text.", {
			title: "Explicit Title",
		});

		const marked = markDocument(doc);

		assert.strictEqual(doc.title, "Explicit Title");
		assert.strictEqual(marked.sections[0]?.title, "Explicit Title");
	});
});
