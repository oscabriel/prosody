import { describe, expect, it } from "@effect/vitest";
import { strToU8, zipSync } from "fflate";

import { open } from "../src/Epub.ts";
import { markSections } from "../src/MarkedSections.ts";

const page = (body: string) => strToU8(`<html><body>${body}</body></html>`);

const book = open(
	zipSync({
		"META-INF/container.xml": strToU8(
			'<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
		),
		"OEBPS/content.opf": strToU8(
			'<package><manifest><item id="p1" href="p1.xhtml" media-type="application/xhtml+xml"/><item id="p2" href="p2.xhtml" media-type="application/xhtml+xml"/><item id="p3" href="p3.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="p1"/><itemref idref="p2"/><itemref idref="p3"/></spine></package>'
		),
		"OEBPS/p1.xhtml": page(
			"<h1>One</h1><p>Call me Ishmael. Some years ago.</p>"
		),
		"OEBPS/p2.xhtml": page(""),
		"OEBPS/p3.xhtml": page("<h1>Two</h1><p>It was a damp November.</p>"),
	})
);

describe("the sections of a marked book", () => {
	const marked = markSections(book);

	it("say how many sentences each one holds", () => {
		const held = marked.sections.map(({ path, sentences }) => {
			const inSection = marked.sentences.filter(({ key }) =>
				key.startsWith(`${path}#`)
			);

			return [sentences, inSection.length];
		});

		expect(held.length).toBeGreaterThan(0);

		for (const [counted, found] of held) {
			expect(counted).toBe(found);
			expect(counted).toBeGreaterThan(0);
		}
	});

	it("leave out a section with nothing to read", () => {
		expect(marked.sections.map(({ path }) => path)).toStrictEqual([
			"OEBPS/p1.xhtml",
			"OEBPS/p3.xhtml",
		]);
	});

	it("number each section's sentences from one, so the last is its count", () => {
		for (const { path, sentences } of marked.sections) {
			const ids = marked.sentences
				.filter(({ key }) => key.startsWith(`${path}#`))
				.map(({ key }) => key.slice(path.length + 1));

			expect(ids).toStrictEqual(
				Array.from({ length: sentences }, (_, index) => `ps-${index + 1}`)
			);
		}
	});
});

const pictured = open(
	zipSync({
		"META-INF/container.xml": strToU8(
			'<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
		),
		"OEBPS/content.opf": strToU8(
			'<package><manifest><item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="text/c3.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>'
		),
		"OEBPS/text/c1.xhtml": strToU8(
			[
				'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">',
				'<head><link rel="stylesheet" href="../styles/book.css"/><title>One</title></head>',
				"<body>",
				'<p>Call me Ishmael. <img src="../images/whale.jpg?v=2"/></p>',
				'<p>Some years ago. <a href="../images/linked.jpg">A link.</a></p>',
				'<svg><image xlink:href="../images/map.png"/></svg>',
				'<script src="../scripts/run.js"></script>',
				"<style>p { color: red; }</style>",
				'<img src="https://example.com/far.jpg"/>',
				'<img src="data:image/png;base64,AAAA"/>',
				'<img src="#here"/>',
				'<img src=""/>',
				'<img src="../images/missing.jpg"/>',
				'<img src="../images/"/>',
				"</body></html>",
			].join("")
		),
		"OEBPS/text/c2.xhtml": strToU8(
			'<html><body><img src="../images/empty.jpg"/></body></html>'
		),
		"OEBPS/text/c3.xhtml": strToU8(
			'<html><body><h1>Two</h1><p>It was a damp November. <img src="../images/whale.jpg"/><img src="../images/ahab.jpg"/></p></body></html>'
		),
		"OEBPS/styles/book.css": strToU8("p {}"),
		"OEBPS/scripts/run.js": strToU8(""),
		"OEBPS/images/whale.jpg": strToU8("whale"),
		"OEBPS/images/ahab.jpg": strToU8("ahab"),
		"OEBPS/images/map.png": strToU8("map"),
		"OEBPS/images/linked.jpg": strToU8("linked"),
		"OEBPS/images/empty.jpg": strToU8("empty"),
		"OEBPS/images/": new Uint8Array(),
	})
);

describe("the assets of a marked book", () => {
	const { assets } = markSections(pictured);

	it("list each picture a kept section shows, once and in order", () => {
		expect(assets).toStrictEqual([
			"OEBPS/images/ahab.jpg",
			"OEBPS/images/map.png",
			"OEBPS/images/whale.jpg",
		]);
	});

	it("leave out links, scripts, styles, far files and missing files", () => {
		for (const left of [
			"OEBPS/images/linked.jpg",
			"OEBPS/scripts/run.js",
			"OEBPS/styles/book.css",
			"OEBPS/images/missing.jpg",
			"OEBPS/images/",
		]) {
			expect(assets).not.toContain(left);
		}
	});

	it("leave out what only a section with nothing to read shows", () => {
		expect(assets).not.toContain("OEBPS/images/empty.jpg");
	});

	it("list nothing for a book without pictures", () => {
		expect(markSections(book).assets).toStrictEqual([]);
	});
});
