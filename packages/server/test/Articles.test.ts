import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Fiber, Layer, Option, Result } from "effect";
import { TestClock } from "effect/testing";

import { articlePageOf } from "../src/ArticlePage.ts";
import { Articles } from "../src/Articles.ts";
import { imageHeaderOf } from "../src/ImageHeader.ts";
import {
	LinkAnswered,
	LinkRefused,
	LinkTooLarge,
	LinkUnreachable,
	PublicWeb,
} from "../src/PublicWeb.ts";
import type { PublicAnswer, PublicWebError } from "../src/PublicWeb.ts";
import {
	bytesOf,
	DEEP,
	ESSAY,
	JPEG,
	NESTED,
	NEWSLETTER,
	pngOf,
	SCRIPT_ONLY,
	SIGN_IN,
	TEASER,
	WEBP,
} from "./ArticleFixtures.ts";

const LINK = "https://example.com/essays/walking?ref=letter";

const MILL = "https://example.com/img/mill-1400.webp";

const HERON = "https://cdn.example.net/heron.jpg";

type Answers = Readonly<
	Record<string, Effect.Effect<Omit<PublicAnswer, "url">, PublicWebError>>
>;

const page = (html: string, contentType = "text/html; charset=utf-8") =>
	Effect.succeed({ contentType, body: bytesOf(html) });

const image = (body: Uint8Array) =>
	Effect.succeed({ contentType: "application/octet-stream", body });

const capturing = (answers: Answers, link = LINK) => {
	const asked: Array<string> = [];

	const web = Layer.succeed(
		PublicWeb,
		PublicWeb.of({
			get: ({ url }) => {
				asked.push(url.href);

				return (
					answers[url.href] ??
					Effect.fail(new LinkUnreachable({ cause: "not in the fixture" }))
				).pipe(Effect.map((found) => ({ ...found, url })));
			},
		})
	);

	const captured = Layer.build(
		Articles.layerWithWeb.pipe(Layer.provide(web))
	).pipe(
		Effect.flatMap((services) => Context.get(services, Articles).capture(link))
	);

	return { asked, captured };
};

describe("capturing an article", () => {
	it.effect("keeps the body, its formatting, captions and local images", () =>
		Effect.gen(function* () {
			const { asked, captured } = capturing({
				[LINK]: page(ESSAY),
				[MILL]: image(WEBP),
				[HERON]: image(JPEG),
			});

			const article = yield* captured;

			assert.strictEqual(article.title, "On Walking Slowly");
			assert.strictEqual(article.byline, "Clara Reed");
			assert.strictEqual(article.language, "en-GB");
			assert.strictEqual(article.source, LINK);
			assert.strictEqual(article.missingImages, 0);
			assert.deepStrictEqual(asked, [LINK, MILL, HERON]);
			assert.deepStrictEqual(
				article.images.map(({ path }) => path),
				["images/1.webp", "images/2.jpg"]
			);

			for (const kept of [
				"<h2>The mill</h2>",
				"<li>A flask of tea for the bench</li>",
				"<blockquote>",
				'<img src="images/1.webp" alt="A mill wheel">',
				"<figcaption>The wheel at Barrow, still turning.</figcaption>",
				'<img src="images/2.jpg" alt="A heron on one leg">',
				'href="https://example.com/notes?page=2"',
			]) {
				assert.include(article.html, kept);
			}

			for (const dropped of [
				"<script",
				"onerror",
				"pixel.gif",
				"cdn.example.net",
				"#fn1",
				"Copyright",
				"stylesheet",
			]) {
				assert.notInclude(article.html, dropped);
			}
		})
	);

	it.effect("leaves the caption and alt text where an image fails", () =>
		Effect.gen(function* () {
			const { captured } = capturing({
				[LINK]: page(ESSAY),
				[MILL]: image(bytesOf("<svg onload='alert(1)'/>")),
				[HERON]: Effect.fail(new LinkTooLarge({ limit: 1 })),
			});

			const article = yield* captured;

			assert.strictEqual(article.missingImages, 2);
			assert.deepStrictEqual(article.images, []);
			assert.notInclude(article.html, "<img");
			assert.include(article.html, "A mill wheel");
			assert.include(article.html, "The wheel at Barrow, still turning.");
			assert.include(article.html, "A heron on one leg");
		})
	);

	it.effect("saves the text when images never answer", () =>
		Effect.gen(function* () {
			const { captured } = capturing({
				[LINK]: page(ESSAY),
				[MILL]: Effect.never,
				[HERON]: image(JPEG),
			});

			const running = yield* Effect.forkChild(captured);

			yield* TestClock.adjust("8 seconds");

			const article = yield* Fiber.join(running);

			assert.strictEqual(article.missingImages, 1);
			assert.deepStrictEqual(
				article.images.map(({ path }) => path),
				["images/2.jpg"]
			);
		})
	);

	it.effect("reads a newsletter laid out in tables", () =>
		Effect.gen(function* () {
			const { captured } = capturing({ [LINK]: page(NEWSLETTER) });
			const article = yield* captured;

			assert.strictEqual(article.title, "Letter 12: Bread");
			assert.include(article.html, "That was walk number 4.");
			assert.include(article.html, "350 g");
		})
	);

	it.effect("names the reason a page cannot be saved", () =>
		Effect.gen(function* () {
			const cases: ReadonlyArray<readonly [string, Answers[string]]> = [
				["locked", page(SIGN_IN)],
				["locked", page(TEASER)],
				["locked", Effect.fail(new LinkAnswered({ status: 401 }))],
				["too-little", page(SCRIPT_ONLY)],
				["too-large", page(DEEP)],
				["too-large", page(NESTED)],
				["too-large", Effect.fail(new LinkTooLarge({ limit: 1 }))],
				["not-a-page", page("%PDF-1.7", "application/pdf")],
				["not-a-page", page(ESSAY, "text/html; charset=nonsense")],
				["missing", Effect.fail(new LinkAnswered({ status: 404 }))],
				["refused", Effect.fail(new LinkAnswered({ status: 403 }))],
				["unreachable", Effect.fail(new LinkAnswered({ status: 500 }))],
				["private-link", Effect.fail(new LinkRefused({ reason: "private" }))],
			];

			for (const [problem, answered] of cases) {
				if (answered !== undefined) {
					const failed = yield* Effect.flip(
						capturing({ [LINK]: answered }).captured
					);

					assert.strictEqual(failed.problem, problem);
				}
			}

			const invalid = capturing({}, "not a link");

			assert.strictEqual(
				(yield* Effect.flip(invalid.captured)).problem,
				"invalid-link"
			);
			assert.deepStrictEqual(invalid.asked, []);
		})
	);

	it.effect("gives up on a page that never answers", () =>
		Effect.gen(function* () {
			const running = yield* Effect.forkChild(
				Effect.flip(capturing({ [LINK]: Effect.never }).captured)
			);

			yield* TestClock.adjust("15 seconds");

			assert.strictEqual((yield* Fiber.join(running)).problem, "slow");
		})
	);
});

