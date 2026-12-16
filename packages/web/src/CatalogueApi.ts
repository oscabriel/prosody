import { CatalogueSearchResult } from "@prosody/domain/Library/Catalogue";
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

const refused = (response: HttpClientResponse.HttpClientResponse) =>
	HttpClientResponse.schemaBodyJson(Refusal)(response).pipe(
		Effect.map(({ error }) => error),
		Effect.orElseSucceed(() => CATALOGUE_UNREACHABLE),
		Effect.flatMap((reason) =>
			Effect.fail(new CatalogueRefused({ status: response.status, reason }))
		)
	);

export class CatalogueApi extends Context.Service<
	CatalogueApi,
	{
		readonly search: (
			query: string
		) => Effect.Effect<CatalogueSearchResult, CatalogueFailure>;
	}
>()("@prosody/web/CatalogueApi", {
	make: Effect.gen(function* () {
		const http = yield* HttpClient.HttpClient;

		const search = Effect.fn("CatalogueApi.search")(function* (query: string) {
			const response = yield* http.get("/catalogue/search", {
				urlParams: { q: query },
			});

			return response.status === 200
				? yield* HttpClientResponse.schemaBodyJson(CatalogueSearchResult)(
						response
					)
				: yield* refused(response);
		}, Effect.timeout(CATALOGUE_WITHIN));

		return { search };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
