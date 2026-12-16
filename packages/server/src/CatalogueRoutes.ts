import { Context, Effect, Layer, Option } from "effect";
import type { Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { Catalogue } from "./Catalogue.ts";
import { noStore, Sessions, storeUnavailable } from "./Session.ts";

const MOST_LETTERS = 200;

const respond = (status: number, body: Schema.Json) =>
	HttpServerResponse.jsonUnsafe(body, { status, headers: noStore });

const refused = (status: number, error: string) => respond(status, { error });

const methodNotAllowed = HttpServerResponse.setHeader(
	refused(405, "Method not allowed"),
	"allow",
	"GET"
);

export class CatalogueRoutes extends Context.Service<
	CatalogueRoutes,
	{
		readonly fetch: Effect.Effect<
			HttpServerResponse.HttpServerResponse,
			never,
			HttpServerRequest.HttpServerRequest
		>;
	}
>()("@prosody/server/CatalogueRoutes", {
	make: Effect.gen(function* () {
		const sessions = yield* Sessions;
		const catalogue = yield* Catalogue;

		const search = Effect.fnUntraced(function* (asked: string) {
			const query = asked.trim();

			if (query === "" || query.length > MOST_LETTERS) {
				return refused(400, "Enter a search query");
			}

			return respond(200, yield* catalogue.search(query));
		});

		const fetch = Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest;

			if (request.method !== "GET") {
				return methodNotAllowed;
			}

			const current = yield* sessions.authenticate(request.headers);

			if (Option.isNone(current)) {
				return refused(401, "Signed out");
			}

			if (current.value.user.role !== "admin") {
				return refused(403, "The desk is for admins");
			}

			const url = new URL(request.url, "http://localhost");

			return url.pathname === "/catalogue/search"
				? yield* search(url.searchParams.get("q") ?? "")
				: refused(404, "Not found");
		}).pipe(
			Effect.catchTags({
				AuthStoreError: () => Effect.succeed(storeUnavailable),
				CatalogueFailed: ({ reason }) => Effect.succeed(refused(502, reason)),
			}),
			Effect.withSpan("CatalogueRoutes.fetch")
		);

		return { fetch };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
