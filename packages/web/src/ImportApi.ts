import { ImportFormat, ImportKind } from "@prosody/domain/Import/Import.id";
import {
	ImportDisplayMeta,
	StagedImport,
} from "@prosody/domain/Import/ImportMeta";
import { Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpClient, HttpClientRequest } from "effect/http";
import { Command } from "effect/ui";

import { HubMessage } from "./HubContract.ts";

export const UploadImportInput = Schema.Struct({
	format: ImportFormat,
	kind: ImportKind,
	text: Schema.String,
	title: Schema.NullOr(Schema.String),
	byline: Schema.NullOr(Schema.String),
	language: Schema.NullOr(Schema.String),
	source: Schema.NullOr(Schema.String),
	retryKey: Schema.String,
});

export type UploadImportInput = typeof UploadImportInput.Type;

export const UploadPdfInput = Schema.Struct({
	file: Schema.instanceOf(File),
	title: Schema.String,
	byline: Schema.String,
	retryKey: Schema.String,
});

export type UploadPdfInput = typeof UploadPdfInput.Type;

export const CaptureArticleInput = Schema.Struct({
	url: Schema.String,
	retryKey: Schema.String,
});

export type CaptureArticleInput = typeof CaptureArticleInput.Type;

export const ImportMetaResponse = Schema.Struct({
	items: Schema.Record(Schema.String, ImportDisplayMeta),
});

export type ImportMetaMap = Readonly<Record<string, ImportDisplayMeta>>;

const ErrorResponse = Schema.Struct({ error: Schema.String });

const ErrorResponseJson = Schema.fromJsonString(ErrorResponse);

const StagedImportJson = Schema.fromJsonString(StagedImport);

const ImportMetaResponseJson = Schema.fromJsonString(ImportMetaResponse);

const UPLOAD_TIMEOUT = Duration.seconds(30);

const CAPTURE_TIMEOUT = Duration.seconds(60);

const PDF_TIMEOUT = Duration.minutes(5);

const OFFLINE_MESSAGE =
	"Could not reach Prosody. Check your connection and try again.";

export class ImportApiError extends Schema.TaggedError<ImportApiError>()(
	"ImportApiError",
	{ reason: Schema.String, status: Schema.Int }
) {}

export class ImportApi extends Context.Service<
	ImportApi,
	{
		readonly upload: (
			input: UploadImportInput
		) => Effect.Effect<StagedImport, ImportApiError>;
		readonly uploadPdf: (
			input: UploadPdfInput
		) => Effect.Effect<StagedImport, ImportApiError>;
		readonly capture: (
			input: CaptureArticleInput
		) => Effect.Effect<StagedImport, ImportApiError>;
		readonly metadata: Effect.Effect<ImportMetaMap, ImportApiError>;
	}
