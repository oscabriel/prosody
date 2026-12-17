import type { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	AuthorBibliography,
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
	Fiber,
	Layer,
	Option,
	Redacted,
	Schema,
} from "effect";

import {
	audibleAuthor,
	audibleAuthorNamed,
	audibleProductsBy,
	audibleWorksOf,
	searchAudible,
} from "./AudibleCatalogue.ts";
import type { AudibleProduct } from "./AudibleCatalogue.ts";
import { classifyAuthorWorks, enrichedWorks } from "./AuthorWorks.ts";
import type { FoundWork } from "./AuthorWorks.ts";
import { CATALOGUE_TIME } from "./CatalogueHttp.ts";
import {
	hardcoverAuthor,
	hardcoverAuthorNamed,
	HardcoverSettings,
	hardcoverTokenOf,
	searchHardcover,
} from "./Hardcover.ts";
import {
	openLibraryAuthor,
	openLibraryNamed,
	openLibraryWorks,
	searchOpenLibrary,
	searchOpenLibraryAuthors,
} from "./OpenLibraryCatalogue.ts";
import type { OpenLibraryAuthor } from "./OpenLibraryCatalogue.ts";

const MOST_BOOKS = 12;

const MOST_AUTHORS = 5;

const REMEMBERED = 256;

const REMEMBERED_AUTHORS = 128;

export const REMEMBERED_FOR = Duration.minutes(15);

export const AUTHOR_REMEMBERED_FOR = Duration.hours(6);

export const SHORT_AUTHOR_REMEMBERED_FOR = Duration.minutes(5);

const ENRICHING_TIME = "1500 millis";

const SILENT = "External catalogues did not answer";

export class CatalogueFailed extends Schema.TaggedError<CatalogueFailed>()(
	"CatalogueFailed",
	{ reason: Schema.String }
) {}

