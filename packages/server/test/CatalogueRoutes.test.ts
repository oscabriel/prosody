import { assert, layer } from "@effect/vitest";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	AuthorBibliography,
	CatalogueSearchResult,
} from "@prosody/domain/Library/Catalogue";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Effect, Layer } from "effect";
import {
	HttpClientRequest,
	HttpServerRequest,
	HttpServerResponse,
} from "effect/http";

import type { Authenticated } from "../src/AuthStore.ts";
import { AuthStoreError } from "../src/AuthStore.ts";
import {
	AuthorNotFound,
	Catalogue,
	CatalogueFailed,
} from "../src/Catalogue.ts";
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

const WEIR = AuthorId.make("ol-OL7234434A");

const bibliography: AuthorBibliography = {
	id: WEIR,
	name: "Andy Weir",
	aliases: [],
	bio: null,
	image: null,
	source: "openLibrary",
	series: [],
	standalone: [],
	extras: [],
};

const BIBLIOGRAPHY =
	'{"id":"ol-OL7234434A","name":"Andy Weir","aliases":[],"bio":null,"image":null,"source":"openLibrary","series":[],"standalone":[],"extras":[]}';

const unanswered = new CatalogueFailed({
	reason: "External catalogues did not answer",
});

const FakeCatalogue = Layer.succeed(
	Catalogue,
	Catalogue.of({
		search: (query) =>
			query === BUSY
				? Effect.fail(unanswered)
				: Effect.succeed(resultOf(query)),
		author: (id) =>
			id === WEIR
				? Effect.succeed(bibliography)
				: Effect.fail(new AuthorNotFound({ author: id })),
		resolveAuthor: (name) => {
			if (name === BUSY) {
				return Effect.fail(unanswered);
			}

			return name === "Andy Weir"
				? Effect.succeed(bibliography)
				: Effect.fail(new AuthorNotFound({ author: name }));
		},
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

	test.effect.each([
		["its id", "/catalogue/authors/ol-OL7234434A"],
		["a name", "/catalogue/authors/resolve?name=%20Andy+Weir%20"],
	] as const)("reads an author's page by %s", ([, path]) =>
		Effect.gen(function* () {
			const answer = yield* call(path, { token: "admin" });

			assert.strictEqual(answer.status, 200);
			assert.strictEqual(answer.text, BIBLIOGRAPHY);
		})
	);

	test.effect.each([
		["an id nobody has", "/catalogue/authors/hc-1", 404],
		["a name nobody has", "/catalogue/authors/resolve?name=nobody", 404],
		["something that is no id", "/catalogue/authors/andy-weir", 400],
		["an id with more after it", "/catalogue/authors/hc-1/books", 400],
		["no name", "/catalogue/authors/resolve?name=%20", 400],
		[
			"a name of more than 160 letters",
			`/catalogue/authors/resolve?name=${"a".repeat(161)}`,
			400,
		],
		[
			"a name while the catalogues are silent",
			`/catalogue/authors/resolve?name=${BUSY}`,
			502,
		],
	] as const)("has no page for %s", ([, path, status]) =>
		Effect.gen(function* () {
			const answer = yield* call(path, { token: "admin" });

			assert.strictEqual(answer.status, status);
		})
	);

	test.effect("keeps authors' pages for signed-in admins", () =>
		Effect.gen(function* () {
			const path = "/catalogue/authors/ol-OL7234434A";
			const unknown = yield* call(path);
			const reader = yield* call(path, { token: "reader" });

			assert.strictEqual(unknown.status, 401);
			assert.strictEqual(reader.status, 403);
		})
	);

	test.effect("knows no other address", () =>
		Effect.gen(function* () {
			const answer = yield* call("/catalogue/elsewhere", { token: "admin" });

			assert.strictEqual(answer.status, 404);
		})
	);
});
