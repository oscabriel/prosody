import { Route } from "@effect/ui";
import { Schema } from "effect";

import { FIRST } from "./Content.ts";
import type { Content, Page } from "./Content.ts";

export const AppRoute = Route.union({
	Home: Route.make("/"),
	Docs: Route.make("/docs"),
	Doc: Route.make("/docs/:slug", { params: { slug: Schema.String } }),
	Blog: Route.make("/blog"),
	Post: Route.make("/blog/:slug", { params: { slug: Schema.String } }),
	NotFound: Route.make("/*"),
});

export type AppRoute = typeof AppRoute.Type;

export const homeHref: string = AppRoute.Home.href();

export const docsHref: string = AppRoute.Docs.href();

export const blogHref: string = AppRoute.Blog.href();

export const notFoundHref: string = AppRoute.NotFound.href({
	params: { "*": "404" },
});

export const docHref = (page: Page): string =>
	page.slug === FIRST
		? docsHref
		: AppRoute.Doc.href({ params: { slug: page.slug } });

export const postHref = (page: Page): string =>
	AppRoute.Post.href({ params: { slug: page.slug } });

const isMissing = (content: Content, route: AppRoute): boolean =>
	(AppRoute.guards.Doc(route) &&
		(route.params.slug === FIRST ||
			content.docOf(route.params.slug) === undefined)) ||
	(AppRoute.guards.Post(route) &&
		content.postOf(route.params.slug) === undefined);

export const routeOf = (content: Content, route: AppRoute): AppRoute =>
	isMissing(content, route)
		? AppRoute.NotFound({
				params: { "*": AppRoute.printPath(route).slice(1) },
			})
		: route;

export const statusOf = (content: Content, route: AppRoute): number =>
	AppRoute.guards.NotFound(routeOf(content, route)) ? 404 : 200;
