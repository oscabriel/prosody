import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import { Effect, Option, Schema, Stream } from "effect";
import { Command, Component } from "effect/ui";

import { doing } from "./Connection.ts";
import type { HubNext } from "./Connection.ts";
import { copyUrl, isUnsyncedPair, kindOf } from "./Copy.ts";
import { HubMessage } from "./HubContract.ts";
import type { HubModel } from "./HubContract.ts";
import { dropSpeech } from "./KeptSpeech.ts";
import { assetUrlsOf } from "./KeptText.ts";
import { DeviceCopy } from "./Model.ts";
import type { Copying, DeviceCopies } from "./Model.ts";
import {
	cacheFor,
	isPrivateWorkId,
	PIECE,
	pieceOf,
	privateCacheOwner,
	recordOf,
	speechCacheOwner,
	workOfCache,
} from "./OnDevice.ts";
import { clearPrivateDeviceData, syncWorkerReader } from "./PrivateDevice.ts";
import { readerIn } from "./Readers.ts";

class CopyFailed extends Schema.TaggedError<CopyFailed>()("CopyFailed", {
	reason: Schema.String,
}) {}

const attempt = <A>(run: () => Promise<A>) =>
	Effect.tryPromise({
		try: run,
		catch: (cause) =>
			new CopyFailed({
				reason: cause instanceof Error ? cause.message : String(cause),
			}),
	});

const RecordJson = Schema.fromJsonString(DeviceCopy);

const ContentsJson = Schema.fromJsonString(Contents);

const recordInCache = (cacheName: string, key: string) =>
	attempt(async () => {
		const cache = await caches.open(cacheName);
		const record = await cache.match(key);

		return record === undefined ? undefined : await record.text();
	}).pipe(
		Effect.map((json) =>
			Option.flatMap(Option.fromUndefinedOr(json), (text) =>
				Schema.decodeOption(RecordJson)(text)
			)
		)
	);

export const savedCopiesFor = (
	reader: Option.Option<ReaderId>
): Effect.Effect<DeviceCopies> =>
	Effect.gen(function* () {
		const names = yield* attempt(async () => await caches.keys());
		const copies: Record<string, DeviceCopy> = {};

		for (const name of names) {
			const sharedWork = workOfCache(name);

			if (sharedWork !== undefined) {
				const record = yield* recordInCache(name, recordOf(sharedWork));

				if (Option.isSome(record)) {
					copies[sharedWork] = record.value;
				}

				continue;
			}

			const owned = privateCacheOwner(name);

			if (
				owned !== undefined &&
				Option.isSome(reader) &&
				owned.reader === reader.value
			) {
				const record = yield* recordInCache(
					name,
					recordOf(owned.work, owned.reader)
				);

				if (Option.isSome(record)) {
					copies[owned.work] = record.value;
				}
			}
		}

		return copies satisfies DeviceCopies;
	}).pipe(Effect.orElseSucceed((): DeviceCopies => ({})));

export const savedCopies: Effect.Effect<DeviceCopies> = savedCopiesFor(
	Option.none()
);

export const SyncWorkerReader = Command.make(
	"SyncWorkerReader",
	{ args: { reader: Schema.Option(ReaderId) } },
	({ reader }) => syncWorkerReader(reader).pipe(Effect.as(Component.noop))
);

export const ClearPrivateData = Command.make(
	"ClearPrivateData",
	{ args: { keepReader: Schema.Option(ReaderId) } },
	({ keepReader }) =>
		clearPrivateDeviceData(Option.getOrUndefined(keepReader)).pipe(
			Effect.as(Component.noop)
		)
);

