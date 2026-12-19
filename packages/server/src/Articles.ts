import type { ImportImage } from "@prosody/domain/Import/ImportMeta";
import {
	MAX_IMPORT_IMAGE_BYTES,
	MAX_IMPORT_IMAGES,
	MAX_IMPORT_IMAGES_BYTES,
} from "@prosody/domain/Import/ImportMeta";
import {
	Clock,
	Context,
	Duration,
	Effect,
	Layer,
	Option,
	Ref,
	Schema,
	Semaphore,
} from "effect";
import { Base64 } from "effect/encoding";

import { articlePageOf, isWebPage } from "./ArticlePage.ts";
import type { ArticlePage } from "./ArticlePage.ts";
import { imageHeaderOf } from "./ImageHeader.ts";
import { webUrlOf } from "./PublicLink.ts";
import { PublicWeb } from "./PublicWeb.ts";
import { HostNames, WebTransport } from "./WebTransport.ts";

const MAX_PAGE_BYTES = 4 * 1024 * 1024;

const PAGE_TIMEOUT = "15 seconds";

const IMAGE_TIMEOUT = Duration.seconds(8);

const IMAGES_TIMEOUT = Duration.seconds(20);

const CAPTURES_AT_ONCE = 3;

const IMAGES_AT_ONCE = 4;

export const ArticleProblem = Schema.Literals([
	"invalid-link",
	"private-link",
	"unreachable",
	"slow",
	"missing",
	"locked",
	"refused",
	"not-a-page",
	"too-large",
	"too-little",
]);

export type ArticleProblem = typeof ArticleProblem.Type;

export class ArticleNotCaptured extends Schema.TaggedError<ArticleNotCaptured>()(
	"ArticleNotCaptured",
	{ problem: ArticleProblem }
) {}

export interface CapturedArticle {
	readonly source: string;
	readonly title: string;
	readonly byline: string | null;
	readonly language: string | null;
	readonly html: string;
	readonly images: ReadonlyArray<ImportImage>;
	readonly missingImages: number;
}

const notCaptured = (problem: ArticleProblem) =>
	Effect.fail(new ArticleNotCaptured({ problem }));

const problemOfStatus = (status: number): ArticleProblem => {
	if (status === 401 || status === 402) {
		return "locked";
	}

	if (status === 404 || status === 410) {
		return "missing";
	}

	return status >= 500 ? "unreachable" : "refused";
};

const problemOfPage = {
	encoding: "not-a-page",
	"too-complex": "too-large",
	"too-little": "too-little",
	locked: "locked",
} as const;

const siteOf = (url: URL): string => url.hostname.replace(/^www\./u, "");

export class Articles extends Context.Service<
	Articles,
	{
		readonly capture: (
			link: string
		) => Effect.Effect<CapturedArticle, ArticleNotCaptured>;
	}
>()("@prosody/server/Articles", {
	make: Effect.gen(function* () {
		const web = yield* PublicWeb;
		const turns = yield* Semaphore.make(CAPTURES_AT_ONCE);

		const pageAt = Effect.fnUntraced(function* (url: URL) {
			const answer = yield* web
				.get({
					url,
					accept: "text/html,application/xhtml+xml",
					maxBytes: MAX_PAGE_BYTES,
				})
				.pipe(
					Effect.timeout(PAGE_TIMEOUT),
					Effect.catchTags({
						TimeoutError: () => notCaptured("slow"),
						LinkAnswered: ({ status }) => notCaptured(problemOfStatus(status)),
						LinkRefused: () => notCaptured("private-link"),
						LinkTooLarge: () => notCaptured("too-large"),
						LinkUnreachable: () => notCaptured("unreachable"),
					})
				);

			if (!isWebPage(answer.contentType)) {
				return yield* notCaptured("not-a-page");
			}

			const page = yield* Effect.fromResult(articlePageOf(answer)).pipe(
				Effect.catchTag("ArticleUnreadable", ({ problem }) =>
					notCaptured(problemOfPage[problem])
				)
			);

			return { page, url: answer.url };
		});

		const snapshotsOf = Effect.fnUntraced(function* (page: ArticlePage) {
			const used = yield* Ref.make(0);

			const deadline =
				(yield* Clock.currentTimeMillis) + Duration.toMillis(IMAGES_TIMEOUT);

			const snapshot = Effect.fnUntraced(function* (url: URL, index: number) {
				const left = deadline - (yield* Clock.currentTimeMillis);

				if (left <= 0 || (yield* Ref.get(used)) >= MAX_IMPORT_IMAGES_BYTES) {
					return Option.none();
				}

				const answer = yield* web
					.get({
						url,
						accept: "image/webp,image/jpeg,image/png,image/gif",
						maxBytes: MAX_IMPORT_IMAGE_BYTES,
					})
					.pipe(
						Effect.timeout(Duration.min(IMAGE_TIMEOUT, Duration.millis(left))),
						Effect.option
					);

				if (Option.isNone(answer)) {
					return Option.none();
				}

				const { body } = answer.value;
				const header = imageHeaderOf(body);

				if (Option.isNone(header)) {
					return Option.none();
				}

				const isWithinBudget = yield* Ref.modify(used, (total) => {
					const next = total + body.byteLength;

					return next <= MAX_IMPORT_IMAGES_BYTES
						? [true, next]
						: [false, total];
				});

				return isWithinBudget
					? Option.some({
							reference: url.href,
							image: {
								path: `images/${index + 1}.${header.value.extension}`,
								base64: Base64.encode(body),
							},
						})
					: Option.none();
			});

			const found = yield* Effect.forEach(
				page.images.slice(0, MAX_IMPORT_IMAGES),
				snapshot,
				{ concurrency: IMAGES_AT_ONCE }
			);

			return found.flatMap(Option.toArray);
		});

		const capture = Effect.fn("Articles.capture")(
			function* (link: string) {
				const url = webUrlOf(link);

				if (Option.isNone(url)) {
					return yield* notCaptured("invalid-link");
				}

				const { page, url: source } = yield* pageAt(url.value);
				const snapshots = yield* snapshotsOf(page);

				const { html, missing } = page.withImages(
					new Map(
						snapshots.map(({ reference, image }) => [reference, image.path])
					)
				);

				return {
					source: source.href,
					title: page.title ?? siteOf(source),
					byline: page.byline,
					language: page.language,
					html,
					images: snapshots.map(({ image }) => image),
					missingImages: missing,
				};
			},
			(captured) => turns.withPermit(captured),
			Effect.tapError(({ problem }) =>
				Effect.logInfo("article not captured", { problem })
			)
		);

		return { capture };
	}),
}) {
	static readonly layerWithWeb = Layer.effect(this, this.make);

	static readonly layer = this.layerWithWeb.pipe(
		Layer.provide(PublicWeb.layer),
		Layer.provide([HostNames.layer, WebTransport.layer])
	);
}
