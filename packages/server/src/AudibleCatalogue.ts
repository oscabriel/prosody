import { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	AuthorBibliography,
	CatalogueBook,
	SeriesPosition,
} from "@prosody/domain/Library/Catalogue";
import { Effect, Option, Schema } from "effect";

import { classifyAuthorWorks, isNamed } from "./AuthorWorks.ts";
import type { FoundWork } from "./AuthorWorks.ts";
import { CATALOGUE_TIME, catalogueJson } from "./CatalogueHttp.ts";

export const AUDIBLE = "https://api.audible.com/1.0/catalog/products";

export const AUDIBLE_AUTHORS =
	"https://api.audible.com/1.0/catalog/contributors";

const PRODUCTS = 10;

const AUTHOR_PRODUCTS = 50;

const GROUPS = "contributors,media,product_attrs,product_desc,series";

const COVER_HOSTS = new Set([
	"assets.hardcover.app",
	"covers.openlibrary.org",
	"m.media-amazon.com",
	"images-na.ssl-images-amazon.com",
]);

const Person = Schema.Struct({
	asin: Schema.optionalKey(Schema.NullOr(Schema.String)),
	name: Schema.String,
});

export const AudibleProduct = Schema.Struct({
	asin: Schema.String,
	title: Schema.optionalKey(Schema.NullOr(Schema.String)),
	authors: Schema.optionalKey(Schema.NullOr(Schema.Array(Person))),
	language: Schema.optionalKey(Schema.NullOr(Schema.String)),
	release_date: Schema.optionalKey(Schema.NullOr(Schema.String)),
	product_images: Schema.optionalKey(
		Schema.NullOr(Schema.Record(Schema.String, Schema.String))
	),
	series: Schema.optionalKey(
		Schema.NullOr(
			Schema.Array(
				Schema.Struct({
					title: Schema.String,
					sequence: Schema.optionalKey(Schema.NullOr(Schema.String)),
				})
			)
		)
	),
});

export type AudibleProduct = typeof AudibleProduct.Type;

export const AudibleProducts = Schema.Struct({
	products: Schema.Array(AudibleProduct),
});

export const coverOf = (url: string | null | undefined): string | null => {
	const cover = URL.parse(url ?? "");

	return cover !== null &&
		cover.protocol === "https:" &&
		cover.username === "" &&
		cover.password === "" &&
		COVER_HOSTS.has(cover.host)
		? cover.href
		: null;
};

export const authorIdOf = (
	source: "hc" | "ol" | "au",
	id: string | number
): AuthorId | null =>
	Option.getOrNull(Schema.decodeOption(AuthorId)(`${source}-${id}`));

export const yearOf = (date: string | null | undefined): number | null => {
	const year = /^\d{4}(?=-|$)/u.exec(date ?? "")?.[0];

	return year === undefined ? null : Number(year);
};

const allSeriesOf = ({
	series,
}: AudibleProduct): ReadonlyArray<SeriesPosition> =>
	(series ?? []).map(({ title, sequence }) => {
		const position = sequence?.trim() ?? "";

		return { name: title, position: position === "" ? null : position };
	});

const imageOf = ({ product_images: images }: AudibleProduct) =>
	images?.["500"] ?? Object.values(images ?? {})[0];

const isEnglish = ({ language }: AudibleProduct): boolean =>
	(language ?? "english").toLowerCase() === "english";

export const audibleBooksOf = (
	products: ReadonlyArray<AudibleProduct>
): ReadonlyArray<CatalogueBook> =>
	products.flatMap((product) => {
		const title = product.title?.trim() ?? "";
		const author = product.authors?.[0];
		const name = author?.name.trim() ?? "";

		return title === "" || name === "" || !isEnglish(product)
			? []
			: [
					{
						key: `au-${product.asin}`,
						title,
						author: name,
						authorId:
							author?.asin === undefined || author.asin === null
								? null
								: authorIdOf("au", author.asin),
						year: yearOf(product.release_date),
						cover: coverOf(imageOf(product)),
						series: allSeriesOf(product)[0] ?? null,
						asin: product.asin,
						openLibrary: null,
						source: "audible" as const,
					},
				];
	});

