import { AuthorId } from "@prosody/domain/Library/Author.id";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { Catalogue } from "./Catalogue.ts";
import { noStore, Sessions, storeUnavailable } from "./Session.ts";

const MOST_LETTERS = 200;

const MOST_NAME_LETTERS = 160;

const AUTHORS = "/catalogue/authors/";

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

		const resolve = Effect.fnUntraced(function* (asked: string) {
			const name = asked.trim();

			if (name === "" || name.length > MOST_NAME_LETTERS) {
				return refused(400, "Enter an author's name");
			}

			return respond(200, yield* catalogue.resolveAuthor(name));
		});

		const author = Effect.fnUntraced(function* (asked: string) {
			const id = Schema.decodeOption(AuthorId)(asked);

			return Option.isNone(id)
				? refused(400, "That is not an author's id")
				: respond(200, yield* catalogue.author(id.value));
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

			if (url.pathname === "/catalogue/search") {
				return yield* search(url.searchParams.get("q") ?? "");
			}

			if (url.pathname === `${AUTHORS}resolve`) {
				return yield* resolve(url.searchParams.get("name") ?? "");
			}

			return url.pathname.startsWith(AUTHORS)
				? yield* author(url.pathname.slice(AUTHORS.length))
				: refused(404, "Not found");
		}).pipe(
			Effect.catchTags({
				AuthorNotFound: () => Effect.succeed(refused(404, "Author not found")),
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
