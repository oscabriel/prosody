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
