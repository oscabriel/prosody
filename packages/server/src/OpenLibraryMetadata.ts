import { comparableName } from "@prosody/domain/Library/Catalogue";
import { Metadata } from "@prosody/domain/Library/Metadata.external";
import type { Recording } from "@prosody/domain/Library/Metadata.external";
import { Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient, HttpClientResponse } from "effect/http";

import { AUDIBLE, AudibleProducts } from "./AudibleCatalogue.ts";
import { catalogueClient } from "./CatalogueHttp.ts";
import { OPEN_LIBRARY, openLibraryIdOf } from "./OpenLibraryCatalogue.ts";

const AUDNEXUS = "https://api.audnex.us/books";

const OPEN_LIBRARY_TIME = "5 seconds";

const AUDIBLE_TIME = "4 seconds";

const CANDIDATES = 5;

const RECORDING_TIME = "30 seconds";

const Works = Schema.Struct({
	docs: Schema.Array(
		Schema.Struct({
			key: Schema.String,
			title: Schema.String,
			author_name: Schema.optionalKey(Schema.Array(Schema.String)),
			first_publish_year: Schema.optionalKey(Schema.Int),
		})
	),
});

export const Audiobook = Schema.Struct({
	asin: Schema.String,
	narrators: Schema.optionalKey(
		Schema.Array(Schema.Struct({ name: Schema.String }))
	),
	runtimeLengthMin: Schema.optionalKey(Schema.Int),
});

export type Audiobook = typeof Audiobook.Type;

export const Chapters = Schema.Struct({
	chapters: Schema.Array(
		Schema.Struct({
			title: Schema.String,
			startOffsetMs: Schema.Int,
			lengthMs: Schema.Int,
		})
	),
});

export type Chapters = typeof Chapters.Type;

export const completes = (asked: string, found: string): boolean => {
	const words = new Set(comparableName(found).split(" "));

	return comparableName(asked)
		.split(" ")
		.every((word) => words.has(word));
};

export const recordingOf = (
	audiobook: Audiobook,
	{ chapters }: Chapters
): Recording => ({
	asin: audiobook.asin,
	narrators: (audiobook.narrators ?? []).map(({ name }) => name),
	minutes: audiobook.runtimeLengthMin ?? 0,
	chapters: chapters.map(({ title, startOffsetMs, lengthMs }) => ({
		title,
		start: startOffsetMs / 1000,
		end: (startOffsetMs + lengthMs) / 1000,
	})),
});

interface Named {
	readonly title: string;
	readonly author: string;
	readonly year: number | null;
	readonly openLibrary: string | null;
	readonly asin: string | null;
}

const closest = <A extends { readonly title: string }>(
	title: string,
	found: ReadonlyArray<A>
): Option.Option<A> =>
	Option.fromUndefinedOr(
		found.find(
			(each) => comparableName(each.title) === comparableName(title)
		) ?? found.find((each) => completes(title, each.title))
	);

const unlessSilent =
	(source: string) =>
	<E, R>(lookup: Effect.Effect<Option.Option<Named>, E, R>) =>
		lookup.pipe(
			Effect.tapError(() =>
				Effect.logWarning("a wanted book could not be looked up", { source })
			),
			Effect.orElseSucceed(() => Option.none<Named>())
		);

export const OpenLibraryMetadata = Metadata.toLayer(
	Effect.gen(function* () {
		const client = yield* catalogueClient;

		const json = <S extends Schema.Top>(schema: S, url: string, params = {}) =>
			client
				.get(url, { urlParams: params })
				.pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)));

		const inOpenLibrary = Effect.fn("Metadata.openLibrary")(function* (
			title: string,
			author: string
		) {
			const { docs } = yield* json(Works, OPEN_LIBRARY, {
				title,
				author,
				limit: CANDIDATES,
				fields: "key,title,author_name,first_publish_year",
			}).pipe(Effect.timeout(OPEN_LIBRARY_TIME));

			const matchingAuthor = docs.filter(
				(found) =>
					found.author_name?.some((name) => completes(author, name)) ?? false
			);

			const picked = Option.orElse(closest(title, matchingAuthor), () =>
				closest(title, docs)
			);

			return Option.map(picked, (found): Named => ({
				title: found.title,
				author:
					found.author_name?.find((name) => completes(author, name)) ?? author,
				year: found.first_publish_year ?? null,
				openLibrary: openLibraryIdOf(found.key),
				asin: null,
			}));
		});

		const inAudible = Effect.fn("Metadata.audible")(function* (
			title: string,
			author: string
		) {
			const { products } = yield* json(AudibleProducts, AUDIBLE, {
				title,
				author,
				num_results: CANDIDATES,
				products_sort_by: "Relevance",
				response_groups: "contributors,product_attrs,product_desc",
			}).pipe(Effect.timeout(AUDIBLE_TIME));

			const named = products.flatMap((product): ReadonlyArray<Named> => {
				const writer = product.authors?.find(({ name }) =>
					completes(author, name)
				);

				return writer === undefined
					? []
					: [
							{
								title: product.title ?? "",
								author: writer.name,
								year: null,
								openLibrary: null,
								asin: product.asin,
							},
						];
			});

			return closest(title, named);
		});

		const asinOf = Effect.fn("Metadata.asin")(function* (named: Named) {
			if (named.asin !== null) {
				return named.asin;
			}

			const { products } = yield* json(AudibleProducts, AUDIBLE, {
				title: named.title,
				author: named.author,
				num_results: 20,
				products_sort_by: "Relevance",
				response_groups: "product_desc",
			});

			return products.find(
				(found) =>
					comparableName(found.title ?? "") === comparableName(named.title)
			)?.asin;
		});

		const recording = Effect.fn("Metadata.recording")(function* (named: Named) {
			const asin = yield* asinOf(named);

			if (asin === undefined) {
				return null;
			}

			const audiobook = yield* json(Audiobook, `${AUDNEXUS}/${asin}`);

			const chapters = yield* json(
				Chapters,
				`${AUDNEXUS}/${asin}/chapters`
			).pipe(Effect.orElseSucceed(() => ({ chapters: [] })));

			return recordingOf(audiobook, chapters);
		});

		return {
			describe: Effect.fn("Metadata.describe")(function* ({ title, author }) {
				const work = yield* inOpenLibrary(title, author).pipe(
					unlessSilent("Open Library")
				);

				const named = Option.isSome(work)
					? work
					: yield* inAudible(title, author).pipe(unlessSilent("Audible"));

				if (Option.isNone(named)) {
					return {
						title,
						author,
						description: { year: null, openLibrary: null, recording: null },
					};
				}

				return {
					title: named.value.title,
					author: named.value.author,
					description: {
						year: named.value.year,
						openLibrary: named.value.openLibrary,
						recording: yield* recording(named.value).pipe(
							Effect.timeout(RECORDING_TIME),
							Effect.orElseSucceed(() => null)
						),
					},
				};
			}),
		};
	})
).pipe(Layer.provide(FetchHttpClient.layer));
