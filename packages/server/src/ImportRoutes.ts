import {
	ImportKind,
	importOf,
	PersonalWorkId,
} from "@prosody/domain/Import/Import.id";
import {
	ImportDisplayMeta,
	MAX_IMPORT_BYTES,
	MAX_PDF_BYTES,
	MAX_SOURCE_LENGTH,
} from "@prosody/domain/Import/ImportMeta";
import type { StageImportRequest } from "@prosody/domain/Import/ImportMeta";
import { Imports } from "@prosody/domain/Import/Imports.view";
import { PersonalImport } from "@prosody/domain/Import/PersonalImport.aggregate";
import type { ReaderId } from "@prosody/domain/Reader.id";
import {
	Context,
	Effect,
	FileSystem,
	Layer,
	Option,
	RcMap,
	Schema,
	Semaphore,
	Stream,
} from "effect";
import { Digest } from "effect/crypto";
import { Base64 } from "effect/encoding";
import type { HttpPlatform } from "effect/http";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { Articles } from "./Articles.ts";
import type { ArticleProblem } from "./Articles.ts";
import { CopiesRoot, SERVED, serveFileAt } from "./Copies.ts";
import { PressImportClient } from "./PressImporter.ts";
import { noStore, Sessions, signedOut, storeUnavailable } from "./Session.ts";

const PRIVATE_PREFIX = "/private/";

const MAX_UPLOAD_ENVELOPE = MAX_IMPORT_BYTES + 65_536;

const MAX_LINK_ENVELOPE = MAX_SOURCE_LENGTH * 4;

const CAPTURE_TIMEOUT = "50 seconds";

const PRIVATE_FILE_HEADERS = {
	"content-security-policy":
		"default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
	"referrer-policy": "no-referrer",
	"x-content-type-options": "nosniff",
};

const UploadFormat = Schema.Literals(["text", "markdown"]);

type UploadFormat = typeof UploadFormat.Type;

const DisplayMetaJson = Schema.fromJsonString(ImportDisplayMeta);

const UploadPayload = Schema.Struct({
	format: UploadFormat,
	kind: Schema.optional(ImportKind),
	text: Schema.String,
	title: Schema.optional(Schema.NullOr(Schema.String)),
	byline: Schema.optional(Schema.NullOr(Schema.String)),
	language: Schema.optional(Schema.NullOr(Schema.String)),
	source: Schema.optional(Schema.NullOr(Schema.String)),
	retryKey: Schema.optional(Schema.NullOr(Schema.String)),
});

const UploadPayloadJson = Schema.fromJsonString(UploadPayload);

const ArticlePayloadJson = Schema.fromJsonString(
	Schema.Struct({
		url: Schema.String,
		retryKey: Schema.optional(Schema.NullOr(Schema.String)),
	})
);

const ARTICLE_ANSWERS: Readonly<
	Record<ArticleProblem, { readonly status: number; readonly error: string }>
> = {
	"invalid-link": {
		status: 400,
		error: "Enter a full web address, such as https://example.com/article.",
	},
	"private-link": {
		status: 400,
		error: "Prosody can only fetch pages on the public web.",
	},
	unreachable: {
		status: 502,
		error: "Prosody could not reach that page.",
	},
	slow: {
		status: 504,
		error: "That page took too long to answer.",
	},
	missing: {
		status: 422,
		error: "That page no longer exists.",
	},
	locked: {
		status: 422,
		error: "That page asks for an account or a subscription.",
	},
	refused: {
		status: 422,
		error: "That site would not share the page with Prosody.",
	},
	"not-a-page": {
		status: 422,
		error: "That link does not open a web page Prosody can read.",
	},
	"too-large": {
		status: 422,
		error: "That page is too large to fetch.",
	},
	"too-little": {
		status: 422,
		error: "Prosody could not find an article on that page.",
	},
};

const notFound = HttpServerResponse.text("Not Found", {
	status: 404,
	headers: noStore,
});

const respond = (status: number, body: Schema.Json) =>
	HttpServerResponse.jsonUnsafe(body, { status, headers: noStore });

const refused = (status: number, error: string) => respond(status, { error });

const methodNotAllowed = (allow: string) =>
	HttpServerResponse.setHeader(
		refused(405, "Method not allowed"),
		"allow",
		allow
	);

