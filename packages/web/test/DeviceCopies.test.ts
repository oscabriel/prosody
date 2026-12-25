import { assert, describe, it, vi } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Effect, Option, Stream } from "effect";

import { copyUrl } from "../src/Copy.ts";
import {
	keepCopy,
	MeasureCopy,
	savedCopiesFor,
	unfinishedCopyFor,
} from "../src/DeviceCopies.ts";
import { hubInit, hubSubscriptions, hubUpdate } from "../src/Hub.ts";
import { HubMessage } from "../src/HubContract.ts";
import type { HubModel } from "../src/HubContract.ts";
import { cacheOf, markerOf, PIECE, pieceOf, sizeIn } from "../src/OnDevice.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import { ALICE, flagsAs, hubModelAs, routeAt } from "./Fixtures.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";
import { patiently } from "./Patience.ts";
import { readerBea } from "./Readers.ts";

const ASKED = {
	work: ALICE,
	title: "Alice in Wonderland",
	author: "Lewis Carroll",
};

const ESSAY = WorkId.make("w-p0123456789ab");

const SIZE = 2 * PIECE + 5;

const AUDIO = copyUrl(ALICE, "audio/book.m4b");

const GIB = 1024 ** 3;

const bytesOf = (value: number) => new Blob([new Uint8Array(SIZE).fill(value)]);

interface Host {
	audio: Blob;
	etag: string;
	failsAt: number | null;
	originals: ReadonlyArray<string>;
	status: number | null;
}

const partOf = (host: Host, range: string): Response => {
	const [from = 0, to = 0] = range.replace("bytes=", "").split("-").map(Number);
	const last = Math.min(to, SIZE - 1);

	return new Response(host.audio.slice(from, last + 1), {
		status: 206,
		headers: {
			"content-range": `bytes ${from}-${last}/${SIZE}`,
			"content-type": "audio/mp4",
			etag: host.etag,
		},
	});
};

const device = Effect.acquireRelease(
	Effect.sync(() => {
		const { restore, storage } = installMemoryCaches();
		const asked: Array<string> = [];

		const host: Host = {
			audio: bytesOf(1),
			etag: 'W/"one"',
			failsAt: null,
			originals: [],
			status: null,
		};

		vi.stubGlobal(
			"fetch",
			async (path: string, init?: RequestInit): Promise<Response> => {
				await Promise.resolve();

				const range = new Headers(init?.headers).get("range");

				if (range === null) {
					return new Response(
						path.includes("contents.json")
							? JSON.stringify({
									audio: "book.m4b",
									pages: [],
									originals: host.originals,
								})
							: "words"
					);
				}

				asked.push(range);

				if (
					host.failsAt !== null &&
					range.startsWith(`bytes=${host.failsAt * PIECE}-`) &&
					range !== "bytes=0-0"
				) {
					if (host.status !== null) {
						return new Response(null, { status: host.status });
					}

					throw new TypeError("Failed to fetch");
				}

				return partOf(host, range);
			}
		);

		return { asked, host, restore, storage };
	}),
	({ restore }) =>
		Effect.sync(() => {
			vi.unstubAllGlobals();
			restore();
		})
);

const kept = Stream.runCollect(keepCopy(ASKED)).pipe(
	Effect.map((messages) =>
		messages.filter(({ _tag }) => _tag !== "LearnedStorage")
	)
);

const tagsOf = (messages: ReadonlyArray<HubMessage>) =>
	messages.map(({ _tag }) => _tag);

const firstByteOf = (index: number) =>
	Effect.promise(async () => {
		const piece = await caches.match(pieceOf(AUDIO, index), {
			cacheName: cacheOf(ALICE),
		});

		const bytes = await piece?.arrayBuffer();

		return bytes === undefined ? undefined : new Uint8Array(bytes)[0];
	});

const isMarked = Effect.promise(
	async () =>
		(await caches.match(markerOf(ALICE), { cacheName: cacheOf(ALICE) })) !==
		undefined
);

const withStorage = (storage: Partial<StorageManager>) => {
	vi.stubGlobal("navigator", { storage });
};

const learned = Stream.runCollect(keepCopy(ASKED)).pipe(
	Effect.map((messages) =>
		messages.flatMap((one) =>
			HubMessage.guards.LearnedStorage(one) ? [one.mayClear] : []
		)
	)
);

const failureIn = (messages: ReadonlyArray<HubMessage>) =>
	messages.flatMap((one) =>
		HubMessage.guards.FailedCopy(one) ? [one.reason] : []
	);