const imagesFrom = (url: string) =>
	Result.map(
		articlePageOf({
			url: new URL(url),
			contentType: "text/html",
			body: bytesOf(
				ESSAY.replace(
					"<head>",
					'<head><base href="http://media.example.net/a/">'
				)
			),
		}),
		(found) => ({
			asked: found.images.map(({ href }) => href),
			missing: found.withImages(
				new Map(found.images.map(({ href }) => [href, "images/1.webp"]))
			).missing,
		})
	);

describe("reading the page", () => {
	it("reads a page that leaves out its optional tags", () => {
		const article = /<article>.*<\/article>/su.exec(ESSAY)?.[0] ?? "";

		const found = articlePageOf({
			url: new URL(LINK),
			contentType: "text/html",
			body: bytesOf(
				`<!doctype html><meta charset="utf-8"><title>A bare page</title>${article}`
			),
		});

		assert.isTrue(Result.isSuccess(found));

		if (Result.isSuccess(found)) {
			assert.strictEqual(found.success.title, "A bare page");
			assert.strictEqual(found.success.images.length, 2);
		}
	});

	it("keeps images on HTTPS whatever base the page supplies", () => {
		assert.deepStrictEqual(
			imagesFrom(LINK),
			Result.succeed({
				asked: ["https://media.example.net/img/mill-1400.webp", HERON],
				missing: 0,
			})
		);
		assert.deepStrictEqual(
			imagesFrom(LINK.replace("https:", "http:")),
			Result.succeed({
				asked: [
					"http://media.example.net/img/mill-1400.webp",
					HERON.replace("https:", "http:"),
				],
				missing: 0,
			})
		);
	});

	it("is not held up by enormous attributes", () => {
		const long = `${"a".repeat(1_000_000)} b`;

		const found = articlePageOf({
			url: new URL(LINK),
			contentType: "text/html",
			body: bytesOf(
				ESSAY.replace(
					"<article>",
					`<article><img alt="A long one" srcset="${long}"><figure class="lazy" data-src="${".jpg".repeat(200_000)} b c"></figure>`
				).replace("<head>", `<head><meta property="${" ".repeat(500_000)}">`)
			),
		});

		assert.isTrue(Result.isSuccess(found));

		if (Result.isSuccess(found)) {
			assert.strictEqual(found.success.images.length, 2);
		}
	});

	it("decodes the declared character set", () => {
		const latin = ESSAY.replace('charset="utf-8"', 'charset="iso-8859-1"');

		const found = articlePageOf({
			url: new URL(LINK),
			contentType: "text/html",
			body: new Uint8Array(
				Buffer.from(latin.replaceAll("herons", "h\u00E9rons"), "latin1")
			),
		});

		assert.isTrue(Result.isSuccess(found));

		if (Result.isSuccess(found)) {
			assert.include(found.success.withImages(new Map()).html, "h\u00E9rons");
		}
	});
});

describe("image headers", () => {
	it("names the type and size from the bytes alone", () => {
		assert.deepStrictEqual(
			imageHeaderOf(pngOf(640, 480)),
			Option.some({ extension: "png", width: 640, height: 480 })
		);
		assert.deepStrictEqual(
			imageHeaderOf(JPEG),
			Option.some({ extension: "jpg", width: 400, height: 300 })
		);
		assert.deepStrictEqual(
			imageHeaderOf(WEBP),
			Option.some({ extension: "webp", width: 1, height: 1 })
		);
	});

	it("refuses other files and images too large to decode safely", () => {
		for (const bytes of [
			new Uint8Array(),
			bytesOf("<svg xmlns='http://www.w3.org/2000/svg'/>"),
			JPEG.slice(0, 12),
			pngOf(0, 10),
			pngOf(20_000, 10),
			pngOf(10_000, 10_000),
		]) {
			assert.isTrue(Option.isNone(imageHeaderOf(bytes)));
		}
	});
});
