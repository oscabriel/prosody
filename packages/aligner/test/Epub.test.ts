import { describe, expect, it } from "@effect/vitest";
import { strToU8, zipSync } from "fflate";

import { open } from "../src/Epub.ts";

const epub = (metadata: string, items: string) =>
	zipSync({
		"META-INF/container.xml": strToU8(
			'<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
		),
		"OEBPS/content.opf": strToU8(
			`<package><metadata>${metadata}</metadata><manifest><item id="p1" href="p1.xhtml" media-type="application/xhtml+xml"/>${items}</manifest><spine><itemref idref="p1"/></spine></package>`
		),
		"OEBPS/p1.xhtml": strToU8("<html><body><p>Hello.</p></body></html>"),
		"OEBPS/images/front.jpg": new Uint8Array([1, 2, 3]),
	});

describe("an EPUB's cover", () => {
	it("is the picture EPUB 3 marks as the cover", () => {
		const book = open(
			epub(
				"",
				'<item id="c" href="images/front.jpg" media-type="image/jpeg" properties="cover-image"/>'
			)
		);

		expect(book.cover).toBe("OEBPS/images/front.jpg");
	});

	it("is the picture an EPUB 2 meta names", () => {
		const book = open(
			epub(
				'<meta name="cover" content="c"/>',
				'<item id="c" href="images/front.jpg" media-type="image/jpeg"/>'
			)
		);

		expect(book.cover).toBe("OEBPS/images/front.jpg");
	});

	it("is none when the named item is a section, not a picture", () => {
		const book = open(epub('<meta name="cover" content="p1"/>', ""));

		expect(book.cover).toBeUndefined();
	});

	it("is none when the archive does not hold it", () => {
		const book = open(
			epub(
				"",
				'<item id="c" href="images/back.jpg" media-type="image/jpeg" properties="cover-image"/>'
			)
		);

		expect(book.cover).toBeUndefined();
	});
});

describe("an EPUB's table of contents", () => {
	it("names each section by its first entry in the NCX", () => {
		const book = open(
			zipSync({
				"META-INF/container.xml": strToU8(
					'<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
				),
				"OEBPS/content.opf": strToU8(
					'<package><manifest><item id="p1" href="Text/p1.xhtml" media-type="application/xhtml+xml"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine><itemref idref="p1"/></spine></package>'
				),
				"OEBPS/toc.ncx": strToU8(
					'<ncx><navMap><navPoint><navLabel><text>Book 1:\n The Boy</text></navLabel><content src="Text/p1.xhtml"/><navPoint><navLabel><text>A part of it</text></navLabel><content src="Text/p1.xhtml#s2"/></navPoint></navPoint></navMap></ncx>'
				),
				"OEBPS/Text/p1.xhtml": strToU8(
					"<html><body><p>Sing.</p></body></html>"
				),
			})
		);

		expect([...book.titles]).toStrictEqual([
			["OEBPS/Text/p1.xhtml", "Book 1: The Boy"],
		]);
	});
});

const navBook = (manifest: string, extra: Record<string, string>) =>
	open(
		zipSync({
			"META-INF/container.xml": strToU8(
				'<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
			),
			"OEBPS/content.opf": strToU8(
				`<package><manifest><item id="p1" href="Text/p1.xhtml" media-type="application/xhtml+xml"/><item id="p2" href="Text/p2.xhtml" media-type="application/xhtml+xml"/>${manifest}</manifest><spine><itemref idref="p1"/><itemref idref="p2"/></spine></package>`
			),
			"OEBPS/Text/p1.xhtml": strToU8("<html><body><p>Sing.</p></body></html>"),
			"OEBPS/Text/p2.xhtml": strToU8("<html><body><p>Muse.</p></body></html>"),
			...Object.fromEntries(
				Object.entries(extra).map(([name, text]) => [name, strToU8(text)])
			),
		})
	);

const NAV_ITEM =
	'<item id="nav" href="Nav/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>';

const NCX_ITEM =
	'<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>';

describe("an EPUB 3 navigation document", () => {
	it("names each section by its first link in the table of contents", () => {
		const book = navBook(NAV_ITEM, {
			"OEBPS/Nav/nav.xhtml":
				'<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="landmarks"><ol><li><a href="../Text/p2.xhtml">Start of content</a></li></ol></nav><nav epub:type="toc"><ol><li><a href="../Text/p1.xhtml"><span>Book 1:</span>\n The Boy</a><ol><li><a href="../Text/p1.xhtml#s2">A part of it</a></li></ol></li><li><a href="../Text/p2.xhtml#top">The Cave</a></li><li><a href="https://example.com/">Elsewhere</a></li></ol></nav></body></html>',
		});

		expect([...book.titles]).toStrictEqual([
			["OEBPS/Text/p1.xhtml", "Book 1: The Boy"],
			["OEBPS/Text/p2.xhtml", "The Cave"],
		]);
	});

	it("falls back to the first nav when none is marked as the table of contents", () => {
		const book = navBook(NAV_ITEM, {
			"OEBPS/Nav/nav.xhtml":
				'<html><body><nav><ol><li><a href="../Text/p2.xhtml">The Cave</a></li></ol></nav><nav><ol><li><a href="../Text/p1.xhtml">Landmark</a></li></ol></nav></body></html>',
		});

		expect([...book.titles]).toStrictEqual([
			["OEBPS/Text/p2.xhtml", "The Cave"],
		]);
	});

	it("wins over the NCX, which names the sections it leaves out", () => {
		const book = navBook(`${NAV_ITEM}${NCX_ITEM}`, {
			"OEBPS/Nav/nav.xhtml":
				'<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="../Text/p1.xhtml">From the nav</a></li><li><a href="../Text/p2.xhtml"> </a></li></ol></nav></body></html>',
			"OEBPS/toc.ncx":
				'<ncx><navMap><navPoint><navLabel><text>From the NCX</text></navLabel><content src="Text/p1.xhtml"/></navPoint><navPoint><navLabel><text>The Cave</text></navLabel><content src="Text/p2.xhtml"/></navPoint></navMap></ncx>',
		});

		expect([...book.titles]).toStrictEqual([
			["OEBPS/Text/p1.xhtml", "From the nav"],
			["OEBPS/Text/p2.xhtml", "The Cave"],
		]);
	});

	it("leaves the NCX's titles alone when the book has no navigation document", () => {
		const book = navBook(NCX_ITEM, {
			"OEBPS/toc.ncx":
				'<ncx><navMap><navPoint><navLabel><text>The Cave</text></navLabel><content src="Text/p2.xhtml"/></navPoint></navMap></ncx>',
		});

		expect([...book.titles]).toStrictEqual([
			["OEBPS/Text/p2.xhtml", "The Cave"],
		]);
	});

	it("names nothing when the navigation document is missing from the archive", () => {
		const book = navBook(NAV_ITEM, {});

		expect([...book.titles]).toStrictEqual([]);
	});

	it("decodes HTML entities in navigation labels without double-decoding", () => {
		const book = navBook(NAV_ITEM, {
			"OEBPS/Nav/nav.xhtml":
				'<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="../Text/p1.xhtml">Chapter&nbsp;1 &mdash; Arrival</a></li><li><a href="../Text/p2.xhtml">Literal &amp;mdash;</a></li></ol></nav></body></html>',
		});

		expect([...book.titles]).toStrictEqual([
			["OEBPS/Text/p1.xhtml", "Chapter 1 — Arrival"],
			["OEBPS/Text/p2.xhtml", "Literal &mdash;"],
		]);
	});
});
