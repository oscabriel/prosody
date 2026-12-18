import {
	ImportFormat,
	ImportKind,
	importOf,
	PersonalWorkId,
} from "@prosody/domain/Import/Import.id";
import {
	ImportDisplayMeta,
	MAX_IMPORT_BYTES,
} from "@prosody/domain/Import/ImportMeta";
import { Imports } from "@prosody/domain/Import/Imports.view";
import { PersonalImport } from "@prosody/domain/Import/PersonalImport.aggregate";
import type { ReaderId } from "@prosody/domain/Reader.id";
import { Context, Effect, FileSystem, Layer, Option, Schema } from "effect";
import type { HttpPlatform } from "effect/http";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { CopiesRoot, SERVED, serveFileAt } from "./Copies.ts";
import { PressImportClient } from "./PressImporter.ts";
import { noStore, Sessions, signedOut, storeUnavailable } from "./Session.ts";

const PRIVATE_PREFIX = "/private/";

const MAX_UPLOAD_ENVELOPE = MAX_IMPORT_BYTES + 65_536;

const DisplayMetaJson = Schema.fromJsonString(ImportDisplayMeta);

const UploadPayload = Schema.Struct({
	format: ImportFormat,
	kind: Schema.optional(ImportKind),
	text: Schema.String,
	title: Schema.optional(Schema.NullOr(Schema.String)),
	byline: Schema.optional(Schema.NullOr(Schema.String)),
	language: Schema.optional(Schema.NullOr(Schema.String)),
	source: Schema.optional(Schema.NullOr(Schema.String)),
	retryKey: Schema.optional(Schema.NullOr(Schema.String)),
});

const UploadPayloadJson = Schema.fromJsonString(UploadPayload);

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
): ImportFormat | null => {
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

		const upload = Effect.fn("ImportRoutes.upload")(function* (
			request: HttpServerRequest.HttpServerRequest,
			reader: ReaderId
		) {
			if (request.method !== "POST") {
				return methodNotAllowed("POST");
			}

			const contentLength = Number(request.headers["content-length"] ?? "");

			if (
				Number.isFinite(contentLength) &&
				contentLength > MAX_UPLOAD_ENVELOPE
			) {
				return refused(413, `Upload exceeds ${MAX_IMPORT_BYTES} byte limit`);
			}

			const rawBytes = yield* request.arrayBuffer.pipe(
				Effect.map((buffer) => new Uint8Array(buffer)),
				Effect.option
			);

			if (Option.isNone(rawBytes)) {
				return refused(400, "Could not read upload body");
			}

			if (rawBytes.value.byteLength > MAX_UPLOAD_ENVELOPE) {
				return refused(413, `Upload exceeds ${MAX_IMPORT_BYTES} byte limit`);
			}

			const decoded = decodeUtf8(rawBytes.value);

			if (Option.isNone(decoded)) {
				return refused(400, "Upload must be valid UTF-8 text");
			}

			const stageRequest = parseStageRequest(request, reader, decoded.value);

			if (Option.isNone(stageRequest)) {
				return refused(400, "Invalid import payload");
			}

			return yield* press.stage(stageRequest.value).pipe(
				Effect.map((staged) => respond(200, staged)),
				Effect.catchTags({
					ImportStageRejected: ({ status, error }) =>
						Effect.succeed(refused(status, error)),
					ImportStageUnavailable: () =>
						Effect.succeed(refused(502, "The press is unavailable right now")),
				})
			);
		});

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

			return yield* serveFileAt(
				`${root}/.private/copies/${reader}/${work.value}/${file}`,
				file,
				"private, no-cache"
			);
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
	static readonly layer = Layer.effect(this, this.make);
}
