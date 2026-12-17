import { assert, it } from "@effect/vitest";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type { AuthorBibliography } from "@prosody/domain/Library/Catalogue";
import { Effect, Option } from "effect";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";

import { CatalogueRefused } from "../src/CatalogueApi.ts";
import { App } from "../src/Main.ts";
import type { Me } from "../src/Model.ts";
import { AppRoute, authorLookupHref } from "../src/Route.ts";
import { appTestLayers, flagsAs } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const CLARKE = AuthorId.make("ol-OL1A");

const clarke: AuthorBibliography = {
	id: CLARKE,
	name: "Susanna Clarke",
	aliases: [],
	bio: null,
	image: null,
	source: "openLibrary",
	series: [],
	standalone: [
		{
			key: "ol-OL1W",
			title: "Piranesi",
			year: 2020,
			releaseDate: null,
			cover: null,
			series: null,
			kind: "book",
			asin: null,
			openLibrary: "OL1W",
		},
	],
	extras: [],
};

const me: Me = {
	user: Option.some(adminAda),
	session: Option.none(),
	setupRequired: false,
	localAuth: true,
	oidc: Option.none(),
};

const signedIn = Effect.map(Router.props(AppRoute), ({ route }) => ({
	route,
	flags: flagsAs(adminAda),
}));

const urlNow = Effect.map(Router.Router, (router) => router.location().url);

const asked: Array<string> = [];

it.layer(
	appTestLayers({
		url: "/desk/author?name=clarke",
		auth: { me: Effect.succeed(me) },
		catalogue: {
			author: (id) =>
				Effect.sync(() => {
					asked.push(id);

					return clarke;
				}),
			resolveAuthor: (name) =>
				Effect.suspend(() => {
					asked.push(name);

					return name === "clarke"
						? Effect.succeed(clarke)
						: Effect.fail(
								new CatalogueRefused({ status: 404, reason: "Not found" })
							);
				}),
		},
	}),
	{ buildPerTest: true }
)("looking an author up by name", (test) => {
	const name = HtmlLocator.role("heading", { name: "Susanna Clarke" });

	test.effect("ends at their own address, the second time too", () =>
		Effect.gen(function* () {
			asked.length = 0;

			const play = yield* HtmlPlay.make(App, signedIn);

			yield* TestHost.settle;

			assert.strictEqual(yield* urlNow, "/desk/author/ol-OL1A");

			yield* play.expect(name).toExist();

			const router = yield* Router.Router;

			yield* router.navigate(authorLookupHref("clarke"));
			yield* TestHost.settle;

			assert.strictEqual(yield* urlNow, "/desk/author/ol-OL1A");
			assert.deepStrictEqual(asked, ["clarke", CLARKE]);

			yield* play.expect(name).toExist();
		})
	);
});
