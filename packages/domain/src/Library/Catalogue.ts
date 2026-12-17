import { Effect, Schema } from "effect";

import { AuthorId } from "./Author.id.ts";

export const CatalogueSource = Schema.Literals([
	"hardcover",
	"audible",
	"openLibrary",
]);

export type CatalogueSource = typeof CatalogueSource.Type;

export const SeriesPosition = Schema.Struct({
	name: Schema.String,
	position: Schema.NullOr(Schema.String),
});

export type SeriesPosition = typeof SeriesPosition.Type;

export const CatalogueBook = Schema.Struct({
	key: Schema.String,
	title: Schema.String,
	author: Schema.String,
	authorId: Schema.NullOr(AuthorId),
	year: Schema.NullOr(Schema.Int),
	cover: Schema.NullOr(Schema.String),
	series: Schema.NullOr(SeriesPosition),
	asin: Schema.NullOr(Schema.String),
	openLibrary: Schema.NullOr(Schema.String),
	source: CatalogueSource,
});

export type CatalogueBook = typeof CatalogueBook.Type;

export const CatalogueAuthorHit = Schema.Struct({
	id: AuthorId,
	name: Schema.String,
	cover: Schema.NullOr(Schema.String),
	bookCount: Schema.NullOr(Schema.Int),
	topWork: Schema.NullOr(Schema.String),
	source: CatalogueSource,
});

export type CatalogueAuthorHit = typeof CatalogueAuthorHit.Type;

export const CatalogueSearchResult = Schema.Struct({
	query: Schema.String,
	source: CatalogueSource,
	books: Schema.Array(CatalogueBook),
	authors: Schema.Array(CatalogueAuthorHit),
});

export type CatalogueSearchResult = typeof CatalogueSearchResult.Type;

export const AuthorWorkKind = Schema.Literals(["book", "compilation", "extra"]);

export type AuthorWorkKind = typeof AuthorWorkKind.Type;

export const AuthorWork = Schema.Struct({
	key: Schema.String,
	title: Schema.String,
	year: Schema.NullOr(Schema.Int),
	releaseDate: Schema.NullOr(Schema.String),
	cover: Schema.NullOr(Schema.String),
	series: Schema.NullOr(SeriesPosition),
	kind: AuthorWorkKind,
	asin: Schema.NullOr(Schema.String),
	openLibrary: Schema.NullOr(Schema.String),
});

export type AuthorWork = typeof AuthorWork.Type;

export const AuthorSeriesGroup = Schema.Struct({
	name: Schema.String,
	works: Schema.Array(AuthorWork),
});

export type AuthorSeriesGroup = typeof AuthorSeriesGroup.Type;

export const AuthorBibliography = Schema.Struct({
	id: AuthorId,
	name: Schema.String,
	aliases: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	bio: Schema.NullOr(Schema.String),
	image: Schema.NullOr(Schema.String),
	source: CatalogueSource,
	series: Schema.Array(AuthorSeriesGroup),
	standalone: Schema.Array(AuthorWork),
	extras: Schema.Array(AuthorWork),
});

export type AuthorBibliography = typeof AuthorBibliography.Type;

export const comparableName = (text: string): string =>
	text
		.normalize("NFKD")
		.replaceAll(/\p{M}+/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