export class AuthorNotFound extends Schema.TaggedError<AuthorNotFound>()(
	"AuthorNotFound",
	{ author: Schema.String }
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
		return yield* new CatalogueFailed({ reason: SILENT });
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

const productsBy = (name: string) =>
	audibleProductsBy(name).pipe(unlessSilent("Audible"));

interface Enrichment {
	readonly products: ReadonlyArray<AudibleProduct>;
	readonly isComplete: boolean;
}

interface RememberedAuthor {
	readonly page: AuthorBibliography;
	readonly isComplete: boolean;
}

const completeAuthor = (page: AuthorBibliography): RememberedAuthor => ({
	page,
	isComplete: true,
});

const authorTtl = (exit: Exit.Exit<RememberedAuthor, unknown>) => {
	if (!Exit.isSuccess(exit)) {
		return Duration.zero;
	}

	return exit.value.isComplete
		? AUTHOR_REMEMBERED_FOR
		: SHORT_AUTHOR_REMEMBERED_FOR;
};

const aliasesOf = (
	name: string,
	names: ReadonlyArray<string>
): ReadonlyArray<string> => {
	const primary = comparableName(name);
	const seen = new Set<string>(primary === "" ? [] : [primary]);
	const aliases: Array<string> = [];

	for (const each of names) {
		const trimmed = each.trim();
		const key = comparableName(trimmed);

		if (trimmed !== "" && key !== "" && !seen.has(key)) {
			seen.add(key);
			aliases.push(trimmed);
		}
	}

	return aliases;
};

const openBibliographyOf = (
	{ id, name, names, bio, image }: OpenLibraryAuthor,
	works: ReadonlyArray<FoundWork>,
	products: ReadonlyArray<AudibleProduct>
): AuthorBibliography => ({
	id,
	name,
	aliases: aliasesOf(name, names),
	bio,
	image,
	source: "openLibrary",
	...classifyAuthorWorks(enrichedWorks(works, audibleWorksOf(products, names))),
});

const soonEnough = <E>(
	asking: Fiber.Fiber<Option.Option<ReadonlyArray<AudibleProduct>>, E>
) =>
	Fiber.join(asking).pipe(
		Effect.timeoutOption(ENRICHING_TIME),
		Effect.map(Option.flatten),
		Effect.map(
			Option.match({
				onNone: (): Enrichment => ({ products: [], isComplete: false }),
				onSome: (products): Enrichment => ({ products, isComplete: true }),
			})
		)
	);

const foundOnOpenLibrary = Effect.fnUntraced(function* (id: AuthorId) {
	const [author, works] = yield* Effect.all(
		[openLibraryAuthor(id), openLibraryWorks(id)],
		{ concurrency: 2 }
	);

	if (Option.isNone(author)) {
		return Option.none();
	}

	return Option.some({
		author: author.value,
		works:
			author.value.id === id ? works : yield* openLibraryWorks(author.value.id),
	});
});

const openAuthor = Effect.fn("Catalogue.openAuthor")(function* (id: AuthorId) {
	const found = yield* foundOnOpenLibrary(id).pipe(
		Effect.timeout(CATALOGUE_TIME)
	);

	if (Option.isNone(found)) {
		return Option.none<RememberedAuthor>();
	}

	const { author, works } = found.value;
	const products = yield* Effect.forkChild(productsBy(author.name));
	const { products: recorded, isComplete } = yield* soonEnough(products);

	return Option.some<RememberedAuthor>({
		page: openBibliographyOf(author, works, recorded),
		isComplete,
	});
});

const openAuthorNamed = Effect.fn("Catalogue.openAuthorNamed")(function* (
	name: string
) {
	const products = yield* Effect.forkChild(productsBy(name));

	const found = yield* openLibraryNamed(name).pipe(
		Effect.flatMap(
			Option.match({
				onNone: () => Effect.succeedNone,
				onSome: foundOnOpenLibrary,
			})
		),
		Effect.timeout(CATALOGUE_TIME),
		unlessSilent("Open Library")
	);

	const author = Option.flatten(found);

	if (Option.isSome(author)) {
		const { products: recorded, isComplete } = yield* soonEnough(products);

		return {
			page: openBibliographyOf(
				author.value.author,
				author.value.works,
				recorded
			),
			isComplete,
		};
	}

	const recorded = yield* Fiber.join(products);

	const narrated = Option.flatMap(recorded, (made) =>
		audibleAuthorNamed(name, made)
	);

	if (Option.isSome(narrated)) {
		return completeAuthor(narrated.value);
	}

	return yield* Option.isNone(found) || Option.isNone(recorded)
		? new CatalogueFailed({ reason: SILENT })
		: new AuthorNotFound({ author: name });
});

export class Catalogue extends Context.Service<
	Catalogue,
	{
		readonly search: (
			query: string
		) => Effect.Effect<CatalogueSearchResult, CatalogueFailed>;
		readonly author: (
			id: AuthorId
		) => Effect.Effect<AuthorBibliography, AuthorNotFound | CatalogueFailed>;
		readonly resolveAuthor: (
			name: string
		) => Effect.Effect<AuthorBibliography, AuthorNotFound | CatalogueFailed>;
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

		const hardcoverPage = Effect.fnUntraced(function* (id: AuthorId) {
			return hasKey
				? yield* hardcoverAuthor(key, id)
				: yield* new CatalogueFailed({
						reason:
							"This author's page comes from Hardcover, which is not set up",
					});
		});

		const authorFrom = (id: AuthorId) => {
			if (id.startsWith("hc-")) {
				return hardcoverPage(id).pipe(
					Effect.map(Option.map(completeAuthor)),
					Effect.catchTag("HardcoverFailed", ({ reason }) =>
						Effect.fail(new CatalogueFailed({ reason }))
					)
				);
			}

			return (
				id.startsWith("ol-")
					? openAuthor(id)
					: audibleAuthor(id).pipe(Effect.map(Option.map(completeAuthor)))
			).pipe(
				Effect.tapError(() =>
					Effect.logWarning("an author's page could not be read", { id })
				),
				Effect.mapError(() => new CatalogueFailed({ reason: SILENT }))
			);
		};

		const authors = yield* Cache.makeWith(
			(id: AuthorId) =>
				authorFrom(id).pipe(
					Effect.flatMap(
						Option.match({
							onNone: () => Effect.fail(new AuthorNotFound({ author: id })),
							onSome: Effect.succeed,
						})
					)
				),
			{
				capacity: REMEMBERED_AUTHORS,
				timeToLive: authorTtl,
			}
		);

		const namedOnHardcover = (name: string) =>
			hardcoverAuthorNamed(key, name).pipe(
				Effect.catchTag("HardcoverFailed", ({ reason }) =>
					Effect.logWarning(
						"looking the author up elsewhere instead of Hardcover",
						{ reason }
					).pipe(Effect.as(Option.none<AuthorBibliography>()))
				)
			);

		const resolved = yield* Cache.makeWith(
			Effect.fnUntraced(function* (name: string) {
				const known = hasKey
					? yield* namedOnHardcover(name)
					: Option.none<AuthorBibliography>();

				const bibliography = Option.isSome(known)
					? completeAuthor(known.value)
					: yield* openAuthorNamed(name);

				yield* Cache.set(authors, bibliography.page.id, bibliography);

				return bibliography;
			}),
			{
				capacity: REMEMBERED_AUTHORS,
				timeToLive: authorTtl,
			}
		);

		const search = Effect.fn("Catalogue.search")(function* (query: string) {
			const result = yield* Cache.get(searches, questionOf(query));

			return { ...result, query: query.trim() };
		});

		const author = Effect.fn("Catalogue.author")(function* (id: AuthorId) {
			return (yield* Cache.get(authors, id)).page;
		});

		const resolveAuthor = Effect.fn("Catalogue.resolveAuthor")(function* (
			name: string
		) {
			return (yield* Cache.get(resolved, questionOf(name))).page;
		});

		return { search, author, resolveAuthor };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
