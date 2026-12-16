import { CatalogueSearchResult } from "@prosody/domain/Library/Catalogue";
import { Duration, Effect, Schema } from "effect";
import { Command, Component, Query } from "effect/ui";

import { CatalogueApi, catalogueReasonOf } from "./CatalogueApi.ts";

export class CatalogueSearchQuery extends Query.Service<CatalogueSearchQuery>()(
	"catalogue/Search",
	{
		args: { q: Schema.String },
		success: CatalogueSearchResult,
		error: Schema.String,
		staleTime: Duration.minutes(5),
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* CatalogueApi;

			return ({ q }) => api.search(q).pipe(Effect.mapError(catalogueReasonOf));
		})
	);
}

export const SearchCatalogueAgain = Command.make(
	"SearchCatalogueAgain",
	{ args: { q: Schema.String } },
	({ q }) =>
		CatalogueSearchQuery.invalidate({ q }).pipe(Effect.as(Component.noop))
);
