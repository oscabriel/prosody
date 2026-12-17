import type { AuthorId } from "@prosody/domain/Library/Author.id";
import {
	AuthorBibliography,
	CatalogueSearchResult,
} from "@prosody/domain/Library/Catalogue";
import { Context, Duration, Effect, Layer, Predicate, Schema } from "effect";
import type { Cause } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { HttpClientError } from "effect/http";

export class CatalogueRefused extends Schema.TaggedError<CatalogueRefused>()(
	"CatalogueRefused",
	{ status: Schema.Int, reason: Schema.String }
) {}

export const CATALOGUE_WITHIN = Duration.seconds(12);

export const CATALOGUE_UNREACHABLE =
	"The catalogue did not answer. Check your connection and try again.";

const Refusal = Schema.Struct({ error: Schema.String });

export type CatalogueFailure =
	| CatalogueRefused
	| Cause.TimeoutError
	| HttpClientError.HttpClientError
	| Schema.SchemaError;

export const catalogueReasonOf = (error: CatalogueFailure): string =>
	Predicate.isTagged(error, "CatalogueRefused")
		? error.reason
		: CATALOGUE_UNREACHABLE;

export const isMissing = (error: CatalogueFailure): boolean =>
	Predicate.isTagged(error, "CatalogueRefused") &&
	(error.status === 404 || error.status === 400);

const refused = (response: HttpClientResponse.HttpClientResponse) =>
	HttpClientResponse.schemaBodyJson(Refusal)(response).pipe(
		Effect.map(({ error }) => error),
		Effect.orElseSucceed(() => CATALOGUE_UNREACHABLE),
		Effect.flatMap((reason) =>
			Effect.fail(new CatalogueRefused({ status: response.status, reason }))
		)
	);

const answerOf =
	<S extends Schema.Constraint>(schema: S) =>
	(response: HttpClientResponse.HttpClientResponse) =>
		Effect.gen(function* () {
			return response.status === 200
				? yield* HttpClientResponse.schemaBodyJson(schema)(response)
				: yield* refused(response);
		});

export class CatalogueApi extends Context.Service<
	CatalogueApi,
	{
		readonly search: (
			query: string
		) => Effect.Effect<CatalogueSearchResult, CatalogueFailure>;
		readonly author: (
			id: AuthorId
		) => Effect.Effect<AuthorBibliography, CatalogueFailure>;
		readonly resolveAuthor: (
			name: string
		) => Effect.Effect<AuthorBibliography, CatalogueFailure>;
	}
>()("@prosody/web/CatalogueApi", {
	make: Effect.gen(function* () {
		const http = yield* HttpClient.HttpClient;

		const search = Effect.fn("CatalogueApi.search")(function* (query: string) {
			return yield* http
				.get("/catalogue/search", { urlParams: { q: query } })
				.pipe(Effect.flatMap(answerOf(CatalogueSearchResult)));
		}, Effect.timeout(CATALOGUE_WITHIN));

		const author = Effect.fn("CatalogueApi.author")(function* (id: AuthorId) {
			return yield* http
				.get(`/catalogue/authors/${id}`)
				.pipe(Effect.flatMap(answerOf(AuthorBibliography)));
		}, Effect.timeout(CATALOGUE_WITHIN));

		const resolveAuthor = Effect.fn("CatalogueApi.resolveAuthor")(function* (
			name: string
		) {
			return yield* http
				.get("/catalogue/authors/resolve", { urlParams: { name } })
				.pipe(Effect.flatMap(answerOf(AuthorBibliography)));
		}, Effect.timeout(CATALOGUE_WITHIN));

		return { search, author, resolveAuthor };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
