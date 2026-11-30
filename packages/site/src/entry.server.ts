import { layerHttp } from "@effect/ui/html/HtmlServerHttp";
import { document } from "virtual:@effect/ui/document";

import { Site } from "./Main.ts";
import {
	AppRoute,
	blogHref,
	docHref,
	homeHref,
	notFoundHref,
	postHref,
	statusOf,
} from "./Route.ts";
import { WRITTEN } from "./Written.ts";

export default layerHttp(Site, {
	routes: AppRoute,
	document,
	status: (route) => statusOf(WRITTEN, route),
});

export const prerender: ReadonlyArray<string> = [
	homeHref,
	...WRITTEN.docs.map(docHref),
	blogHref,
	...WRITTEN.posts.map(postHref),
	notFoundHref,
];
