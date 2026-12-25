import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import { Effect, Option, Schema, Stream } from "effect";
import { Command, Component } from "effect/ui";

import { doing, lostConnection } from "./Connection.ts";
import type { HubNext } from "./Connection.ts";
import { copyUrl, isUnsyncedPair, kindOf } from "./Copy.ts";
import {
	isStandalone,
	mayClearAfterAsking,
	reasonOf,
	roomLeft,
} from "./DeviceStorage.ts";
import { HubMessage } from "./HubContract.ts";
import type { HubModel } from "./HubContract.ts";
import { dropSpeech } from "./KeptSpeech.ts";
import { assetUrlsOf } from "./KeptText.ts";
import { CopyAsked, DeviceCopy } from "./Model.ts";
import type { Copying, DeviceCopies } from "./Model.ts";
import {
	cacheFor,
	freshUrl,
	isPrivateWorkId,
	markerOf,
	PIECE,
	pieceOf,
	privateCacheOwner,
	recordOf,
	sizeIn,
	speechCacheOwner,
	workOfCache,
} from "./OnDevice.ts";
import { clearPrivateDeviceData, syncWorkerReader } from "./PrivateDevice.ts";
import { readerIn } from "./Readers.ts";
import { RoomMessage } from "./RoomContract.ts";
import { download, downloadPart, Interrupted } from "./Transfer.ts";
import type { Unexpected } from "./Transfer.ts";

const AT_ONCE = 6;

const MOST_DROPS = 5;

class CopyFailed extends Schema.TaggedError<CopyFailed>()("CopyFailed", {
	reason: Schema.String,
}) {}

const attempt = <A>(run: () => Promise<A>) =>
	Effect.tryPromise({
		try: run,
		catch: (cause) => new CopyFailed({ reason: reasonOf(cause) }),
	});

const answering =
	(what: string) =>
	<A>(
		answer: Effect.Effect<A, Interrupted | Unexpected>
	): Effect.Effect<A, Interrupted | CopyFailed> =>
		Effect.catchTag(answer, "Unexpected", ({ status }) =>
			Effect.fail(new CopyFailed({ reason: `${what} answered ${status}` }))
		);

const RecordJson = Schema.fromJsonString(DeviceCopy);

const ContentsJson = Schema.fromJsonString(Contents);

const MarkerJson = Schema.fromJsonString(CopyAsked);

const noteInCache = (cacheName: string, key: string) =>
	attempt(async () => {
		const cache = await caches.open(cacheName);
		const note = await cache.match(key);

		return note === undefined ? undefined : await note.text();
	}).pipe(Effect.map(Option.fromUndefinedOr));

const recordInCache = (cacheName: string, key: string) =>
	Effect.map(
		noteInCache(cacheName, key),
		Option.flatMap((json) => Schema.decodeOption(RecordJson)(json))
	);