describe("keeping a copy on this device", () => {
	it.effect("carries on after the connection drops", () =>
		Effect.gen(function* () {
			const { asked, host } = yield* device;

			host.failsAt = 1;

			const dropped = yield* patiently(kept);

			assert.deepStrictEqual(tagsOf(dropped), [
				"CopiedPart",
				"InterruptedCopy",
			]);
			assert.deepStrictEqual(yield* savedCopiesFor(Option.none()), {});
			assert.deepStrictEqual(
				yield* unfinishedCopyFor(Option.none()),
				Option.some(ASKED)
			);

			host.failsAt = null;
			asked.length = 0;

			const finished = yield* kept;

			assert.deepStrictEqual(asked, [
				"bytes=0-0",
				`bytes=${PIECE}-${2 * PIECE - 1}`,
				`bytes=${2 * PIECE}-${SIZE - 1}`,
			]);
			assert.strictEqual(finished.at(-1)?._tag, "KeptCopy");
			assert.strictEqual(
				(yield* savedCopiesFor(Option.none()))[ALICE]?.bytes,
				SIZE
			);
			assert.isFalse(yield* isMarked);
			assert.deepStrictEqual(
				yield* unfinishedCopyFor(Option.none()),
				Option.none()
			);
		})
	);

	it.effect("keeps the original pages of a PDF with its text", () =>
		Effect.gen(function* () {
			const { host } = yield* device;

			host.originals = ["page-1.jpg", "page-2.jpg"];
			yield* kept;

			const second = yield* Effect.promise(
				async () =>
					await caches.match(copyUrl(ALICE, "pictures/page-2.jpg"), {
						cacheName: cacheOf(ALICE),
					})
			);

			assert.isDefined(second);
		})
	);

	it.effect("rides out a short drop without stopping", () =>
		Effect.gen(function* () {
			const { host } = yield* device;
			const answer = globalThis.fetch;
			let drops = 2;

			vi.stubGlobal(
				"fetch",
				async (path: string, init?: RequestInit): Promise<Response> => {
					if (path.endsWith("contents.json?fresh") && drops > 0) {
						drops -= 1;
						throw new TypeError("Failed to fetch");
					}

					return await answer(path, init);
				}
			);

			assert.strictEqual((yield* patiently(kept)).at(-1)?._tag, "KeptCopy");
			assert.strictEqual(drops, 0);
			assert.isNull(host.failsAt);
		})
	);

	it.effect("starts the audio over when the host has replaced it", () =>
		Effect.gen(function* () {
			const { host } = yield* device;

			host.failsAt = 1;
			yield* patiently(kept);
			assert.strictEqual(yield* firstByteOf(0), 1);

			host.failsAt = null;
			host.audio = bytesOf(2);
			host.etag = 'W/"two"';
			yield* kept;

			assert.deepStrictEqual(
				[yield* firstByteOf(0), yield* firstByteOf(1), yield* firstByteOf(2)],
				[2, 2, 2]
			);
		})
	);

	it.effect("never mixes in audio replaced while it downloads", () =>
		Effect.gen(function* () {
			const { host } = yield* device;
			const answer = globalThis.fetch;

			vi.stubGlobal(
				"fetch",
				async (path: string, init?: RequestInit): Promise<Response> => {
					const range = new Headers(init?.headers).get("range");

					if (range?.startsWith(`bytes=${PIECE}-`) === true) {
						host.etag = 'W/"two"';
					}

					return await answer(path, init);
				}
			);

			assert.deepStrictEqual(failureIn(yield* kept), [
				"the host replaced its audio meanwhile",
			]);
			assert.isUndefined(yield* firstByteOf(1));
		})
	);

	it.effect("gives up when the host refuses, and does not resume", () =>
		Effect.gen(function* () {
			const { host } = yield* device;

			host.failsAt = 1;
			host.status = 404;

			assert.deepStrictEqual(failureIn(yield* kept), [
				"the audio answered 404",
			]);
			assert.isFalse(yield* isMarked);
		})
	);

	it.effect("says how much room it needs before downloading", () =>
		Effect.gen(function* () {
			const { asked } = yield* device;

			withStorage({
				estimate: async () =>
					await Promise.resolve({ quota: GIB, usage: GIB - 1_000_000 }),
			});

			assert.deepStrictEqual(failureIn(yield* kept), [
				`the download needs ${sizeIn(SIZE)} and this browser has ${sizeIn(1_000_000)} left`,
			]);
			assert.deepStrictEqual(asked, ["bytes=0-0"]);
		})
	);

	it.effect("counts the pieces it has towards the room it needs", () =>
		Effect.gen(function* () {
			const { host } = yield* device;

			host.failsAt = 1;
			yield* patiently(kept);
			host.failsAt = null;
			withStorage({
				estimate: async () =>
					await Promise.resolve({ quota: PIECE + 5, usage: 0 }),
			});

			assert.strictEqual((yield* kept).at(-1)?._tag, "KeptCopy");
		})
	);

	it.effect("says when the browser may clear it, and keeps it anyway", () =>
		Effect.gen(function* () {
			yield* device;

			withStorage({ persist: async () => await Promise.resolve(false) });
			assert.deepStrictEqual(yield* learned, [true]);

			withStorage({ persist: async () => await Promise.resolve(true) });
			assert.deepStrictEqual(yield* learned, [false]);

			withStorage({
				persist: async () => await Promise.reject(new Error("not here")),
			});
			assert.deepStrictEqual(yield* learned, [false]);
			assert.isDefined((yield* savedCopiesFor(Option.none()))[ALICE]);
		})
	);

	it.effect("measures the audio without downloading it", () =>
		Effect.gen(function* () {
			const { asked } = yield* device;

			const measured = yield* MeasureCopy.make({
				work: ALICE,
				audio: "book.m4b",
			}).effect;

			assert.deepStrictEqual(
				measured,
				RoomMessage.MeasuredCopy({ work: ALICE, bytes: SIZE })
			);
			assert.deepStrictEqual(asked, ["bytes=0-0"]);
		})
	);
});

