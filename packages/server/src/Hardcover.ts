import type {
	CatalogueAuthorHit,
	CatalogueBook,
	SeriesPosition,
} from "@prosody/domain/Library/Catalogue";
import { Config, Effect, Redacted, Schema } from "effect";
import { HttpClientRequest, HttpClientResponse } from "effect/http";

import { authorIdOf, coverOf } from "./AudibleCatalogue.ts";
import { catalogueClient, HARDCOVER_TIME } from "./CatalogueHttp.ts";

export const HARDCOVER = "https://api.hardcover.app/v1/graphql";

const BOOKS = 12;

const AUTHORS = 5;

const SEARCH =
	"query Search($query: String!, $type: String!, $count: Int!) { search(query: $query, query_type: $type, per_page: $count, page: 1) { results } }";

export const HardcoverSettings = Config.all({
	key: Config.Redacted("HARDCOVER_API_KEY").pipe(
		Config.withDefault(Redacted.make(""))
	),
});

export class HardcoverFailed extends Schema.TaggedError<HardcoverFailed>()(
	"HardcoverFailed",
	{ reason: Schema.String }
) {}

const failed = (reason: string) => new HardcoverFailed({ reason });

export const hardcoverTokenOf = (key: Redacted.Redacted): string =>
	Redacted.value(key)
		.trim()
		.replace(/^Bearer(?:\s+|$)/iu, "");

const Image = Schema.optionalKey(
	Schema.NullOr(
		Schema.Struct({ url: Schema.optionalKey(Schema.NullOr(Schema.String)) })
	)
);

const Id = Schema.Union([Schema.String, Schema.Int]);

const Contribution = Schema.Struct({
	author: Schema.optionalKey(
		Schema.NullOr(Schema.Struct({ id: Id, name: Schema.String }))
	),
	contribution: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const Book = Schema.Struct({
	id: Id,
	title: Schema.String,
	author_names: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
	contributions: Schema.optionalKey(Schema.NullOr(Schema.Array(Contribution))),
	release_year: Schema.optionalKey(Schema.NullOr(Schema.Int)),
	image: Image,
	featured_series: Schema.optionalKey(
		Schema.NullOr(
			Schema.Struct({
				position: Schema.optionalKey(
					Schema.NullOr(Schema.Union([Schema.Finite, Schema.String]))
				),
				series: Schema.optionalKey(
					Schema.NullOr(Schema.Struct({ name: Schema.String }))
				),
			})
		)
	),
});

type Book = typeof Book.Type;

const Author = Schema.Struct({
	id: Id,
	name: Schema.String,
	books_count: Schema.optionalKey(Schema.NullOr(Schema.Int)),
	books: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
	image: Image,
});

const answerOf = <S extends Schema.Constraint>(document: S) =>
	Schema.Struct({
		data: Schema.Struct({
			search: Schema.Struct({
				results: Schema.Struct({
					hits: Schema.Array(Schema.Struct({ document })),
				}),
			}),
		}),
	});

const BookAnswer = answerOf(Book);

const AuthorAnswer = answerOf(Author);

const NOT_WRITING =
	/translat|illustrat|narrat|edit|foreword|introduc|afterword|cover/iu;

const writerOf = (
	book: Book
): { readonly id: string | number | null; readonly name: string } => {
	const writer = (book.contributions ?? []).find(
		({ author, contribution }) =>
			author !== undefined &&
			author !== null &&
			!NOT_WRITING.test(contribution ?? "")
	)?.author;

	return writer ?? { id: null, name: book.author_names?.[0] ?? "" };
};

const seriesOf = ({ featured_series: featured }: Book): SeriesPosition | null =>
	featured?.series === undefined || featured.series === null
		? null
		: {
				name: featured.series.name,
				position:
					featured.position === undefined || featured.position === null
						? null
						: String(featured.position),
			};

const bookOf = (book: Book): ReadonlyArray<CatalogueBook> => {
	const writer = writerOf(book);
	const title = book.title.trim();
	const author = writer.name.trim();

	return title === "" || author === ""
		? []
		: [
				{
					key: `hc-${book.id}`,
					title,
					author,
					authorId: writer.id === null ? null : authorIdOf("hc", writer.id),
					year: book.release_year ?? null,
					cover: coverOf(book.image?.url),
					series: seriesOf(book),
					asin: null,
					openLibrary: null,
					source: "hardcover",
				},
			];
};

const authorOf = (
	author: typeof Author.Type
): ReadonlyArray<CatalogueAuthorHit> => {
	const id = authorIdOf("hc", author.id);
	const name = author.name.trim();

	return id === null || name === ""
		? []
		: [
				{
					id,
					name,
					cover: coverOf(author.image?.url),
					bookCount: author.books_count ?? null,
					topWork: author.books?.[0] ?? null,
					source: "hardcover",
				},
			];
};

const ask = Effect.fnUntraced(function* (
	token: string,
	variables: {
		readonly query: string;
		readonly type: "Book" | "Author";
		readonly count: number;
	}
) {
	const client = yield* catalogueClient;

	return yield* HttpClientRequest.post(HARDCOVER).pipe(
		HttpClientRequest.bearerToken(token),
		HttpClientRequest.bodyJson({ query: SEARCH, variables }),
		Effect.flatMap(client.execute)
	);
});

export const searchHardcover = Effect.fn("Hardcover.search")(
	function* (key: Redacted.Redacted, query: string) {
		const token = hardcoverTokenOf(key);

		const [books, authors] = yield* Effect.all(
			[
				ask(token, { query, type: "Book", count: BOOKS }).pipe(
					Effect.flatMap(HttpClientResponse.schemaBodyJson(BookAnswer))
				),
				ask(token, { query, type: "Author", count: AUTHORS }).pipe(
					Effect.flatMap(HttpClientResponse.schemaBodyJson(AuthorAnswer)),
					Effect.map((answer) =>
						answer.data.search.results.hits.flatMap(({ document }) =>
							authorOf(document)
						)
					),
					Effect.tapError((cause) =>
						Effect.logWarning("Hardcover author search did not answer", {
							cause,
						})
					),
					Effect.orElseSucceed((): ReadonlyArray<CatalogueAuthorHit> => [])
				),
			],
			{ concurrency: 2 }
		);

		return {
			books: books.data.search.results.hits.flatMap(({ document }) =>
				bookOf(document)
			),
			authors,
		};
	},
	Effect.timeout(HARDCOVER_TIME),
	Effect.catchTags({
		TimeoutError: () => Effect.fail(failed("Hardcover took too long")),
		SchemaError: () =>
			Effect.fail(failed("Hardcover's answer could not be read")),
		HttpBodyError: () => Effect.fail(failed("Hardcover could not be asked")),
		HttpClientError: ({ response }) =>
			Effect.fail(
				failed(
					response === undefined
						? "Hardcover did not answer"
						: `Hardcover answered ${response.status}`
				)
			),
	})
);
