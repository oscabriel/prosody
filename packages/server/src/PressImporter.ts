import { Importer } from "@prosody/domain/Import/Importer.external";
import { StagedImport } from "@prosody/domain/Import/ImportMeta";
import type { StageImportRequest } from "@prosody/domain/Import/ImportMeta";
import type { ReaderId } from "@prosody/domain/Reader.id";
import { Context, Effect, Layer, Option, Queue, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { AuthStore } from "./AuthStore.ts";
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

export const CLEANUP_EVERY = "1 minute";

export const RECLAIM_TIMEOUT = "2 minutes";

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

export class ReaderNotReclaimed extends Schema.TaggedError<ReaderNotReclaimed>()(
	"ReaderNotReclaimed",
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
		readonly reclaimReader: (
			reader: ReaderId
		) => Effect.Effect<void, ReaderNotReclaimed>;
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
				const { status } = yield* client.execute(
					HttpClientRequest.delete(
						`http://${PRESS_ALIAS}:3000/imports/reader/${encodeURIComponent(reader)}`
					)
				);

				if (status !== 204) {
					return yield* new ReaderNotReclaimed({
						reason: `press answered ${status}`,
					});
				}

				return yield* Effect.void;
			},
			Effect.catchTag("HttpClientError", ({ message }) =>
				Effect.fail(new ReaderNotReclaimed({ reason: message }))
			),
			Effect.timeoutOrElse({
				duration: RECLAIM_TIMEOUT,
				orElse: () =>
					Effect.fail(
						new ReaderNotReclaimed({ reason: "press did not answer in time" })
					),
			}),
			Effect.provideService(FetchHttpClient.RequestInit, { keepalive: false })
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
		readonly wake: Effect.Effect<void>;
		readonly round: Effect.Effect<void>;
	}
>()("@prosody/server/ReaderCleanup", {
	make: Effect.gen(function* () {
		const store = yield* AuthStore;
		const press = yield* PressImportClient;
		const wakes = yield* Queue.sliding<"wake">(1);

		const clear = Effect.fn("ReaderCleanup.clear")(
			function* (reader: ReaderId) {
				yield* press.reclaimReader(reader);
				yield* store.finishCleanup(reader);
			},
			Effect.catchCause((cause) =>
				Effect.logWarning("a removed reader's files are not cleared yet", cause)
			)
		);

		const clearPending = store.pendingCleanups.pipe(
			Effect.flatMap(Effect.forEach(clear, { discard: true })),
			Effect.catchCause((cause) =>
				Effect.logWarning("could not look for removed readers", cause)
			),
			Effect.withSpan("ReaderCleanup.clearPending")
		);

		const round = clearPending.pipe(
			Effect.andThen(Effect.timeoutOption(Queue.take(wakes), CLEANUP_EVERY)),
			Effect.asVoid,
			Effect.withSpan("ReaderCleanup.round")
		);

		const wake = Queue.offer(wakes, "wake").pipe(
			Effect.asVoid,
			Effect.withSpan("ReaderCleanup.wake")
		);

		return { wake, round };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
