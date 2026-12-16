import type {
	CatalogueBook,
	CatalogueSearchResult,
} from "@prosody/domain/Library/Catalogue";
import { comparableName } from "@prosody/domain/Library/Catalogue";
import {
	Cache,
	Context,
	Duration,
	Effect,
	Exit,
	Layer,
	Option,
	Redacted,
	Schema,
} from "effect";

import { searchAudible } from "./AudibleCatalogue.ts";
import {
	HardcoverSettings,
	hardcoverTokenOf,
	searchHardcover,
} from "./Hardcover.ts";
import {
	searchOpenLibrary,
	searchOpenLibraryAuthors,
} from "./OpenLibraryCatalogue.ts";

const MOST_BOOKS = 12;

const MOST_AUTHORS = 5;

const REMEMBERED = 256;

export const REMEMBERED_FOR = Duration.minutes(15);

export class CatalogueFailed extends Schema.TaggedError<CatalogueFailed>()(
	"CatalogueFailed",
	{ reason: Schema.String }
) {}

const sameBook = (book: CatalogueBook): string =>
	`${comparableName(book.title)}\n${comparableName(book.author)}`;

const enriched = (book: CatalogueBook, by: CatalogueBook): CatalogueBook => ({
	...book,
	year: book.year ?? by.year,
	cover: book.cover ?? by.cover,
	series: book.series ?? by.series,
	asin: book.asin ?? by.asin,
	openLibrary: book.openLibrary ?? by.openLibrary,
	authorId: book.authorId ?? by.authorId,
});

export const mergedBooks = (
	books: ReadonlyArray<CatalogueBook>
): ReadonlyArray<CatalogueBook> => {
	const merged = new Map<string, CatalogueBook>();

	for (const book of books) {
		const key = sameBook(book);
		const known = merged.get(key);

		merged.set(key, known === undefined ? book : enriched(known, book));
	}

	return [...merged.values()];
};

export const closestFirst = (
	books: ReadonlyArray<CatalogueBook>,
	query: string
): ReadonlyArray<CatalogueBook> => {
	const words = comparableName(query).split(" ");

	const missing = (book: CatalogueBook) => {
		const said = new Set(
			comparableName(
				`${book.title} ${book.author} ${book.series?.name ?? ""}`
			).split(" ")
		);

		return words.every((word) => said.has(word)) ? 0 : 1;
	};

	return books.toSorted((a, b) => missing(a) - missing(b));
};

const questionOf = (query: string): string =>
	query.trim().replaceAll(/\s+/gu, " ").toLowerCase();

const unlessSilent =
	(source: string) =>
	<A, E, R>(search: Effect.Effect<A, E, R>) =>
		search.pipe(
			Effect.tapError(() =>
				Effect.logWarning("an external catalogue did not answer", { source })
			),
			Effect.option
		);

const searchOpen = Effect.fn("Catalogue.searchOpen")(function* (query: string) {
	const [works, products, authors] = yield* Effect.all(
		[
			searchOpenLibrary(query).pipe(unlessSilent("Open Library")),
			searchAudible(query).pipe(unlessSilent("Audible")),
			searchOpenLibraryAuthors(query).pipe(
				unlessSilent("Open Library authors")
			),
		],
		{ concurrency: 3 }
	);

	if (Option.isNone(works) && Option.isNone(products)) {
		return yield* new CatalogueFailed({
			reason: "External catalogues did not answer",
		});
	}

	const books = mergedBooks([
		...Option.getOrElse(works, () => []),
		...Option.getOrElse(products, () => []),
	]);

	const result: CatalogueSearchResult = {
		query,
		source: Option.isSome(works) ? "openLibrary" : "audible",
		books: closestFirst(books, query).slice(0, MOST_BOOKS),
		authors: Option.getOrElse(authors, () => []).slice(0, MOST_AUTHORS),
	};

	return result;
});

const searchWithKey = Effect.fn("Catalogue.searchHardcover")(function* (
	key: Redacted.Redacted,
	query: string
) {
	const { books, authors } = yield* searchHardcover(key, query);

	const result: CatalogueSearchResult = {
		query,
		source: "hardcover",
		books: mergedBooks(books).slice(0, MOST_BOOKS),
		authors: authors.slice(0, MOST_AUTHORS),
	};

	return result;
});

export class Catalogue extends Context.Service<
	Catalogue,
	{
		readonly search: (
			query: string
		) => Effect.Effect<CatalogueSearchResult, CatalogueFailed>;
	}
>()("@prosody/server/Catalogue", {
	make: Effect.gen(function* () {
		const { key } = yield* HardcoverSettings.pipe(
			Effect.orElseSucceed(() => ({ key: Redacted.make("") }))
		);

		const hasKey = hardcoverTokenOf(key) !== "";

		const searches = yield* Cache.makeWith(
			(question: string) =>
				hasKey
					? searchWithKey(key, question).pipe(
							Effect.catchTag("HardcoverFailed", ({ reason }) =>
								Effect.logWarning(
									"searching the other catalogues instead of Hardcover",
									{ reason }
								).pipe(Effect.andThen(searchOpen(question)))
							)
						)
					: searchOpen(question),
			{
				capacity: REMEMBERED,
				timeToLive: (exit) =>
					Exit.isSuccess(exit) ? REMEMBERED_FOR : Duration.zero,
			}
		);

		const search = Effect.fn("Catalogue.search")(function* (query: string) {
			const result = yield* Cache.get(searches, questionOf(query));

			return { ...result, query: query.trim() };
		});

		return { search };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
