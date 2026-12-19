import { Result } from "effect";
import { Base64 } from "effect/encoding";

const SENTENCES = [
	"Every morning I walk the river path before the town wakes up.",
	"The herons, patient as clerks, hold their places in the shallows.",
	"I used to bring headphones, and then one day I forgot them.",
	"What I heard instead was the mill race, the rooks and my own feet.",
];

const paragraph = (index: number): string =>
	`<p>${SENTENCES.join(" ")} That was walk number ${index}.</p>`;

const paragraphs = (count: number): string =>
	Array.from({ length: count }, (_, index) => paragraph(index + 1)).join("");

export const ESSAY = `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<title>On Walking Slowly | The River Review</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"On Walking Slowly","author":{"@type":"Person","name":"Clara Reed"}}</script>
<script src="/track.js"></script><style>body{color:red}</style>
<link rel="stylesheet" href="/site.css">
</head><body>
<nav><a href="/">Home</a><a href="/about">About</a></nav>
<article><h1>On Walking Slowly</h1><p class="byline">By Clara Reed</p>
${paragraphs(3)}
<h2>The mill</h2>
${paragraph(4)}
<ul><li>A flask of tea for the bench</li><li>A <a href="/notes?page=2#top">small notebook</a> for the herons</li></ul>
<blockquote><p>Slow is a speed too, said the miller, and went back to his wheel.</p></blockquote>
<figure><picture>
<source type="image/avif" srcset="/img/mill.avif 1600w">
<source type="image/webp" srcset="/img/mill-600.webp 600w,/img/mill-1400.webp 1400w, /img/w_2800,c_fit/mill.webp 2800w">
<img src="data:image/gif;base64,R0lGOD" alt="A mill wheel" onerror="alert(1)"></picture>
<figcaption>The wheel at Barrow, still turning.</figcaption></figure>
<p>${SENTENCES.join(" ")}<img src="https://stats.example.net/pixel.gif" width="1" height="1"></p>
<figure><img src="http://cdn.example.net/heron.jpg" alt="A heron on one leg"><figcaption>The first clerk.</figcaption></figure>
<p>Footnotes wait at the end.<sup><a href="#fn1">1</a></sup> ${SENTENCES.join(" ")}</p>
<script>document.body.innerHTML = "gone"</script>
</article><footer>Copyright the review</footer></body></html>`;

export const NEWSLETTER = `<html><head><title>Letter 12: Bread</title></head><body>
<table role="presentation" width="100%"><tr><td align="center">
<table role="presentation" width="600"><tr><td><h1>Letter 12: Bread</h1></td></tr>
<tr><td>${paragraphs(4)}</td></tr>
<tr><td><table><tr><th>Flour</th><th>Water</th></tr><tr><td>500 g</td><td>350 g</td></tr></table></td></tr>
<tr><td>${paragraphs(3)}</td></tr>
</table></td></tr></table></body></html>`;

export const SCRIPT_ONLY = `<html><head><title>App</title></head><body><div id="root"></div>
<noscript>Please enable JavaScript to view this page.</noscript>
<script>window.__DATA__ = ${JSON.stringify(SENTENCES.join(" ").repeat(20))}</script></body></html>`;

export const SIGN_IN = `<html><head><title>Sign in</title></head><body><main><h1>Welcome back</h1>
<p>Use the account you made when you joined the review.</p>
<form action="/login"><input name="user"><input type="password" name="password"><button>Sign in</button></form>
</main></body></html>`;

export const TEASER = `<html><head><title>The Long Read</title>
<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script></head><body>
<article><h1>The Long Read</h1>${paragraphs(3)}<p>Subscribe to continue reading.</p></article></body></html>`;

export const DEEP = `<html><body>${"<div>".repeat(5000)}deep</body></html>`;

export const NESTED = `<html><body>${"<div>".repeat(120)}${`<p>${SENTENCES.join(" ")}</p>`.repeat(5000)}</body></html>`;

export const bytesOf = (text: string): Uint8Array =>
	new TextEncoder().encode(text);

const base64 = (text: string): Uint8Array => {
	const decoded = Base64.decode(text);

	if (Result.isFailure(decoded)) {
		throw new Error("damaged fixture");
	}

	return decoded.success;
};

export const pngOf = (width: number, height: number): Uint8Array => {
	const bytes = new Uint8Array(64);
	const view = new DataView(bytes.buffer);

	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	view.setUint32(8, 13);
	bytes.set(bytesOf("IHDR"), 12);
	view.setUint32(16, width);
	view.setUint32(20, height);

	return bytes;
};

export const JPEG = new Uint8Array([
	0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc2, 0x00, 0x0b, 0x08,
	0x01, 0x2c, 0x01, 0x90, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9,
]);

export const WEBP = base64(
	"UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA="
);