const keepText = (cache: Cache, work: string) =>
	Effect.gen(function* () {
		const contentsUrl = copyUrl(work, "contents.json");

		const json = yield* attempt(async () => {
			const response = await fetch(contentsUrl);

			if (!response.ok) {
				throw new Error(`its contents answered ${response.status}`);
			}

			return await response.text();
		});

		const contents = Schema.decodeOption(ContentsJson)(json);

		if (Option.isNone(contents)) {
			return yield* new CopyFailed({
				reason: "its contents could not be read",
			});
		}

		if (isUnsyncedPair(contents.value)) {
			return yield* new CopyFailed({
				reason: "it is still syncing",
			});
		}

		yield* attempt(async () => {
			await cache.put(
				contentsUrl,
				new Response(json, { headers: { "content-type": "application/json" } })
			);
		});

		const { cover, sections: listed, pictures } = contents.value;

		const timeline =
			kindOf(contents.value) === "synced"
				? [copyUrl(work, "timeline.json")]
				: [];

		const covers = cover === null ? [] : [copyUrl(work, cover)];

		const sections = listed.map((section) =>
			copyUrl(work, `text/${section.path}`)
		);

		const printed = pictures.map((picture) =>
			copyUrl(work, `pictures/${picture}`)
		);

		yield* attempt(async () => {
			await cache.addAll([...timeline, ...covers, ...sections]);
		});

		yield* Effect.forEach(
			printed,
			(picture) =>
				attempt(async () => {
					if ((await cache.match(picture)) === undefined) {
						await cache.add(picture);
					}
				}),
			{ concurrency: 6 }
		);

		const texts =
			contents.value.assets.length > 0
				? []
				: yield* Effect.forEach(
						sections,
						(url) =>
							attempt(async () => {
								const response = await cache.match(url);

								return { url, xhtml: (await response?.text()) ?? "" };
							}),
						{ concurrency: 1 }
					);

		const files = assetUrlsOf(work, contents.value, texts);

		yield* attempt(async () => {
			await cache.addAll([...files]);
		});

		return contents.value;
	});

const keptSize = (cache: Cache) =>
	attempt(async () => {
		const responses = await cache.matchAll();

		const blobs = await Promise.all(
			responses.map(async (response) => await response.blob())
		);

		return blobs.reduce((sum, blob) => sum + blob.size, 0);
	});

const audioSize = (audio: string) =>
	attempt(async () => {
		const response = await fetch(audio, { headers: { range: "bytes=0-0" } });
		const size = Number(response.headers.get("content-range")?.split("/")[1]);

		if (response.status !== 206 || !Number.isFinite(size)) {
			throw new Error(`the audio answered ${response.status}`);
		}

		return size;
	});

const keepPiece = (cache: Cache, audio: string, index: number, size: number) =>
	attempt(async () => {
		const key = pieceOf(audio, index);

		if ((await cache.match(key)) !== undefined) {
			return;
		}

		const from = index * PIECE;
		const to = Math.min(size, from + PIECE) - 1;

		const response = await fetch(audio, {
			headers: { range: `bytes=${from}-${to}` },
		});

		if (response.status !== 206) {
			throw new Error(`the audio answered ${response.status}`);
		}

		await cache.put(
			key,
			new Response(await response.blob(), { headers: response.headers })
		);
	});

export const keepCopy = (
	work: WorkId,
	title: string,
	author: string,
	reader?: ReaderId
): Stream.Stream<HubMessage> =>
	Stream.unwrap(
		Effect.gen(function* () {
			if (isPersonalWork(work) && reader === undefined) {
				return yield* new CopyFailed({
					reason: "sign in to keep a personal import on this device",
				});
			}

			const cache = yield* attempt(
				async () => await caches.open(cacheFor(work, reader))
			);

			yield* attempt(async () => await navigator.storage.persist());

			const contents = yield* keepText(cache, work);

			const record = (bytes: number) => {
				const copy = { title, author, bytes };

				return attempt(async () => {
					await cache.put(recordOf(work, reader), Response.json(copy));
				}).pipe(Effect.as(HubMessage.KeptCopy({ work, copy })));
			};

			if (contents.audio === null) {
				return Stream.fromEffect(record(yield* keptSize(cache)));
			}

			const audio = copyUrl(
				work,
				`audio/${encodeURIComponent(contents.audio)}`
			);

			const size = yield* audioSize(audio);

			const pieces = Stream.range(0, Math.ceil(size / PIECE) - 1).pipe(
				Stream.mapEffect((index) =>
					keepPiece(cache, audio, index, size).pipe(
						Effect.as(
							HubMessage.CopiedPart({
								work,
								done: Math.min(size, (index + 1) * PIECE),
								of: size,
							})
						)
					)
				)
			);

			return Stream.concat(pieces, Stream.fromEffect(record(size)));
		})
	).pipe(
		Stream.catchTag("CopyFailed", ({ reason }) =>
			Stream.succeed(HubMessage.FailedCopy({ work, reason }))
		)
	);

