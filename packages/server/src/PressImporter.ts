import { Importer } from "@prosody/domain/Import/Importer.external";
import { StagedImport } from "@prosody/domain/Import/ImportMeta";
import type { StageImportRequest } from "@prosody/domain/Import/ImportMeta";
import type { ReaderId } from "@prosody/domain/Reader.id";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { PRESS_ALIAS } from "./Front.ts";

export const PressImporter = Importer.toLayer(
	Effect.gen(function* () {
		const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);

		return {
			prepare: (request) =>
				client
					.execute(
						HttpClientRequest.post(
							`http://${PRESS_ALIAS}:3000/imports/prepare`
						).pipe(HttpClientRequest.bodyJsonUnsafe(request))
					)
					.pipe(Effect.asVoid, Effect.orDie),
			reclaim: (request) =>
				client
					.execute(
						HttpClientRequest.post(
							`http://${PRESS_ALIAS}:3000/imports/reclaim`
						).pipe(HttpClientRequest.bodyJsonUnsafe(request))
					)
					.pipe(Effect.asVoid, Effect.orDie),
		};
	})
).pipe(Layer.provide(FetchHttpClient.layer));

const StageErrorBody = Schema.Struct({ error: Schema.String });

const StageErrorJson = Schema.fromJsonString(StageErrorBody);

const StagedImportJson = Schema.fromJsonString(StagedImport);

export class ImportStageRejected extends Schema.TaggedError<ImportStageRejected>()(
	"ImportStageRejected",
	{ status: Schema.Int, error: Schema.String }
) {}

export class ImportStageUnavailable extends Schema.TaggedError<ImportStageUnavailable>()(
	"ImportStageUnavailable",
	{ reason: Schema.String }
) {}

export class PressImportClient extends Context.Service<
	PressImportClient,
	{
		readonly stage: (
			request: StageImportRequest
		) => Effect.Effect<
			StagedImport,
			ImportStageRejected | ImportStageUnavailable
		>;
		readonly reclaimReader: (reader: ReaderId) => Effect.Effect<void>;
	}
>()("@prosody/server/PressImportClient", {
	make: Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;

		const stage = Effect.fn("PressImportClient.stage")(function* (
			request: StageImportRequest
		) {
			const response = yield* client
				.execute(
					HttpClientRequest.post(
						`http://${PRESS_ALIAS}:3000/imports/stage`
					).pipe(HttpClientRequest.bodyJsonUnsafe(request))
				)
				.pipe(
					Effect.mapError(
						(failed) => new ImportStageUnavailable({ reason: String(failed) })
					)
				);

			const text = yield* response.text.pipe(
				Effect.mapError(
					(failed) => new ImportStageUnavailable({ reason: String(failed) })
				)
			);

			if (response.status >= 200 && response.status < 300) {
				return yield* Schema.decodeEffect(StagedImportJson)(text).pipe(
					Effect.mapError(
						(failed) => new ImportStageUnavailable({ reason: failed.message })
					)
				);
			}

			if (response.status >= 400 && response.status < 500) {
				const parsed = Schema.decodeOption(StageErrorJson)(text);

				return yield* new ImportStageRejected({
					status: response.status,
					error: Option.match(parsed, {
						onNone: () => "Could not save this import",
						onSome: (body) => body.error,
					}),
				});
			}

			if (response.status === 507) {
				const parsed = Schema.decodeOption(StageErrorJson)(text);

				return yield* new ImportStageRejected({
					status: 507,
					error: Option.match(parsed, {
						onNone: () => "Private storage limit reached",
						onSome: (body) => body.error,
					}),
				});
			}

			return yield* new ImportStageUnavailable({
				reason: `press answered ${response.status}`,
			});
		});

		const reclaimReader = Effect.fn("PressImportClient.reclaimReader")(
			function* (reader: ReaderId) {
				yield* client
					.execute(
						HttpClientRequest.delete(
							`http://${PRESS_ALIAS}:3000/imports/reader/${encodeURIComponent(reader)}`
						)
					)
					.pipe(Effect.asVoid, Effect.catchCause(Effect.logWarning));
			}
		);

		return { stage, reclaimReader };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(FetchHttpClient.layer)
	);
}

export class ReaderCleanup extends Context.Service<
	ReaderCleanup,
	{
		readonly reclaimReader: (reader: ReaderId) => Effect.Effect<void>;
	}
>()("@prosody/server/ReaderCleanup", {
	make: Effect.gen(function* () {
		const press = yield* PressImportClient;

		return { reclaimReader: press.reclaimReader };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);

	static readonly noop = Layer.succeed(this, {
		reclaimReader: () => Effect.void,
	});
}
