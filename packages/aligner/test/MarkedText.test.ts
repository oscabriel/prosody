import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";

import { fromMarkdown } from "../src/Markdown.ts";
import { markDocument } from "../src/MarkedSections.ts";
import { sentencesIn } from "../src/MarkedText.ts";
import { mark } from "../src/Sentences.ts";

const page = (body: string) =>
	`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>T</title></head><body>${body}</body></html>`;

describe("sentences read back from marked text", () => {
	it.each([
		["plain prose", "<p>One here. Two there.</p><p>Three.</p>"],
		[
			"inline markup across sentences",
			"<p><em>One here. Two</em> there &amp; then&#8217;s. Three<br/>lines.</p>",
		],
		[
			"note references",
			'<p>Cited<a epub:type="noteref" href="#n1">1</a> text. Next<sup><a href="#n2">2</a></sup> one.</p>',
		],
		[
			"existing spans and ids",
			'<p><span id="intro">Kept id.</span> <span class="x">Another one.</span></p>',
		],
		["skipped matter", "<h2>Notes</h2><p>Unread.</p><h2>On</h2><p>Read.</p>"],
	])("match the marker's own for %s", (_name, body) => {
		const marked = mark(page(body), "ps-");

		expect(marked.sentences.length).toBeGreaterThan(0);
		expect(sentencesIn(marked.markup, "ps-")).toStrictEqual(
			Option.some(marked.sentences)
		);
	});

	it.each([
		[
			"a nested span that takes the second sentence's place",
			'<p>One <span id="ps-2">stray</span> here. Two there.</p>',
		],
		[
			"a footnote that takes the first sentence's place",
			'<aside epub:type="footnote"><span id="ps-1">A note.</span></aside><p>One here. Two there.</p>',
		],
		[
			"a nested span numbered past the last sentence",
			'<p>One here. Two <span id="ps-3">there</span>.</p>',
		],
		[
			"a footnote with an encoded marker id",
			'<aside epub:type="footnote"><span id="ps-&#49;">Note.</span></aside><p>One here.</p>',
		],
		["a block with a marker's id", '<div id="ps-1"><p>One here.</p></div>'],
		[
			"a later element with a marker's id",
			'<p>One here.</p><aside epub:type="footnote"><em id="ps-1">Note.</em></aside>',
		],
	])("are refused for %s", (_name, body) => {
		const marked = mark(page(body), "ps-");

		expect(marked.sentences.length).toBeGreaterThan(0);
		expect(sentencesIn(marked.markup, "ps-")).toStrictEqual(Option.none());
	});

	it("keep ids that only resemble a marker's", () => {
		const marked = mark(
			page('<p><span id="ps-intro">One</span> here. Two there.</p>'),
			"ps-"
		);

		expect(sentencesIn(marked.markup, "ps-")).toStrictEqual(
			Option.some(marked.sentences)
		);
	});

	it("match an imported document's saved table", () => {
		const marked = markDocument(
			fromMarkdown("# Title\n\nFirst *one*. Second `two`.\n\n> A quote.", {})
		);

		const read = [...marked.markups].flatMap(([path, markup]) =>
			Option.getOrThrow(sentencesIn(markup, "ps-")).map(({ id, text }) => ({
				key: `${path}#${id}`,
				text,
			}))
		);

		expect(read).toStrictEqual(marked.sentences);
	});
});