const formatFromContentType = (
	header: string | undefined
): UploadFormat | null => {
	const mime = (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

	if (mime === "text/markdown" || mime === "text/x-markdown") {
		return "markdown";
	}

	if (mime === "text/plain") {
		return "text";
	}

	return null;
};

export class ImportOwnership extends Context.Service<
	ImportOwnership,
	{
		readonly owns: (
			reader: ReaderId,
			work: PersonalWorkId
		) => Effect.Effect<boolean>;
		readonly activeWorks: (
			reader: ReaderId
		) => Effect.Effect<ReadonlyArray<PersonalWorkId>>;
	}
>()("@prosody/server/ImportOwnership", {
	make: Effect.gen(function* () {
		const personalImports = yield* PersonalImport;
		const importsView = yield* Imports;

		const owns = Effect.fn("ImportOwnership.owns")(function* (
			reader: ReaderId,
			work: PersonalWorkId
		) {
			const state = yield* personalImports
				.get(importOf(reader, work))
				.pipe(Effect.option);

			return Option.match(state, {
				onNone: () => false,
				onSome: (found) =>
					found.status !== "none" && found.status !== "removed",
			});
		});

		const activeWorks = Effect.fn("ImportOwnership.activeWorks")(function* (
			reader: ReaderId
		) {
			const list = yield* importsView.get(reader).pipe(Effect.option);

			return Option.match(list, {
				onNone: (): Array<PersonalWorkId> => [],
				onSome: (found) =>
					Option.match(found, {
						onNone: (): Array<PersonalWorkId> => [],
						onSome: (state) =>
							Object.values(state.items).map((entry) => entry.work),
					}),
			});
		});

		return { owns, activeWorks };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

const encodedIn = (
	{ headers }: HttpServerRequest.HttpServerRequest,
	name: string
): string | null =>
	Option.getOrNull(
		Option.liftThrowable(decodeURIComponent)(headers[name] ?? "")
	);

class BodyTooLarge extends Schema.TaggedError<BodyTooLarge>()("BodyTooLarge", {
	limit: Schema.Int,
}) {}

const bodyOf = Effect.fnUntraced(function* (
	request: HttpServerRequest.HttpServerRequest,
	limit: number
) {
	if (Number(request.headers["content-length"] ?? "0") > limit) {
		return yield* new BodyTooLarge({ limit });
	}

	const body = new Uint8Array(limit);
	let size = 0;

	yield* Stream.runForEach(request.stream, (chunk) => {
		if (size + chunk.byteLength > limit) {
			return Effect.fail(new BodyTooLarge({ limit }));
		}

		body.set(chunk, size);
		size += chunk.byteLength;

		return Effect.void;
	});

	return body.subarray(0, size);
});

const decodeUtf8 = (bytes: Uint8Array): Option.Option<string> =>
	Option.liftThrowable(() =>
		new TextDecoder("utf-8", { fatal: true }).decode(bytes)
	)();

const parseStageRequest = (
	request: HttpServerRequest.HttpServerRequest,
	reader: ReaderId,
	decoded: string
) => {
	const headerRetry = request.headers["idempotency-key"] ?? null;
	const plainFormat = formatFromContentType(request.headers["content-type"]);

	if (plainFormat !== null) {
		const kind = Schema.decodeUnknownOption(ImportKind)(
			request.headers["x-prosody-kind"] ?? ""
		);

		return Option.some({
			reader,
			format: plainFormat,
			kind: Option.getOrElse(kind, () => "note" as const),
			text: decoded,
			title: request.headers["x-prosody-title"] ?? null,
			byline: request.headers["x-prosody-byline"] ?? null,
			language: request.headers["x-prosody-language"] ?? null,
			source: request.headers["x-prosody-source"] ?? null,
			retryKey: headerRetry,
		});
	}

	return Schema.decodeOption(UploadPayloadJson)(decoded).pipe(
		Option.map((payload) => ({
			reader,
			format: payload.format,
			kind: payload.kind ?? ("note" as const),
			text: payload.text,
			title: payload.title ?? null,
			byline: payload.byline ?? null,
			language: payload.language ?? null,
			source: payload.source ?? null,
			retryKey: payload.retryKey ?? headerRetry,
		}))
	);
};

export class ImportRoutes extends Context.Service<
	ImportRoutes,
	{
		readonly fetch: Effect.Effect<
			HttpServerResponse.HttpServerResponse,
			never,
			| HttpServerRequest.HttpServerRequest
			| FileSystem.FileSystem
			| HttpPlatform.HttpPlatform
		>;
	}
>()("@prosody/server/ImportRoutes", {
	make: Effect.gen(function* () {
		const sessions = yield* Sessions;
		const ownership = yield* ImportOwnership;
		const press = yield* PressImportClient;
		const root = yield* CopiesRoot;
		const articles = yield* Articles;
		const digest = yield* Digest.Digest;

		const captureTurns = yield* RcMap.make({
			lookup: (_reader: ReaderId) => Semaphore.make(1),
		});

		const stage = (request: StageImportRequest) =>
			press.stage(request).pipe(
				Effect.map((staged) => respond(200, staged)),
				Effect.catchTags({
					ImportStageRejected: ({ status, error }) =>
						Effect.succeed(refused(status, error)),
					ImportStageUnavailable: () =>
						Effect.succeed(refused(502, "The press is unavailable right now")),
				})
			);

		const upload = Effect.fn("ImportRoutes.upload")(
			function* (
				request: HttpServerRequest.HttpServerRequest,
				reader: ReaderId
			) {
				if (request.method !== "POST") {
					return methodNotAllowed("POST");
				}

				const decoded = decodeUtf8(yield* bodyOf(request, MAX_UPLOAD_ENVELOPE));

				if (Option.isNone(decoded)) {
					return refused(400, "Upload must be valid UTF-8 text");
				}

				const stageRequest = parseStageRequest(request, reader, decoded.value);

				if (Option.isNone(stageRequest)) {
					return refused(400, "Invalid import payload");
				}

				return yield* stage(stageRequest.value);
			},
			Effect.catchTags({
				BodyTooLarge: () =>
					Effect.succeed(
						refused(413, `Upload exceeds ${MAX_IMPORT_BYTES} byte limit`)
					),
				HttpServerError: () =>
					Effect.succeed(refused(400, "Could not read upload body")),
			})
		);

		const pdf = Effect.fn("ImportRoutes.pdf")(
			function* (
				request: HttpServerRequest.HttpServerRequest,
				reader: ReaderId
			) {
				if (request.method !== "POST") {
					return methodNotAllowed("POST");
				}

				const bytes = yield* bodyOf(request, MAX_PDF_BYTES);

				return yield* stage({
					reader,
					format: "pdf",
					kind: "document",
					text: "",
					title: encodedIn(request, "x-prosody-title"),
					byline: encodedIn(request, "x-prosody-byline"),
					language: null,
					source: null,
					retryKey: request.headers["idempotency-key"] ?? null,
					file: Base64.encode(bytes),
				});
			},
			Effect.catchTags({
				BodyTooLarge: () =>
					Effect.succeed(refused(413, "This PDF is larger than 20 MB.")),
				HttpServerError: () =>
					Effect.succeed(refused(400, "Could not read upload body")),
			})
		);

		const capture = Effect.fnUntraced(function* (
			reader: ReaderId,
			url: string
		) {
			const turn = yield* RcMap.get(captureTurns, reader);

			return yield* turn.withPermit(articles.capture(url));
		}, Effect.scoped);

		const article = Effect.fn("ImportRoutes.article")(
			function* (
				request: HttpServerRequest.HttpServerRequest,
				reader: ReaderId
			) {
				if (request.method !== "POST") {
					return methodNotAllowed("POST");
				}

				const payload = decodeUtf8(
					yield* bodyOf(request, MAX_LINK_ENVELOPE)
				).pipe(Option.flatMap(Schema.decodeOption(ArticlePayloadJson)));

				if (Option.isNone(payload)) {
					return refused(400, "Invalid link request");
				}

				const { url } = payload.value;

				const requestedKey =
					payload.value.retryKey ?? request.headers["idempotency-key"] ?? null;

				const retryKey =
					requestedKey === null
						? null
						: yield* digest.digestHex(
								Digest.sha256,
								new TextEncoder().encode(`${requestedKey}\n${url}`)
							);

				return yield* capture(reader, url).pipe(
					Effect.flatMap((captured) =>
						stage({
							reader,
							format: "html",
							kind: "article",
							text: captured.html,
							title: captured.title,
							byline: captured.byline,
							language: captured.language,
							source: captured.source,
							retryKey,
							images: captured.images,
							missingImages: captured.missingImages,
						})
					),
					Effect.timeout(CAPTURE_TIMEOUT),
					Effect.catchTags({
						TimeoutError: () => {
							const { status, error } = ARTICLE_ANSWERS.slow;

							return Effect.succeed(refused(status, error));
						},
						ArticleNotCaptured: ({ problem }) => {
							const { status, error } = ARTICLE_ANSWERS[problem];

							return Effect.succeed(refused(status, error));
						},
					})
				);
			},
			Effect.catchTags({
				BodyTooLarge: () =>
					Effect.succeed(refused(413, "That link is too long")),
				HttpServerError: () =>
					Effect.succeed(refused(400, "Invalid link request")),
			})
		);

		const metadata = Effect.fn("ImportRoutes.metadata")(function* (
			request: HttpServerRequest.HttpServerRequest,
			reader: ReaderId
		) {
			if (request.method !== "GET") {
				return methodNotAllowed("GET");
			}

			const fs = yield* FileSystem.FileSystem;
			const works = yield* ownership.activeWorks(reader);

			const loaded = yield* Effect.forEach(
				works,
				(work) =>
					fs
						.readFileString(
							`${root}/.private/copies/${reader}/${work}/meta.json`
						)
						.pipe(
							Effect.option,
							Effect.map((raw) =>
								Option.flatMap(raw, (json) =>
									Schema.decodeOption(DisplayMetaJson)(json)
								)
							),
							Effect.map((meta) =>
								Option.map(meta, (found) => [work, found] as const)
							)
						),
				{ concurrency: 8 }
			);

			const items: Record<string, ImportDisplayMeta> = Object.fromEntries(
				loaded.flatMap(Option.toArray)
			);

			return respond(200, { items });
		});

		const privateFile = Effect.fn("ImportRoutes.privateFile")(function* (
			pathname: string,
			reader: ReaderId
		) {
			const route = Option.liftThrowable(decodeURIComponent)(pathname);

			if (Option.isNone(route)) {
				return notFound;
			}

			const restPath = route.value.slice(PRIVATE_PREFIX.length);
			const slash = restPath.indexOf("/");

			if (slash <= 0) {
				return notFound;
			}

			const workRaw = restPath.slice(0, slash);
			const file = restPath.slice(slash + 1);
			const segments = file.split("/");
			const work = Schema.decodeOption(PersonalWorkId)(workRaw);

			if (
				Option.isNone(work) ||
				!SERVED.test(file) ||
				segments.some((part) => part === "" || part === "." || part === "..")
			) {
				return notFound;
			}

			if (!(yield* ownership.owns(reader, work.value))) {
				return notFound;
			}

			const served = yield* serveFileAt(
				`${root}/.private/copies/${reader}/${work.value}/${file}`,
				file,
				"private, no-cache"
			);

			return served.status === 404
				? served
				: HttpServerResponse.setHeaders(served, PRIVATE_FILE_HEADERS);
		});

		const fetch = Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest;

			const { pathname } = new URL(request.url, "http://localhost");

			const current = yield* sessions.authenticate(request.headers);

			if (Option.isNone(current)) {
				return signedOut;
			}

			const reader = current.value.user.id;

			if (pathname === "/imports/upload") {
				return yield* upload(request, reader);
			}

			if (pathname === "/imports/pdf") {
				return yield* pdf(request, reader);
			}

			if (pathname === "/imports/article") {
				return yield* article(request, reader);
			}

			if (pathname === "/imports/meta") {
				return yield* metadata(request, reader);
			}

			if (pathname.startsWith(PRIVATE_PREFIX)) {
				return yield* privateFile(pathname, reader);
			}

			return notFound;
		}).pipe(
			Effect.catchTag("AuthStoreError", () => Effect.succeed(storeUnavailable)),
			Effect.withSpan("ImportRoutes.fetch")
		);

		return { fetch };
	}),
}) {
	static readonly layerWithArticles = Layer.effect(this, this.make);

	static readonly layer = this.layerWithArticles.pipe(
		Layer.provide([Articles.layer, Digest.layerWebCrypto])
	);
}
