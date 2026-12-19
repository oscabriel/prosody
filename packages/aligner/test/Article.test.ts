import { assert, describe, it } from "@effect/vitest";

import { fromArticle } from "../src/Article.ts";
import { markDocument } from "../src/MarkedSections.ts";

const bodyOf = (
	html: string,
	options?: Parameters<typeof fromArticle>[1]
): string => {
	const markup = fromArticle(html, options).sections[0]?.markup ?? "";

	return /<body>(?<body>.*)<\/body>/su.exec(markup)?.groups?.body ?? "";
};

const IMAGE = new Map([["images/1.png", new Uint8Array([1])]]);

describe("rebuilding a captured article", () => {
	it("keeps the formatting a reader needs", () => {
		const body = bodyOf(
			[
				"<h1>Inside</h1><p>One <em>two</em> <strong>three</strong>.</p>",
				'<ol start="3"><li>Third</li></ol><blockquote><p>Said.</p></blockquote>',
				"<pre><code>a &lt; b\n  c</code></pre><hr>",
				'<p><a href="https://example.com/x?a=1&amp;b=2">Source</a></p>',
				"<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td colspan='2'>2</td></tr></table>",
			].join("")
		);

		for (const kept of [
			"<h2>Inside</h2>",
			"<p>One <em>two</em> <strong>three</strong>.</p>",
			'<ol start="3"><li>Third</li></ol>',
			"<blockquote><p>Said.</p></blockquote>",
			"<pre><code>a &lt; b\n  c</code></pre><hr/>",
			'<a href="https://example.com/x?a=1&amp;b=2" rel="noopener noreferrer">Source</a>',
			'<tr><td>1</td><td colspan="2">2</td></tr>',
		]) {
			assert.include(body, kept);
		}
	});

	it("drops anything that runs, loads or submits", () => {
		const body = bodyOf(
			[
				"<p onclick='run()' style='background:url(https://t.example/a)' id='ps-1'>Safe words.</p>",
				"<script>run()</script><style>p{}</style><iframe src='https://t.example'></iframe>",
				"<svg onload='run()'><text>vector</text></svg><form><input value='x'><button>Go</button></form>",
				"<p><a href='javascript:run()'>Scripted</a> <a href='https://me:pw@example.com/'>Signed</a></p>",
				"<img src='https://t.example/pixel.gif' srcset='https://t.example/b 2x' alt='Remote'>",
				"<img src='images/../../meta.png' alt='Elsewhere'><video src='https://t.example/v'></video>",
				"<custom-box><p>Unwrapped.</p></custom-box>",
			].join("")
		);

		assert.strictEqual(
			body,
			"<p>Safe words.</p><p>Scripted Signed</p>RemoteElsewhere<p>Unwrapped.</p>"
		);
	});

	it("shows a saved image with its caption and falls back to words", () => {
		const html =
			'<figure><img src="images/1.png" alt="A &quot;mill&quot;"><figcaption>The wheel.</figcaption></figure>';

		assert.strictEqual(
			bodyOf(html, { files: IMAGE }),
			'<figure><img src="images/1.png" alt="A &quot;mill&quot;"/><figcaption>The wheel.</figcaption></figure>'
		);
		assert.strictEqual(
			bodyOf(html),
			'<figure>A "mill"<figcaption>The wheel.</figcaption></figure>'
		);
		assert.deepStrictEqual(
			markDocument(fromArticle(html, { files: IMAGE })).assets,
			["images/1.png"]
		);
	});

	it("unwraps tables used for layout", () => {
		assert.strictEqual(
			bodyOf(
				'<table role="presentation"><tr><td><p>One.</p></td></tr><tr><td><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table></td></tr></table>'
			),
			"<div><p>One.</p></div><div><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table></div>"
		);
	});

	it("opens with the title and credits the writer once", () => {
		const options = { title: "Slow & Steady", byline: "Clara Reed" };

		assert.strictEqual(
			bodyOf("<p>Words.</p>", options),
			"<h1>Slow &amp; Steady</h1><p>By Clara Reed</p><p>Words.</p>"
		);
		assert.strictEqual(
			bodyOf("<p>By Clara Reed</p><p>Words.</p>", options),
			"<h1>Slow &amp; Steady</h1><p>By Clara Reed</p><p>Words.</p>"
		);
		assert.strictEqual(
			markDocument(fromArticle("<div> </div>", options)).sentences.length,
			0
		);
	});
});
