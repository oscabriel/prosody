import type { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	CatalogueAuthorHit,
	CatalogueBook,
} from "@prosody/domain/Library/Catalogue";
import { Effect, Option, Predicate, Schema } from "effect";

import { authorIdOf, coverOf, textOf } from "./AudibleCatalogue.ts";
import { isNamed } from "./AuthorWorks.ts";
import type { FoundWork } from "./AuthorWorks.ts";
import { CATALOGUE_TIME, catalogueJson } from "./CatalogueHttp.ts";

export const OPEN_LIBRARY = "https://openlibrary.org/search.json";

export const OPEN_LIBRARY_AUTHORS =
	"https://openlibrary.org/search/authors.json";

export const OPEN_LIBRARY_AUTHOR = "https://openlibrary.org/authors";

const COVERS = "https://covers.openlibrary.org/b/id";

const PHOTOS = "https://covers.openlibrary.org/a/id";

const BOOKS = 12;

const AUTHOR_BOOKS = 50;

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
			alternate_names: Schema.optionalKey(
				Schema.NullOr(Schema.Array(Schema.String))
			),
			top_work: Schema.optionalKey(Schema.NullOr(Schema.String)),
			work_count: Schema.optionalKey(Schema.Int),
		})
	),
});

export const openLibraryIdOf = (key: string): string =>
	key.replace(/^\/(?:works|authors)\//u, "");

const pictureOf = (
	place: string,
	id: number | null | undefined
): string | null =>
	(id ?? 0) > 0 ? coverOf(`${place}/${id}-M.jpg?default=false`) : null;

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
						cover: pictureOf(COVERS, work.cover_i),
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

const AuthorRecord = Schema.Struct({
	name: Schema.optionalKey(Schema.NullOr(Schema.String)),
	personal_name: Schema.optionalKey(Schema.NullOr(Schema.String)),
	alternate_names: Schema.optionalKey(
		Schema.NullOr(Schema.Array(Schema.String))
	),
	bio: Schema.optionalKey(
		Schema.NullOr(
			Schema.Union([Schema.String, Schema.Struct({ value: Schema.String })])
		)
	),
	photos: Schema.optionalKey(
		Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int)))
	),
	location: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

type AuthorRecord = typeof AuthorRecord.Type;

const AuthorWorks = Schema.Struct({
	docs: Schema.Array(
		Schema.Struct({
			key: Schema.String,
			title: Schema.optionalKey(Schema.NullOr(Schema.String)),
			first_publish_year: Schema.optionalKey(Schema.NullOr(Schema.Int)),
			cover_i: Schema.optionalKey(Schema.NullOr(Schema.Int)),
			language: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
		})
	),
});

export interface OpenLibraryAuthor {
	readonly id: AuthorId;
	readonly name: string;
	readonly names: ReadonlyArray<string>;
	readonly bio: string | null;
	readonly image: string | null;
}

export const openLibraryNamed = Effect.fn("OpenLibrary.named")(function* (
	name: string
) {
	const { docs } = yield* catalogueJson(Authors, OPEN_LIBRARY_AUTHORS, {
		q: name,
		limit: AUTHORS,
	});

	const [best] = docs
		.filter((author) => {
			const others = author.alternate_names ?? [];

			return author.work_count !== 0 && isNamed(name, [author.name, ...others]);
		})
		.toSorted((a, b) => (b.work_count ?? 0) - (a.work_count ?? 0));

	return Option.fromNullishOr(
		best === undefined ? null : authorIdOf("ol", openLibraryIdOf(best.key))
	);
});

const recordOf = Effect.fnUntraced(function* (id: AuthorId) {
	return yield* catalogueJson(
		AuthorRecord,
		`${OPEN_LIBRARY_AUTHOR}/${id.slice("ol-".length)}.json`,
		{}
	).pipe(
		Effect.asSome,
		Effect.catchTag("HttpClientError", (error) =>
			error.response?.status === 404 ? Effect.succeedNone : Effect.fail(error)
		)
	);
});

const bioOf = ({ bio }: AuthorRecord): string | null =>
	textOf(Predicate.isString(bio) ? bio : bio?.value);

const authorFrom = (
	id: AuthorId,
	record: AuthorRecord
): Option.Option<OpenLibraryAuthor> => {
	const name = textOf(record.name);
	const others = record.alternate_names ?? [];

	return name === null
		? Option.none()
		: Option.some({
				id,
				name,
				names: [name, record.personal_name ?? "", ...others],
				bio: bioOf(record),
				image: pictureOf(PHOTOS, record.photos?.[0]),
			});
};

export const openLibraryAuthor = Effect.fn("OpenLibrary.author")(function* (
	id: AuthorId
) {
	const record = yield* recordOf(id);

	const moved = Option.flatMapNullishOr(record, ({ location }) =>
		authorIdOf("ol", openLibraryIdOf(location ?? ""))
	);

	if (Option.isNone(moved)) {
		return Option.flatMap(record, (found) => authorFrom(id, found));
	}

	return Option.flatMap(yield* recordOf(moved.value), (found) =>
		authorFrom(moved.value, found)
	);
});

export const openLibraryWorks = Effect.fn("OpenLibrary.works")(function* (
	id: AuthorId
) {
	const { docs } = yield* catalogueJson(AuthorWorks, OPEN_LIBRARY, {
		author_key: id.slice("ol-".length),
		sort: "editions",
		limit: AUTHOR_BOOKS,
		fields:
			"key,title,author_name,first_publish_year,cover_i,edition_count,language",
	});

	const named = docs.filter((work) => textOf(work.title) !== null);

	const english = named.filter(
		({ language }) =>
			language === undefined ||
			language === null ||
			language.length === 0 ||
			language.includes("eng")
	);

	return (english.length > 0 ? english : named).map((work): FoundWork => {
		const key = openLibraryIdOf(work.key);

		return {
			key: `ol-${key}`,
			title: textOf(work.title) ?? "",
			year: work.first_publish_year ?? null,
			releaseDate: null,
			cover: pictureOf(COVERS, work.cover_i),
			series: [],
			isCompilation: false,
			asin: null,
			openLibrary: key,
		};
	});
});
