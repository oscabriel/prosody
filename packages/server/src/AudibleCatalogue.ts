import { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	CatalogueBook,
	SeriesPosition,
} from "@prosody/domain/Library/Catalogue";
import { Effect, Option, Schema } from "effect";

import { CATALOGUE_TIME, catalogueJson } from "./CatalogueHttp.ts";

export const AUDIBLE = "https://api.audible.com/1.0/catalog/products";

const PRODUCTS = 10;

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

const seriesOf = ({ series }: AudibleProduct): SeriesPosition | null => {
	const first = series?.[0];

	if (first === undefined) {
		return null;
	}

	const position = first.sequence?.trim() ?? "";

	return { name: first.title, position: position === "" ? null : position };
};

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
						series: seriesOf(product),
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
		response_groups: "contributors,media,product_attrs,product_desc,series",
	});

	return audibleBooksOf(products);
}, Effect.timeout(CATALOGUE_TIME));