export const AskToStay = Command.make("AskToStay", {}, () =>
	Effect.gen(function* () {
		if (!isStandalone()) {
			return Component.noop;
		}

		return HubMessage.LearnedStorage({ mayClear: yield* mayClearAfterAsking });
	})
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

export const unfinishedCopyFor = (
	reader: Option.Option<ReaderId>
): Effect.Effect<Option.Option<CopyAsked>> =>
	Effect.gen(function* () {
		for (const name of yield* attempt(async () => await caches.keys())) {
			const owned = privateCacheOwner(name);
			const work = workOfCache(name) ?? owned?.work;

			if (
				work === undefined ||
				(owned !== undefined && !Option.contains(reader, owned.reader))
			) {
				continue;
			}

			const marker = Option.flatMap(
				yield* noteInCache(name, markerOf(work, owned?.reader)),
				(json) => Schema.decodeOption(MarkerJson)(json)
			);

			const record = yield* noteInCache(name, recordOf(work, owned?.reader));

			if (Option.isSome(marker) && Option.isNone(record)) {
				return marker;
			}
		}

		return Option.none<CopyAsked>();
	}).pipe(Effect.orElseSucceed(() => Option.none<CopyAsked>()));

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

const keepFile = (cache: Cache, url: string) =>
	Effect.gen(function* () {
		const { blob, headers } = yield* download(freshUrl(url), 200).pipe(
			answering("part of it")
		);

		yield* attempt(async () => {
			await cache.put(
				url,
				new Response(blob, {
					headers: {
						"content-type": headers.get("content-type") ?? blob.type,
					},
				})
			);
		});
	});

const keepFiles = (cache: Cache, urls: ReadonlyArray<string>) =>
	Effect.forEach(urls, (url) => keepFile(cache, url), {
		concurrency: AT_ONCE,
		discard: true,
	});

const readKept = (cache: Cache, url: string) =>
	attempt(async () => {
		const response = await cache.match(url);

		return (await response?.text()) ?? "";
	});

const keepText = (cache: Cache, work: string) =>
	Effect.gen(function* () {
		const contentsUrl = copyUrl(work, "contents.json");

		const listing = yield* download(freshUrl(contentsUrl), 200).pipe(
			answering("its contents")
		);

		const json = yield* attempt(async () => await listing.blob.text());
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

		const { assets, cover, sections: listed } = contents.value;
		const originals = contents.value.originals ?? [];
		const pictures = [...contents.value.pictures, ...originals];

		const timeline =
			kindOf(contents.value) === "synced"
				? [copyUrl(work, "timeline.json")]
				: [];

		const covers = cover === null ? [] : [copyUrl(work, cover)];

		const sections = listed.map((section) =>
			copyUrl(work, `text/${section.path}`)
		);

		yield* keepFiles(cache, [...timeline, ...covers, ...sections]);

		yield* Effect.forEach(
			pictures.map((picture) => copyUrl(work, `pictures/${picture}`)),
			(picture) =>
				Effect.flatMap(
					attempt(async () => await cache.match(picture)),
					(kept) =>
						kept === undefined ? keepFile(cache, picture) : Effect.void
				),
			{ concurrency: AT_ONCE, discard: true }
		);

		const texts =
			assets.length > 0
				? []
				: yield* Effect.forEach(
						sections,
						(url) =>
							Effect.map(readKept(cache, url), (xhtml) => ({ url, xhtml })),
						{ concurrency: 1 }
					);

		yield* keepFiles(cache, assetUrlsOf(work, contents.value, texts));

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

interface Recording {
	readonly size: number;
	readonly etag: string | null;
}

const recordingIn = (headers: Headers): Recording => ({
	size: Number(headers.get("content-range")?.split("/")[1]),
	etag: headers.get("etag"),
});

const isSameRecording = (one: Recording, other: Recording): boolean =>
	one.size === other.size &&
	(one.etag === null || other.etag === null || one.etag === other.etag);

const recordingAt = (audio: string) =>
	downloadPart(audio, 0, 0).pipe(
		answering("the audio"),
		Effect.map(({ headers }) => recordingIn(headers)),
		Effect.filterOrFail(
			({ size }) => Number.isFinite(size),
			() => new CopyFailed({ reason: "the audio did not say how long it is" })
		)
	);

const audioUrlOf = (work: string, audio: string): string =>
	copyUrl(work, `audio/${encodeURIComponent(audio)}`);

const audioSize = (
	work: string,
	audio: string
): Effect.Effect<Option.Option<number>> =>
	recordingAt(audioUrlOf(work, audio)).pipe(
		Effect.map(({ size }) => size),
		Effect.option
	);

export const MeasureCopy = Command.make(
	"MeasureCopy",
	{ args: { work: WorkId, audio: Schema.String } },
	({ work, audio }) =>
		Effect.map(
			audioSize(work, audio),
			Option.match({
				onNone: () => Component.noop,
				onSome: (bytes) => RoomMessage.MeasuredCopy({ work, bytes }),
			})
		)
);

const lengthOf = (index: number, size: number): number =>
	Math.min(size, (index + 1) * PIECE) - index * PIECE;

const isPieceOf = async (
	cache: Cache,
	request: Request,
	audio: string,
	recording: Recording
): Promise<boolean> => {
	const kept = await cache.match(request);

	return (
		new URL(request.url).pathname === audio &&
		kept !== undefined &&
		isSameRecording(recordingIn(kept.headers), recording)
	);
};

const dropOtherPieces = (cache: Cache, audio: string, recording: Recording) =>
	attempt(async () => {
		const requests = await cache.keys();

		const sizes = await Promise.all(
			requests.map(async (request) => {
				const piece = new URL(request.url).searchParams.get("piece");

				if (piece === null) {
					return 0;
				}

				if (await isPieceOf(cache, request, audio, recording)) {
					return lengthOf(Number(piece), recording.size);
				}

				await cache.delete(request);

				return 0;
			})
		);

		return sizes.reduce((sum, size) => sum + size, 0);
	});

const ensureRoom = (needed: number) =>
	Effect.flatMap(
		roomLeft,
		Option.match({
			onNone: () => Effect.void,
			onSome: (left) =>
				left < needed
					? Effect.fail(
							new CopyFailed({
								reason: `the download needs ${sizeIn(needed)} and this browser has ${sizeIn(left)} left`,
							})
						)
					: Effect.void,
		})
	);

const pieceAt = (audio: string, index: number, recording: Recording) =>
	Effect.gen(function* () {
		const from = index * PIECE;
		const length = lengthOf(index, recording.size);

		const { blob, headers } = yield* downloadPart(
			audio,
			from,
			from + length - 1
		).pipe(answering("the audio"));

		if (!isSameRecording(recordingIn(headers), recording)) {
			return yield* new CopyFailed({
				reason: "the host replaced its audio meanwhile",
			});
		}

		if (blob.size !== length) {
			return yield* new Interrupted();
		}

		return new Response(blob, { headers });
	});

const keepPiece = (
	cache: Cache,
	audio: string,
	index: number,
	recording: Recording
) =>
	Effect.gen(function* () {
		const key = pieceOf(audio, index);
		const kept = yield* attempt(async () => await cache.match(key));

		if (kept === undefined) {
			const piece = yield* pieceAt(audio, index, recording);

			yield* attempt(async () => {
				await cache.put(key, piece);
			});
		}
	});

const mark = (cache: Cache, asked: CopyAsked, reader?: ReaderId) =>
	attempt(async () => {
		await cache.put(markerOf(asked.work, reader), Response.json(asked));
	});

const unmark = (work: WorkId, reader?: ReaderId) =>
	attempt(async () => {
		const name = cacheFor(work, reader);

		if (await caches.has(name)) {
			const cache = await caches.open(name);

			await cache.delete(markerOf(work, reader));
		}
	}).pipe(Effect.ignore);

export const ForgetKeeping = Command.make(
	"ForgetKeeping",
	{ args: { work: WorkId, reader: Schema.NullOr(ReaderId) } },
	({ work, reader }) =>
		unmark(work, reader ?? undefined).pipe(Effect.as(Component.noop))
);

const keepAudio = (cache: Cache, work: WorkId, audio: string) =>
	Effect.gen(function* () {
		const recording = yield* recordingAt(audio);
		const { size } = recording;
		const held = yield* dropOtherPieces(cache, audio, recording);

		yield* ensureRoom(size - held);

		const pieces = Stream.range(0, Math.ceil(size / PIECE) - 1).pipe(
			Stream.mapEffect((index) =>
				keepPiece(cache, audio, index, recording).pipe(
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

		return { size, pieces };
	});

export const keepCopy = (
	asked: CopyAsked,
	reader?: ReaderId
): Stream.Stream<HubMessage> => {
	const { work, title, author } = asked;

	const keeping = Effect.gen(function* () {
		if (isPersonalWork(work) && reader === undefined) {
			return yield* new CopyFailed({
				reason: "sign in to keep a personal import on this device",
			});
		}

		const cache = yield* attempt(
			async () => await caches.open(cacheFor(work, reader))
		);

		yield* mark(cache, asked, reader);

		const contents = yield* keepText(cache, work);

		const record = (bytes: number) => {
			const copy = { title, author, bytes };

			return attempt(async () => {
				await cache.put(recordOf(work, reader), Response.json(copy));
			}).pipe(
				Effect.andThen(unmark(work, reader)),
				Effect.as(HubMessage.KeptCopy({ work, copy }))
			);
		};

		if (contents.audio === null) {
			return Stream.fromEffect(Effect.flatMap(keptSize(cache), record));
		}

		const { pieces, size } = yield* keepAudio(
			cache,
			work,
			audioUrlOf(work, contents.audio)
		);

		return Stream.concat(pieces, Stream.fromEffect(record(size)));
	});

	const learning = Effect.map(mayClearAfterAsking, (mayClear) =>
		HubMessage.LearnedStorage({ mayClear })
	);

	return Stream.merge(
		Stream.fromEffect(learning),
		Stream.unwrap(keeping).pipe(
			Stream.catchTags({
				CopyFailed: ({ reason }) =>
					Stream.fromEffect(
						Effect.as(
							unmark(work, reader),
							HubMessage.FailedCopy({ work, reason })
						)
					),
				Interrupted: () => Stream.succeed(HubMessage.InterruptedCopy({ work })),
			})
		)
	);
};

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

export const copyingOf = (asked: CopyAsked): Copying => ({
	...asked,
	done: 0,
	of: 0,
	drops: 0,
	problem: null,
});

export const startCopy = (model: HubModel, asked: CopyAsked): HubModel =>
	Option.exists(model.copying, ({ problem }) => problem === null)
		? model
		: { ...model, copying: Option.some(copyingOf(asked)) };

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

export const copiedPart = (
	model: HubModel,
	work: string,
	done: number,
	of: number
): HubModel =>
	changeCopying(model, work, (copying) => {
		const isFurther = copying.of !== of || done > copying.done;

		return isFurther ? { ...copying, done, of, drops: 0 } : copying;
	});

export const interruptedCopy = (model: HubModel, work: string): HubNext =>
	lostConnection(
		changeCopying(model, work, (copying) =>
			copying.drops + 1 < MOST_DROPS
				? { ...copying, drops: copying.drops + 1 }
				: { ...copying, problem: "the connection keeps dropping" }
		)
	);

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
