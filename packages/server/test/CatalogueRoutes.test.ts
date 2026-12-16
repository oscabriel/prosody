import { assert, layer } from "@effect/vitest";
import type { CatalogueSearchResult } from "@prosody/domain/Library/Catalogue";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Effect, Layer } from "effect";
import {
	HttpClientRequest,
	HttpServerRequest,
	HttpServerResponse,
} from "effect/http";

import type { Authenticated } from "../src/AuthStore.ts";
import { AuthStoreError } from "../src/AuthStore.ts";
import { Catalogue, CatalogueFailed } from "../src/Catalogue.ts";
import { CatalogueRoutes } from "../src/CatalogueRoutes.ts";
import { Sessions } from "../src/Session.ts";

const HOST = "prosody.example.com";

const BUSY = "busy";

const signedInAs = (role: "admin" | "reader"): Authenticated => ({
	user: {
		id: ReaderId.make("u-000000000001"),
		username: role,
		displayName: role,
		role,
		createdAt: 0,
	},
	session: {
		id: "s-1",
		userId: ReaderId.make("u-000000000001"),
		device: "A browser",
		createdAt: 0,
		lastSeenAt: 0,
		expiresAt: 1,
	},
});

const FakeSessions = Layer.succeed(
	Sessions,
	Sessions.of({
		authenticate: ({ authorization }) => {
			if (authorization === "Bearer broken") {
				return Effect.fail(new AuthStoreError({ reason: "no database" }));
			}

			if (authorization === undefined) {
				return Effect.succeedNone;
			}

			return Effect.succeedSome(
				signedInAs(authorization === "Bearer admin" ? "admin" : "reader")
			);
		},
	})
);

const resultOf = (query: string): CatalogueSearchResult => ({
	query,
	source: "audible",
	books: [],
	authors: [],
});

const FakeCatalogue = Layer.succeed(
	Catalogue,
	Catalogue.of({
		search: (query) =>
			query === BUSY
				? Effect.fail(
						new CatalogueFailed({
							reason: "External catalogues did not answer",
						})
					)
				: Effect.succeed(resultOf(query)),
	})
);

const call = (
	path: string,
	options: {
		readonly token?: string;
		readonly method?: "GET" | "HEAD" | "POST";
	} = {}
) =>
	Effect.gen(function* () {
		const routes = yield* CatalogueRoutes;

		const base = HttpClientRequest.make(options.method ?? "GET")(
			`http://${HOST}${path}`
		).pipe(HttpClientRequest.setHeader("host", HOST));

		const response = HttpServerResponse.toWeb(
			yield* routes.fetch.pipe(
				Effect.provideService(
					HttpServerRequest.HttpServerRequest,
					HttpServerRequest.fromClientRequest(
						options.token === undefined
							? base
							: HttpClientRequest.bearerToken(base, options.token)
					)
				)
			)
		);

		assert.strictEqual(response.headers.get("cache-control"), "no-store");

		return {
			status: response.status,
			text: yield* Effect.promise(async () => await response.text()),
		};
	});

layer(
	CatalogueRoutes.layer.pipe(
		Layer.provide(Layer.mergeAll(FakeSessions, FakeCatalogue))
	)
)("searching the external catalogues over HTTP", (test) => {
	test.effect("answers an admin with what was found", () =>
		Effect.gen(function* () {
			const answer = yield* call("/catalogue/search?q=%20hail+mary%20", {
				token: "admin",
			});

			assert.strictEqual(answer.status, 200);
			assert.strictEqual(
				answer.text,
				'{"query":"hail mary","source":"audible","books":[],"authors":[]}'
			);
		})
	);

	test.effect.each([
		["nothing", "/catalogue/search"],
		["a blank", "/catalogue/search?q=%20%20"],
		["more than 200 letters", `/catalogue/search?q=${"a".repeat(201)}`],
	] as const)("refuses %s as a query", ([, path]) =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* call(path, { token: "admin" }), {
				status: 400,
				text: '{"error":"Enter a search query"}',
			});
		})
	);

	test.effect("is for signed-in admins", () =>
		Effect.gen(function* () {
			assert.deepStrictEqual(yield* call("/catalogue/search?q=emma"), {
				status: 401,
				text: '{"error":"Signed out"}',
			});
			assert.deepStrictEqual(
				yield* call("/catalogue/search?q=emma", { token: "reader" }),
				{ status: 403, text: '{"error":"The desk is for admins"}' }
			);
		})
	);

	test.effect("only reads", () =>
		Effect.gen(function* () {
			const posted = yield* call("/catalogue/search?q=emma", {
				token: "admin",
				method: "POST",
			});

			const headed = yield* call("/catalogue/search?q=emma", {
				token: "admin",
				method: "HEAD",
			});

			assert.strictEqual(posted.status, 405);
			assert.strictEqual(posted.text, '{"error":"Method not allowed"}');
			assert.strictEqual(headed.status, 405);
		})
	);

	test.effect("says so when it cannot tell who asks, or nothing answers", () =>
		Effect.gen(function* () {
			const unknown = yield* call("/catalogue/search?q=emma", {
				token: "broken",
			});

			const silent = yield* call(`/catalogue/search?q=${BUSY}`, {
				token: "admin",
			});

			assert.strictEqual(unknown.status, 503);
			assert.deepStrictEqual(silent, {
				status: 502,
				text: '{"error":"External catalogues did not answer"}',
			});
		})
	);

	test.effect("knows no other address", () =>
		Effect.gen(function* () {
			const answer = yield* call("/catalogue/elsewhere", { token: "admin" });

			assert.strictEqual(answer.status, 404);
		})
	);
});
