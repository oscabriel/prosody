import { AuthorId } from "@prosody/domain/Library/Author.id";
import {
	AuthorBibliography,
	CatalogueSearchResult,
} from "@prosody/domain/Library/Catalogue";
import { Duration, Effect, Layer, Schema } from "effect";
import { Command, Component, Query, UiSchema } from "effect/ui";

import { CatalogueApi, catalogueReasonOf, isMissing } from "./CatalogueApi.ts";
import type { CatalogueFailure } from "./CatalogueApi.ts";
import { AuthorTarget } from "./HubContract.ts";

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

export const AuthorProblem = UiSchema.TaggedEnum({
	Missing: {},
	Failed: { reason: Schema.String },
});

export type AuthorProblem = typeof AuthorProblem.Type;

const problemOf = (error: CatalogueFailure): AuthorProblem =>
	isMissing(error)
		? AuthorProblem.Missing()
		: AuthorProblem.Failed({ reason: catalogueReasonOf(error) });

const AUTHOR_STAYS = Duration.minutes(15);

export class AuthorBibliographyQuery extends Query.Service<AuthorBibliographyQuery>()(
	"catalogue/Author",
	{
		args: { id: AuthorId },
		success: AuthorBibliography,
		error: AuthorProblem,
		staleTime: AUTHOR_STAYS,
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* CatalogueApi;

			return ({ id }) => api.author(id).pipe(Effect.mapError(problemOf));
		})
	);
}

export class ResolveAuthorQuery extends Query.Service<ResolveAuthorQuery>()(
	"catalogue/ResolveAuthor",
	{
		args: { name: Schema.String },
		success: AuthorBibliography,
		error: AuthorProblem,
		staleTime: AUTHOR_STAYS,
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* CatalogueApi;

			return ({ name }) =>
				api.resolveAuthor(name).pipe(Effect.mapError(problemOf));
		})
	);
}

export const ReadAuthorAgain = Command.make(
	"ReadAuthorAgain",
	{ args: { target: AuthorTarget } },
	({ target }) =>
		AuthorTarget.match(target, {
			ById: ({ id }) => AuthorBibliographyQuery.invalidate({ id }),
			ByName: ({ name }) => ResolveAuthorQuery.invalidate({ name }),
		}).pipe(Effect.as(Component.noop))
);

export const CatalogueQueries = Layer.mergeAll(
	CatalogueSearchQuery.layer,
	AuthorBibliographyQuery.layer,
	ResolveAuthorQuery.layer
);