export const searchAudible = Effect.fn("Audible.search")(function* (
	query: string
) {
	const { products } = yield* catalogueJson(AudibleProducts, AUDIBLE, {
		keywords: query,
		num_results: PRODUCTS,
		products_sort_by: "Relevance",
		response_groups: GROUPS,
	});

	return audibleBooksOf(products);
}, Effect.timeout(CATALOGUE_TIME));

const Contributor = Schema.Struct({
	contributor: Schema.Struct({
		name: Schema.optionalKey(Schema.NullOr(Schema.String)),
		bio: Schema.optionalKey(Schema.NullOr(Schema.String)),
		profile_image_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
	}),
});

export const textOf = (text: string | null | undefined): string | null => {
	const trimmed = text?.trim() ?? "";

	return trimmed === "" ? null : trimmed;
};

export const audibleWorksOf = (
	products: ReadonlyArray<AudibleProduct>,
	names: ReadonlyArray<string>,
	asin?: string
): ReadonlyArray<FoundWork> =>
	products.flatMap((product) => {
		const title = textOf(product.title);

		const isTheirs = (product.authors ?? []).some((person) => {
			const personAsin = textOf(person.asin);

			return asin !== undefined && personAsin !== null
				? personAsin === asin
				: isNamed(person.name, names);
		});

		return title === null || !isTheirs || !isEnglish(product)
			? []
			: [
					{
						key: `au-${product.asin}`,
						title,
						year: yearOf(product.release_date),
						releaseDate: textOf(product.release_date),
						cover: coverOf(imageOf(product)),
						series: allSeriesOf(product),
						isCompilation: false,
						asin: product.asin,
						openLibrary: null,
					},
				];
	});

export const audibleProductsBy = Effect.fn("Audible.productsBy")(function* (
	name: string
) {
	const { products } = yield* catalogueJson(AudibleProducts, AUDIBLE, {
		author: name,
		num_results: AUTHOR_PRODUCTS,
		response_groups: GROUPS,
	});

	return products;
}, Effect.timeout(CATALOGUE_TIME));

interface AudibleAuthor {
	readonly id: AuthorId;
	readonly name: string;
	readonly bio: string | null;
	readonly image: string | null;
}

const bibliographyOf = (
	author: AudibleAuthor,
	products: ReadonlyArray<AudibleProduct>
): AuthorBibliography => ({
	...author,
	aliases: [],
	source: "audible",
	...classifyAuthorWorks(
		audibleWorksOf(products, [author.name], author.id.slice("au-".length))
	),
});

export const audibleAuthorNamed = (
	asked: string,
	products: ReadonlyArray<AudibleProduct>
): Option.Option<AuthorBibliography> => {
	const person = products
		.flatMap(({ authors }) => authors ?? [])
		.find(({ name, asin }) => textOf(asin) !== null && isNamed(asked, [name]));

	const id = authorIdOf("au", person?.asin ?? "");

	return person === undefined || id === null
		? Option.none()
		: Option.some(
				bibliographyOf(
					{ id, name: person.name.trim(), bio: null, image: null },
					products
				)
			);
};

export const audibleAuthor = Effect.fn("Audible.author")(function* (
	id: AuthorId
) {
	const found = yield* catalogueJson(
		Contributor,
		`${AUDIBLE_AUTHORS}/${id.slice("au-".length)}`,
		{ locale: "en-US" }
	).pipe(
		Effect.asSome,
		Effect.catchTag("HttpClientError", (error) =>
			error.response?.status === 404 ? Effect.succeedNone : Effect.fail(error)
		)
	);

	if (Option.isNone(found)) {
		return Option.none<AuthorBibliography>();
	}

	const { contributor } = found.value;
	const name = textOf(contributor.name);

	if (name === null) {
		return Option.none<AuthorBibliography>();
	}

	return Option.some(
		bibliographyOf(
			{
				id,
				name,
				bio: textOf(contributor.bio),
				image: coverOf(contributor.profile_image_url),
			},
			yield* audibleProductsBy(name)
		)
	);
}, Effect.timeout(CATALOGUE_TIME));