>()("prosody/ImportApi", {
	make: Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;

		const staging = Effect.fnUntraced(function* (
			request: HttpClientRequest.HttpClientRequest,
			timeout: Duration.Duration
		) {
			const response = yield* client.execute(request).pipe(
				Effect.timeout(timeout),
				Effect.tapError(Effect.logError),
				Effect.mapError(
					() =>
						new ImportApiError({
							reason: OFFLINE_MESSAGE,
							status: 0,
						})
				)
			);

			const text = yield* response.text.pipe(
				Effect.mapError(
					(failed) =>
						new ImportApiError({
							reason: String(failed),
							status: response.status,
						})
				)
			);

			if (response.status >= 200 && response.status < 300) {
				return yield* Schema.decodeEffect(StagedImportJson)(text).pipe(
					Effect.mapError(
						(failed) =>
							new ImportApiError({
								reason: failed.message,
								status: response.status,
							})
					)
				);
			}

			const parsed = Schema.decodeOption(ErrorResponseJson)(text);

			return yield* new ImportApiError({
				status: response.status,
				reason: Option.match(parsed, {
					onNone: () => `Upload answered ${response.status}`,
					onSome: (body) => body.error,
				}),
			});
		});

		const upload = Effect.fn("ImportApi.upload")((input: UploadImportInput) =>
			staging(
				HttpClientRequest.post("/imports/upload").pipe(
					HttpClientRequest.setHeader("idempotency-key", input.retryKey),
					HttpClientRequest.bodyJsonUnsafe(input)
				),
				UPLOAD_TIMEOUT
			)
		);

		const uploadPdf = Effect.fn("ImportApi.uploadPdf")(
			({ file, title, byline, retryKey }: UploadPdfInput) =>
				Effect.tryPromise({
					try: async () => new Uint8Array(await file.arrayBuffer()),
					catch: () =>
						new ImportApiError({
							reason: "Could not read the selected file",
							status: 0,
						}),
				}).pipe(
					Effect.flatMap((bytes) =>
						staging(
							HttpClientRequest.post("/imports/pdf").pipe(
								HttpClientRequest.setHeaders({
									"idempotency-key": retryKey,
									"x-prosody-title": encodeURIComponent(title),
									"x-prosody-byline": encodeURIComponent(byline),
								}),
								HttpClientRequest.bodyUint8Array(bytes, "application/pdf")
							),
							PDF_TIMEOUT
						)
					)
				)
		);

		const capture = Effect.fn("ImportApi.capture")(
			(input: CaptureArticleInput) =>
				staging(
					HttpClientRequest.post("/imports/article").pipe(
						HttpClientRequest.bodyJsonUnsafe(input)
					),
					CAPTURE_TIMEOUT
				)
		);

		const metadata = Effect.gen(function* () {
			const response = yield* client
				.execute(HttpClientRequest.get("/imports/meta"))
				.pipe(
					Effect.timeout(UPLOAD_TIMEOUT),
					Effect.tapError(Effect.logError),
					Effect.mapError(
						() =>
							new ImportApiError({
								reason: OFFLINE_MESSAGE,
								status: 0,
							})
					)
				);

			if (response.status < 200 || response.status >= 300) {
				return yield* new ImportApiError({
					reason: `Import metadata answered ${response.status}`,
					status: response.status,
				});
			}

			const text = yield* response.text.pipe(
				Effect.mapError(
					(failed) =>
						new ImportApiError({
							reason: String(failed),
							status: response.status,
						})
				)
			);

			const parsed = yield* Schema.decodeEffect(ImportMetaResponseJson)(
				text
			).pipe(
				Effect.mapError(
					(failed) =>
						new ImportApiError({
							reason: failed.message,
							status: response.status,
						})
				)
			);

			return parsed.items;
		}).pipe(Effect.withSpan("ImportApi.metadata"));

		return { upload, uploadPdf, capture, metadata };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export class StageImport extends Command.Service<StageImport>()("StageImport", {
	args: UploadImportInput.fields,
	success: StagedImport,
	error: ImportApiError,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* ImportApi;

			return (input) => api.upload(input);
		})
	);
}

export class StagePdf extends Command.Service<StagePdf>()("StagePdf", {
	args: UploadPdfInput.fields,
	success: StagedImport,
	error: ImportApiError,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* ImportApi;

			return (input) => api.uploadPdf(input);
		})
	);
}

export class StageArticle extends Command.Service<StageArticle>()(
	"StageArticle",
	{
		args: CaptureArticleInput.fields,
		success: StagedImport,
		error: ImportApiError,
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* ImportApi;

			return (input) => api.capture(input);
		})
	);
}

export class FetchImportMeta extends Command.Service<FetchImportMeta>()(
	"FetchImportMeta",
	{
		success: HubMessage,
		mode: "switch",
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* ImportApi;

			return () =>
				api.metadata.pipe(
					Effect.match({
						onSuccess: (items) => HubMessage.ReceivedImportMeta({ items }),
						onFailure: ({ reason }) => HubMessage.FailedImportMeta({ reason }),
					})
				);
		})
	);
}

export class AllocateRetryKey extends Command.Service<AllocateRetryKey>()(
	"AllocateRetryKey",
	{
		success: Schema.String,
		mode: "switch",
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const random = yield* SecureRandom.SecureRandom;

			return () => random.uuidV4();
		})
	).pipe(Layer.provide(SecureRandom.layerWebCrypto));
}

export const ImportCommands = Layer.mergeAll(
	AllocateRetryKey.layer,
	StageImport.layer,
	StagePdf.layer,
	StageArticle.layer,
	FetchImportMeta.layer
);
