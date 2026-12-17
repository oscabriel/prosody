import type { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	AuthorBibliography,
	CatalogueAuthorHit,
	CatalogueBook,
	SeriesPosition,
} from "@prosody/domain/Library/Catalogue";
import { Config, Effect, Option, Redacted, Schema } from "effect";
import type { Cause } from "effect";
import { HttpClientRequest, HttpClientResponse } from "effect/http";
import type { HttpBody, HttpClientError } from "effect/http";

import { authorIdOf, coverOf, textOf } from "./AudibleCatalogue.ts";
import { classifyAuthorWorks, isNamed } from "./AuthorWorks.ts";
import type { FoundWork } from "./AuthorWorks.ts";
import { catalogueClient, HARDCOVER_TIME } from "./CatalogueHttp.ts";

export const HARDCOVER = "https://api.hardcover.app/v1/graphql";

const BOOKS = 12;

const AUTHORS = 5;

const SEARCH =
	"query Search($query: String!, $type: String!, $count: Int!) { search(query: $query, query_type: $type, per_page: $count, page: 1) { results } }";

const AUTHOR_BOOKS = 100;

const BIBLIOGRAPHY =
	"query Author($id: Int!, $count: Int!) { authors_by_pk(id: $id) { name bio image { url } } books(where: { contributions: { author_id: { _eq: $id } }, canonical_id: { _is_null: true }, book_status_id: { _in: [1, 2] } }, order_by: { users_count: desc }, limit: $count) { id title release_date release_year compilation image { url } contributions(where: { author_id: { _eq: $id } }) { contribution } book_series { position series { name } } } }";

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

const send = Effect.fnUntraced(function* (
	token: string,
	query: string,
	variables: Readonly<Record<string, string | number>>
) {
	const client = yield* catalogueClient;

	return yield* HttpClientRequest.post(HARDCOVER).pipe(
		HttpClientRequest.bearerToken(token),
		HttpClientRequest.bodyJson({ query, variables }),
		Effect.flatMap(client.execute)
	);
});

const ask = (
	token: string,
	variables: {
		readonly query: string;
		readonly type: "Book" | "Author";
		readonly count: number;
	}
) => send(token, SEARCH, variables);

const inTime = <A, R>(
	asked: Effect.Effect<
		A,
		| Cause.TimeoutError
		| HardcoverFailed
		| HttpBody.HttpBodyError
		| HttpClientError.HttpClientError
		| Schema.SchemaError,
		R
	>
) =>
	asked.pipe(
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

export const searchHardcover = Effect.fn("Hardcover.search")(function* (
	key: Redacted.Redacted,
	query: string
) {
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
}, inTime);

const BibliographyAnswer = Schema.Struct({
	errors: Schema.optionalKey(Schema.Array(Schema.Unknown)),
	data: Schema.Struct({
		authors_by_pk: Schema.NullOr(
			Schema.Struct({
				name: Schema.String,
				bio: Schema.optionalKey(Schema.NullOr(Schema.String)),
				image: Image,
			})
		),
		books: Schema.Array(
			Schema.Struct({
				id: Id,
				title: Schema.NullOr(Schema.String),
				release_date: Schema.optionalKey(Schema.NullOr(Schema.String)),
				release_year: Schema.optionalKey(Schema.NullOr(Schema.Int)),
				compilation: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
				image: Image,
				contributions: Schema.optionalKey(
					Schema.NullOr(
						Schema.Array(
							Schema.Struct({
								contribution: Schema.optionalKey(Schema.NullOr(Schema.String)),
							})
						)
					)
				),
				book_series: Schema.optionalKey(
					Schema.NullOr(
						Schema.Array(
							Schema.Struct({
								position: Schema.optionalKey(
									Schema.NullOr(Schema.Union([Schema.Finite, Schema.String]))
								),
								series: Schema.optionalKey(
									Schema.NullOr(Schema.Struct({ name: Schema.String }))
								),
							})
						)
					)
				),
			})
		),
	}),
});

type Written = (typeof BibliographyAnswer.Type)["data"]["books"][number];

const isWriterOf = ({ contributions }: Written): boolean =>
	(contributions ?? []).some(
		({ contribution }) => !NOT_WRITING.test(contribution ?? "")
	);

const workOf = (book: Written): ReadonlyArray<FoundWork> => {
	const title = textOf(book.title);

	return title === null || !isWriterOf(book)
		? []
		: [
				{
					key: `hc-${book.id}`,
					title,
					year: book.release_year ?? null,
					releaseDate: book.release_date ?? null,
					cover: coverOf(book.image?.url),
					series: (book.book_series ?? []).flatMap(({ position, series }) =>
						series === undefined || series === null
							? []
							: [
									{
										name: series.name,
										position:
											position === undefined || position === null
												? null
												: String(position),
									},
								]
					),
					isCompilation: book.compilation ?? false,
					asin: null,
					openLibrary: null,
				},
			];
};

const bibliographyBy = Effect.fnUntraced(function* (
	token: string,
	id: AuthorId
) {
	const number = /^hc-(?<number>\d{1,9})$/u.exec(id)?.groups?.number;

	if (number === undefined) {
		return Option.none<AuthorBibliography>();
	}

	const { data, errors } = yield* send(token, BIBLIOGRAPHY, {
		id: Number(number),
		count: AUTHOR_BOOKS,
	}).pipe(
		Effect.flatMap(HttpClientResponse.schemaBodyJson(BibliographyAnswer))
	);

	if ((errors?.length ?? 0) > 0) {
		return yield* failed("Hardcover returned an error");
	}

	const author = data.authors_by_pk;
	const name = textOf(author?.name);

	return author === null || name === null
		? Option.none<AuthorBibliography>()
		: Option.some<AuthorBibliography>({
				id,
				name,
				aliases: [],
				bio: textOf(author.bio),
				image: coverOf(author.image?.url),
				source: "hardcover",
				...classifyAuthorWorks(data.books.flatMap(workOf)),
			});
});

export const hardcoverAuthor = Effect.fn("Hardcover.author")(function* (
	key: Redacted.Redacted,
	id: AuthorId
) {
	return yield* bibliographyBy(hardcoverTokenOf(key), id);
}, inTime);

export const hardcoverAuthorNamed = Effect.fn("Hardcover.authorNamed")(
	function* (key: Redacted.Redacted, name: string) {
		const token = hardcoverTokenOf(key);

		const { data } = yield* ask(token, {
			query: name,
			type: "Author",
			count: AUTHORS,
		}).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(AuthorAnswer)));

		const [best] = data.search.results.hits
			.flatMap(({ document }) => authorOf(document))
			.filter((author) => isNamed(name, [author.name]))
			.toSorted((a, b) => (b.bookCount ?? 0) - (a.bookCount ?? 0));

		return best === undefined
			? Option.none<AuthorBibliography>()
			: yield* bibliographyBy(token, best.id);
	},
	inTime
);