const dropDeviceCopy = (work: WorkId, reader: ReaderId | null) =>
	Effect.all(
		[
			attempt(
				async () => await caches.delete(cacheFor(work, reader ?? undefined))
			).pipe(Effect.ignore),
			reader === null ? Effect.void : dropSpeech(reader, work),
		],
		{ concurrency: 2, discard: true }
	);

export const RemoveCopy = Command.make(
	"RemoveCopy",
	{ args: { work: WorkId, reader: Schema.NullOr(ReaderId) } },
	({ work, reader }) =>
		dropDeviceCopy(work, reader).pipe(
			Effect.as(HubMessage.RemovedCopy({ work }))
		)
);

export const prunePrivateCopies = (
	reader: ReaderId,
	works: ReadonlyArray<string>
) =>
	attempt(async () => {
		const names = await caches.keys();
		const present = new Set(works);
		await Promise.all(
			names
				.filter((name) => {
					const owner = privateCacheOwner(name) ?? speechCacheOwner(name);

					return (
						owner?.reader === reader &&
						isPrivateWorkId(owner.work) &&
						!present.has(owner.work)
					);
				})
				.map(async (name) => await caches.delete(name))
		);
	}).pipe(Effect.ignore);

export const PrunePrivateCopies = Command.make(
	"PrunePrivateCopies",
	{ args: { reader: ReaderId, works: Schema.Array(Schema.String) } },
	({ reader, works }) =>
		prunePrivateCopies(reader, works).pipe(Effect.as(Component.noop))
);

export const DropCopy = Command.make(
	"DropCopy",
	{ args: { work: WorkId, reader: Schema.NullOr(ReaderId) } },
	({ work, reader }) =>
		dropDeviceCopy(work, reader).pipe(Effect.as(Component.noop))
);

export interface CopyAsked {
	readonly work: WorkId;
	readonly title: string;
	readonly author: string;
}

export const startCopy = (model: HubModel, asked: CopyAsked): HubModel =>
	Option.exists(model.copying, ({ problem }) => problem === null)
		? model
		: {
				...model,
				copying: Option.some({
					work: asked.work,
					title: asked.title,
					author: asked.author,
					done: 0,
					of: 0,
					problem: null,
				}),
			};

export const changeCopying = (
	model: HubModel,
	work: string,
	change: (copying: Copying) => Copying
): HubModel => ({
	...model,
	copying: Option.map(model.copying, (copying) =>
		copying.work === work ? change(copying) : copying
	),
});

export const keptCopy = (
	model: HubModel,
	work: string,
	copy: DeviceCopy
): HubModel => ({
	...model,
	copies: { ...model.copies, [work]: copy },
	copying: Option.filter(model.copying, (active) => active.work !== work),
});

export const removeCopy = (model: HubModel, work: WorkId): HubNext =>
	doing(
		{
			...model,
			copying: Option.filter(model.copying, (copying) => copying.work !== work),
		},
		RemoveCopy.make({
			work,
			reader: Option.getOrNull(readerIn(model)),
		})
	);

export const withoutCopy = (model: HubModel, work: string): HubModel => ({
	...model,
	copies: Object.fromEntries(
		Object.entries(model.copies).filter(([id]) => id !== work)
	),
});

export const withoutPrivateCopies = (copies: DeviceCopies): DeviceCopies =>
	Object.fromEntries(
		Object.entries(copies).filter(([id]) => !isPersonalWork(id))
	);
