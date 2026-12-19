import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import type { ReaderId } from "@prosody/domain/Reader.id";
import { Clock, Effect, Option } from "effect";

import { forgetLastRoom, savedLastRoom } from "./Appearance.ts";
import {
	ACTIVE_READER_KEY,
	APP_CACHE,
	isPrivateCache,
	privateCacheOwner,
	speechCacheOwner,
} from "./OnDevice.ts";

export const AUTH_STORAGE_SIGNAL = "prosody:auth-signal";

type WorkerSignal = "prosody:clear-private" | `prosody:reader:${string}`;

const postToWorker = (message: WorkerSignal): Effect.Effect<void> =>
	Effect.try({
		try: () => {
			if (
				"navigator" in globalThis &&
				"serviceWorker" in navigator &&
				navigator.serviceWorker.controller !== null
			) {
				navigator.serviceWorker.controller.postMessage(message, []);
			}
		},
		catch: () => "unavailable",
	}).pipe(Effect.ignore);

const persistWorkerReader = (reader: string | null): Effect.Effect<void> =>
	Effect.tryPromise({
		try: async () => {
			if (!("caches" in globalThis)) {
				return;
			}

			const cache = await caches.open(APP_CACHE);

			if (reader === null || reader === "") {
				await cache.delete(ACTIVE_READER_KEY);

				return;
			}

			await cache.put(
				ACTIVE_READER_KEY,
				new Response(reader, { headers: { "content-type": "text/plain" } })
			);
		},
		catch: () => "unavailable",
	}).pipe(Effect.ignore);

export const notifyAuthChange = (
	kind: "signedOut" | "changedReader",
	reader: string | null
): Effect.Effect<void> =>
	Clock.currentTimeMillis.pipe(
		Effect.flatMap((at) =>
			Effect.try({
				try: () => {
					if ("localStorage" in globalThis) {
						localStorage.setItem(
							AUTH_STORAGE_SIGNAL,
							`${kind}:${reader ?? ""}:${at}`
						);
					}
				},
				catch: () => "unavailable",
			})
		),
		Effect.ignore
	);

export const syncWorkerReader = (
	reader: Option.Option<ReaderId>
): Effect.Effect<void> => {
	const value = Option.getOrNull(reader);

	return persistWorkerReader(value).pipe(
		Effect.andThen(postToWorker(`prosody:reader:${value ?? ""}`))
	);
};

export const clearPrivateDeviceData = (
	keepReader?: ReaderId
): Effect.Effect<void> =>
	Effect.gen(function* () {
		yield* persistWorkerReader(keepReader ?? null);

		const names = yield* Effect.tryPromise({
			try: async () => await caches.keys(),
			catch: () => "unavailable",
		}).pipe(Effect.orElseSucceed((): Array<string> => []));

		for (const name of names) {
			if (!isPrivateCache(name)) {
				continue;
			}

			const owner = privateCacheOwner(name) ?? speechCacheOwner(name);

			if (
				keepReader === undefined ||
				owner === undefined ||
				owner.reader !== keepReader
			) {
				yield* Effect.tryPromise({
					try: async () => await caches.delete(name),
					catch: () => "unavailable",
				}).pipe(Effect.ignore);
			}
		}

		const lastRoom = yield* savedLastRoom;

		if (Option.isSome(lastRoom) && isPersonalWork(lastRoom.value)) {
			yield* forgetLastRoom;
		}

		yield* postToWorker(
			keepReader === undefined
				? "prosody:clear-private"
				: `prosody:reader:${keepReader}`
		);
	});