const copying = {
	...ASKED,
	done: PIECE,
	of: SIZE,
	drops: 0,
	problem: null,
};

const keysOf = (model: HubModel) =>
	hubSubscriptions(model).flatMap((subscription) =>
		subscription === false ? [] : [subscription.name]
	);

const after = (model: HubModel, message: HubMessage) =>
	hubUpdate(model, message, []);

describe("a download the connection cuts short", () => {
	const busy = hubModelAs(readerBea, { copying: Option.some(copying) });
	const interrupted = HubMessage.InterruptedCopy({ work: ALICE });

	it("waits for the connection, then carries on", () => {
		assert.includeMembers(keysOf(busy), ["copying", "copyingWakeLock"]);

		const { model, commands } = after(busy, interrupted);

		assert.isFalse(model.isOnline);
		assert.deepStrictEqual(
			commands.map(({ name }) => name),
			["TryAgain"]
		);
		assert.notInclude(keysOf(model), "copying");
		assert.notInclude(keysOf(model), "copyingWakeLock");

		const back = after(model, HubMessage.WentOnline()).model;

		assert.include(keysOf(back), "copying");
		assert.strictEqual(Option.getOrThrow(back.copying).done, PIECE);
	});

	it("does not run its progress backwards", () => {
		const again = after(
			busy,
			HubMessage.CopiedPart({ work: ALICE, done: 1, of: SIZE })
		).model;

		assert.strictEqual(Option.getOrThrow(again.copying).done, PIECE);
	});

	it("gives up after five drops in a row, but not while it gets further", () => {
		const drop = (model: HubModel) => after(model, interrupted).model;
		const four = drop(drop(drop(drop(busy))));

		assert.isNull(Option.getOrThrow(four.copying).problem);
		assert.strictEqual(
			Option.getOrThrow(drop(four).copying).problem,
			"the connection keeps dropping"
		);

		const further = after(
			four,
			HubMessage.CopiedPart({ work: ALICE, done: 2 * PIECE, of: SIZE })
		).model;

		assert.isNull(Option.getOrThrow(drop(further).copying).problem);
	});

	it("picks up where it left off when Prosody opens again", () => {
		const { model } = hubInit({
			flags: flagsAs(readerBea, { unfinished: Option.some(ASKED) }),
			route: routeAt("/"),
		});

		assert.deepInclude(Option.getOrThrow(model.copying), {
			...ASKED,
			problem: null,
		});
	});

	it("is forgotten once it is stopped", () => {
		const { model, commands } = after(busy, HubMessage.StoppedCopy());

		assert.isTrue(Option.isNone(model.copying));
		assert.deepStrictEqual(
			commands.map(({ name }) => name),
			["ForgetKeeping"]
		);
	});

	it.effect("resumes a private import only for its own reader", () =>
		Effect.gen(function* () {
			const { host } = yield* device;
			const essay = { ...ASKED, work: ESSAY };

			host.failsAt = 0;
			yield* patiently(Stream.runCollect(keepCopy(essay, readerBea.id)));

			assert.deepStrictEqual(
				yield* unfinishedCopyFor(Option.some(ReaderId.make("u-carl"))),
				Option.none()
			);
			assert.deepStrictEqual(
				yield* unfinishedCopyFor(Option.some(readerBea.id)),
				Option.some(essay)
			);
		})
	);
});
