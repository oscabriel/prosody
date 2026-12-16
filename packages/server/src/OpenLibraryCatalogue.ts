import type {
	CatalogueAuthorHit,
	CatalogueBook,
} from "@prosody/domain/Library/Catalogue";
import { Effect, Schema } from "effect";

import { authorIdOf, coverOf } from "./AudibleCatalogue.ts";
import { CATALOGUE_TIME, catalogueJson } from "./CatalogueHttp.ts";

export const OPEN_LIBRARY = "https://openlibrary.org/search.json";

export const OPEN_LIBRARY_AUTHORS =
	"https://openlibrary.org/search/authors.json";

const COVERS = "https://covers.openlibrary.org/b/id";

const BOOKS = 12;

const AUTHORS = 5;

const Works = Schema.Struct({
	docs: Schema.Array(
		Schema.Struct({
			key: Schema.String,
			title: Schema.String,
			author_name: Schema.optionalKey(Schema.Array(Schema.String)),
			author_key: Schema.optionalKey(Schema.Array(Schema.String)),
			first_publish_year: Schema.optionalKey(Schema.Int),
			cover_i: Schema.optionalKey(Schema.Int),
		})
	),
});

const Authors = Schema.Struct({
	docs: Schema.Array(
		Schema.Struct({
			key: Schema.String,
			name: Schema.String,
			top_work: Schema.optionalKey(Schema.NullOr(Schema.String)),
			work_count: Schema.optionalKey(Schema.Int),
		})
	),
});

export const openLibraryIdOf = (key: string): string =>
	key.replace(/^\/(?:works|authors)\//u, "");

export const searchOpenLibrary = Effect.fn("OpenLibrary.search")(function* (
	query: string
) {
	const { docs } = yield* catalogueJson(Works, OPEN_LIBRARY, {
		q: query,
		limit: BOOKS,
		fields: "key,title,author_name,author_key,first_publish_year,cover_i",
	});

	return docs.flatMap((work): ReadonlyArray<CatalogueBook> => {
		const author = work.author_name?.[0]?.trim() ?? "";
		const title = work.title.trim();
		const authorKey = work.author_key?.[0];
		const cover = work.cover_i ?? 0;
		const id = openLibraryIdOf(work.key);

		return title === "" || author === ""
			? []
			: [
					{
						key: `ol-${id}`,
						title,
						author,
						authorId:
							authorKey === undefined
								? null
								: authorIdOf("ol", openLibraryIdOf(authorKey)),
						year: work.first_publish_year ?? null,
						cover:
							cover > 0
								? coverOf(`${COVERS}/${cover}-M.jpg?default=false`)
								: null,
						series: null,
						asin: null,
						openLibrary: id,
						source: "openLibrary",
					},
				];
	});
}, Effect.timeout(CATALOGUE_TIME));

export const searchOpenLibraryAuthors = Effect.fn("OpenLibrary.authors")(
	function* (query: string) {
		const { docs } = yield* catalogueJson(Authors, OPEN_LIBRARY_AUTHORS, {
			q: query,
			limit: AUTHORS,
		});

		return docs.flatMap((author): ReadonlyArray<CatalogueAuthorHit> => {
			const id = authorIdOf("ol", openLibraryIdOf(author.key));
			const name = author.name.trim();

			return id === null || name === "" || author.work_count === 0
				? []
				: [
						{
							id,
							name,
							cover: null,
							bookCount: author.work_count ?? null,
							topWork: author.top_work ?? null,
							source: "openLibrary",
						},
					];
		});
	},
	Effect.timeout(CATALOGUE_TIME)
);
