import { Router } from "@effect/ui";
import { HtmlServer } from "@effect/ui/html";
import { layerHttp } from "@effect/ui/html/HtmlServerHttp";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { AppRoute, docHref, statusOf } from "../src/Route.ts";
import { siteOf } from "../src/Site.ts";
import { ON_DISK } from "./OnDisk.ts";

const Site = siteOf(ON_DISK);

const [first] = ON_DISK.docs;

const statusAt = (route: AppRoute): number => statusOf(ON_DISK, route);

const ORIGIN = "https://prosody.example.com";

const routerAt = (path: string) =>
	Router.static({ routes: AppRoute, url: path });

const renderAt = (path: string) =>
	Effect.provide(HtmlServer.renderToHtml(Site, Router.props(AppRoute)), [
		routerAt(path),
	]);

const routeAt = (path: string): AppRoute =>
	Option.getOrElse(AppRoute.parse(path), () => AppRoute.Home());

const Pages = layerHttp(Site, {
	routes: AppRoute,
	document: (page) => `<title>${page.head}</title>${page.html}`,
	status: statusAt,
});

const answerAt = (path: string) =>
	Effect.acquireUseRelease(
		Effect.sync(() =>
			HttpRouter.toWebHandler(Layer.mergeAll(Pages), { disableLogger: true })
		),
		(web) =>
			Effect.promise(async () => {
				const response = await web.handler(new Request(`${ORIGIN}${path}`));

				return { status: response.status, text: await response.text() };
			}),
		(web) =>
			Effect.promise(async () => {
				await web.dispose();
			})
	);

describe("a prerendered page", () => {
	it.effect("of the front page holds the reading room", () =>
		Effect.gen(function* () {
			const page = yield* renderAt("/");

			assert.include(page.head, "Prosody: read and listen to the same book");
			assert.include(page.html, '<div class="site">');
			assert.include(page.html, '<p class="passage">');
			assert.include(page.html, 'data-state="quiet"');
			assert.include(page.html, 'style="--progress:0"');
			assert.include(page.html, '<audio id="passage-player"');
			assert.isEmpty(page.failures);
		})
	);

	it.effect("of the first doc is the docs' own address", () =>
		Effect.gen(function* () {
			assert.isDefined(first);
			assert.strictEqual(first === undefined ? "" : docHref(first), "/docs");

			const page = yield* renderAt("/docs");

			assert.include(page.head, `${first?.title ?? ""} · Prosody`);
			assert.include(page.html, '<a href="/docs" aria-current="page">');
		})
	);

	it.effect("of a doc anchors its headings and wraps its tables", () =>
		Effect.gen(function* () {
			const page = yield* renderAt("/docs/installing");

			assert.match(page.html, /<h2 id="[a-z0-9-]+">/u);
			assert.include(page.html, '<div class="table"><table>');
			assert.include(page.html, '<nav class="docs-here"');
		})
	);

	it.effect("of an address with no page says nothing is shelved there", () =>
		Effect.gen(function* () {
			const page = yield* renderAt("/docs/nowhere");

			assert.include(page.head, "Not found · Prosody");
			assert.include(page.html, "Nothing is shelved here");
			assert.notInclude(page.html, 'aria-current="page"');
		})
	);

	it.effect("of a post that does not exist marks no section as here", () =>
		Effect.gen(function* () {
			const page = yield* renderAt("/blog/nowhere");

			assert.include(page.html, "Nothing is shelved here");
			assert.notInclude(page.html, 'aria-current="page"');
		})
	);
});

describe("the status of a page", () => {
	it("is found for every written page and missing for any other", () => {
		assert.strictEqual(statusAt(routeAt("/")), 200);
		assert.strictEqual(statusAt(routeAt("/docs")), 200);
		assert.strictEqual(statusAt(routeAt("/docs/installing")), 200);
		assert.strictEqual(statusAt(routeAt("/blog")), 200);
		assert.strictEqual(statusAt(routeAt("/docs/nowhere")), 404);
		assert.strictEqual(statusAt(routeAt("/docs/index")), 404);
		assert.strictEqual(statusAt(routeAt("/blog/nowhere")), 404);
		assert.strictEqual(statusAt(routeAt("/404")), 404);
	});

	it.effect("is what the server answers with", () =>
		Effect.gen(function* () {
			const found = yield* answerAt("/docs/installing");
			const missing = yield* answerAt("/docs/nowhere");

			assert.strictEqual(found.status, 200);
			assert.strictEqual(missing.status, 404);
			assert.include(missing.text, "Nothing is shelved here");
		})
	);
});
