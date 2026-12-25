import { assert, describe, it, vi } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Effect, Fiber, Option } from "effect";

import { copyUrl } from "../src/Copy.ts";
import {
	DropCopy,
	prunePrivateCopies,
	RemoveCopy,
	savedCopiesFor,
} from "../src/DeviceCopies.ts";
import {
	dropSpeech,
	KeepInterrupted,
	keepSpeech,
	keptSpeechVersion,
} from "../src/KeptSpeech.ts";
import {
	ACTIVE_READER_KEY,
	APP_CACHE,
	cacheFor,
	cacheOf,
	freshUrl,
	PIECE,
	pieceOf,
	privateCacheOf,
	speechCacheOf,
	speechFileUrl,
	speechUrl,
} from "../src/OnDevice.ts";
import { clearPrivateDeviceData } from "../src/PrivateDevice.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";
import { patiently } from "./Patience.ts";

const ADA = ReaderId.make("u-ada");

const BEA = ReaderId.make("u-bea");

const BOOK = WorkId.make("w-0123456789ab");

const ESSAY = WorkId.make("w-p0123456789ab");

const NOTE = WorkId.make("w-pba9876543210");

const FIRST = "1111111111111111";

const SECOND = "2222222222222222";

const TIMELINE = "[]";

const SIZE = PIECE + 5;

const AUDIO = new Blob([new Uint8Array(SIZE).fill(7)]);

type Answer = (
	path: string,
	range: string | null
) => Response | null | Promise<Response | null>;

const asUsual: Answer = () => null;

const statusOf = (version: string, state = "ready") =>
	Response.json({ state, done: 1, total: 1, version, reason: null });

interface TextFile {
	readonly url: string;
	readonly body: string;
}

const textOf = (
	work: string,
	words: string,
	audio: string | null = null
): ReadonlyArray<TextFile> => [
	{ url: copyUrl(work, "text/images/one.png"), body: `${words} picture` },
	{ url: copyUrl(work, "text/ch1.xhtml"), body: words },
	{
		url: copyUrl(work, "contents.json"),
		body: JSON.stringify({
			audio,
			pages: [{ path: "ch1.xhtml", title: words, sentences: 1 }],
			assets: ["images/one.png"],
		}),
	},
];

const bodiesOf = (words: string) => textOf(BOOK, words).map(({ body }) => body);

const audioAnswer = (range: string | null): Response => {
	const [from = 0, to = 0] = (range ?? "")
		.replace("bytes=", "")
		.split("-")
		.map(Number);

	const last = Math.min(to, SIZE - 1);

	return new Response(AUDIO.slice(from, last + 1), {
		status: 206,
		headers: {
			"content-range": `bytes ${from}-${last}/${SIZE}`,
			"content-type": "audio/mp4",
		},
	});
};

const device = Effect.acquireRelease(
	Effect.gen(function* () {
		const { restore, storage } = installMemoryCaches();
		const asked: Array<string> = [];
		let version = FIRST;
		let words = "Old";
		let audio: string | null = null;
		let special: Answer = asUsual;

		vi.stubGlobal(
			"fetch",
			async (path: string, init?: RequestInit): Promise<Response> => {
				const range = new Headers(init?.headers).get("range");

				asked.push(range === null ? path : `${path} ${range}`);

				const answer = await special(path, range);
				const url = path.replace("?fresh", "");

				if (answer !== null) {
					return answer;
				}

				if (path.endsWith("/voice.m4a")) {
					return audioAnswer(range);
				}

				if (!url.startsWith("/speech/")) {
					const work = url.split("/")[2] ?? "";

					const file = textOf(work, words, audio).find(
						(each) => each.url === url
					)?.body;

					return new Response(file, { status: file === undefined ? 404 : 200 });
				}

				return path.endsWith("/timeline.json")
					? new Response(TIMELINE)
					: statusOf(version);
			}
		);

		const signIn = (reader: ReaderId) =>
			Effect.promise(async () => {
				const app = await storage.open(APP_CACHE);

				await app.put(ACTIVE_READER_KEY, new Response(reader));
			});

		yield* signIn(ADA);

		const keepText = (reader: ReaderId, work: WorkId, kept = "Old") =>
			Effect.promise(async () => {
				const cache = await storage.open(cacheFor(work, reader));

				await Promise.all(
					textOf(work, kept).map(async ({ url, body }) => {
						await cache.put(url, new Response(body));
					})
				);
			});

		const keptText = (reader: ReaderId, work: WorkId) =>
			Effect.promise(
				async () =>
					await Promise.all(
						textOf(work, "").map(async ({ url }) => {
							const kept = await storage.match(url, {
								cacheName: cacheFor(work, reader),
							});

							return await kept?.text();
						})
					)
			);

		return {
			asked,
			keepText,
			keptText,
			rewrite: (next: string, recording: string | null = null) => {
				words = next;
				audio = recording;
			},
			restore,
			signIn,
			storage,
			names: Effect.promise(async () => await storage.keys()),
			publish: (next: string) => {
				version = next;
			},
			answer: (next: Answer) => {
				special = next;
			},
		};
	}),
	({ restore }) =>
		Effect.sync(() => {
			vi.unstubAllGlobals();
			restore();
		})
);

const failureOf = (reader: ReaderId, work: WorkId, version: string) =>
	keepSpeech(reader, work, version).pipe(
		Effect.catchTag("KeepInterrupted", () => Effect.die("interrupted")),
		Effect.flip
	);

const pausedSecondPiece = () => {
	const reached = Promise.withResolvers<null>();
	const release = Promise.withResolvers<null>();

	const answer: Answer = async (_path, range) => {
		if (range?.startsWith(`bytes=${PIECE}-`) !== true) {
			return null;
		}

		reached.resolve(null);

		await release.promise;

		return audioAnswer(range);
	};

	return {
		answer,
		reached: Effect.promise(async () => await reached.promise),
		release: Effect.sync(() => {
			release.resolve(null);
		}),
	};
};

describe("speech kept on this device", () => {
	it.effect("keeps every piece and marks the version complete last", () =>
		Effect.gen(function* () {
			const { answer, asked, keepText, storage } = yield* device;

			yield* keepText(ADA, BOOK);

			const cacheName = speechCacheOf(ADA, BOOK, FIRST);
			const paused = pausedSecondPiece();

			answer(paused.answer);
			const keeping = yield* Effect.forkChild(keepSpeech(ADA, BOOK, FIRST));
			yield* paused.reached;

			assert.isNull(yield* keptSpeechVersion(ADA, BOOK));
			yield* paused.release;
			assert.strictEqual(yield* Fiber.join(keeping), SIZE + TIMELINE.length);
			assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), FIRST);
			assert.isNull(yield* keptSpeechVersion(BEA, BOOK));

			const last = yield* Effect.promise(
				async () =>
					await storage.match(
						pieceOf(speechFileUrl(BOOK, FIRST, "voice.m4a"), 1),
						{ cacheName }
					)
			);

			assert.strictEqual(
				last?.headers.get("content-range"),
				`bytes ${PIECE}-${SIZE - 1}/${SIZE}`
			);
			assert.deepStrictEqual(yield* savedCopiesFor(Option.some(ADA)), {});

			const before = asked.length;

			assert.strictEqual(
				yield* keepSpeech(ADA, BOOK, FIRST),
				SIZE + TIMELINE.length
			);
			assert.strictEqual(asked.length, before);
		})
	);

	it.effect("resumes an interrupted download from the pieces it has", () =>
		Effect.gen(function* () {
			const { answer, asked, keepText } = yield* device;

			yield* keepText(ADA, BOOK);

			const reached = Promise.withResolvers<null>();
			const stopped = Promise.withResolvers<null>();
			const fetchAnswer = globalThis.fetch;

			vi.stubGlobal(
				"fetch",
				async (path: string, init?: RequestInit): Promise<Response> => {
					const range = new Headers(init?.headers).get("range");

					if (range?.startsWith(`bytes=${PIECE}-`) !== true) {
						return await fetchAnswer(path, init);
					}

					const aborted = Promise.withResolvers<Response>();

					init?.signal?.addEventListener("abort", () => {
						stopped.resolve(null);
						aborted.reject(new Error("aborted"));
					});
					reached.resolve(null);

					return await aborted.promise;
				}
			);

			const keeping = yield* Effect.forkChild(keepSpeech(ADA, BOOK, FIRST));

			yield* Effect.promise(async () => await reached.promise);
			yield* Fiber.interrupt(keeping);
			yield* Effect.promise(async () => await stopped.promise);
			assert.isNull(yield* keptSpeechVersion(ADA, BOOK));

			vi.stubGlobal("fetch", fetchAnswer);
			answer(asUsual);
			asked.length = 0;
			yield* keepSpeech(ADA, BOOK, FIRST);
			assert.deepStrictEqual(asked, [
				freshUrl(speechUrl(BOOK)),
				`${speechFileUrl(BOOK, FIRST, "voice.m4a")} bytes=${PIECE}-${2 * PIECE - 1}`,
				freshUrl(copyUrl(BOOK, "contents.json")),
				freshUrl(copyUrl(BOOK, "text/ch1.xhtml")),
				freshUrl(speechUrl(BOOK)),
			]);
		})
	);

	it.effect("replaces the older version only once the newer is complete", () =>
		Effect.gen(function* () {
			const { answer, keepText, names, publish } = yield* device;

			yield* keepText(ADA, BOOK);
			yield* keepSpeech(ADA, BOOK, FIRST);
			publish(SECOND);
			answer((_path, range) => {
				if (range === null) {
					return null;
				}

				throw new Error("offline");
			});

			const dropped = yield* patiently(
				Effect.flip(keepSpeech(ADA, BOOK, SECOND))
			);

			assert.deepStrictEqual(dropped, new KeepInterrupted({ held: 1 }));
			assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), FIRST);

			answer(asUsual);
			yield* keepSpeech(ADA, BOOK, SECOND);
			assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), SECOND);
			assert.deepStrictEqual(yield* names, [
				APP_CACHE,
				cacheOf(BOOK),
				speechCacheOf(ADA, BOOK, SECOND),
			]);
		})
	);

	it.effect("leaves nothing behind when the host refuses", () =>
		Effect.gen(function* () {
			const { answer, keepText, names, publish } = yield* device;
			const textCache = privateCacheOf(ADA, ESSAY);

			yield* keepText(ADA, ESSAY);

			for (const status of [401, 403, 404]) {
				answer((_path, range) =>
					range === null ? null : new Response(null, { status })
				);

				const failure = yield* failureOf(ADA, ESSAY, FIRST);

				assert.strictEqual(failure.reason, `its audio answered ${status}`);
				assert.deepStrictEqual(yield* names, [APP_CACHE, textCache]);
			}

			publish(SECOND);
			yield* failureOf(ADA, ESSAY, FIRST);
			answer(() => statusOf(FIRST, "running"));
			yield* failureOf(ADA, ESSAY, FIRST);
			yield* Effect.flip(keepSpeech(ADA, ESSAY, "../other"));
			yield* Effect.flip(keepSpeech(BEA, ESSAY, FIRST));
			assert.deepStrictEqual(yield* names, [APP_CACHE, textCache]);
		})
	);

	it.effect("refuses audio shorter than its range", () =>
		Effect.gen(function* () {
			const { answer, keepText } = yield* device;

			yield* keepText(ADA, BOOK);
			answer((_path, range) =>
				range === null
					? null
					: new Response("short", {
							status: 206,
							headers: {
								"content-range": `bytes 0-${PIECE - 1}/${SIZE}`,
							},
						})
			);

			const failure = yield* failureOf(ADA, BOOK, FIRST);

			assert.strictEqual(failure.reason, "its audio arrived incomplete");
			assert.isNull(yield* keptSpeechVersion(ADA, BOOK));
		})
	);

	it.effect.each([
		{ name: "its copy is removed", clear: dropSpeech(ADA, ESSAY) },
		{ name: "its import is pruned", clear: prunePrivateCopies(ADA, []) },
		{ name: "its reader signs out", clear: clearPrivateDeviceData() },
		{ name: "another reader signs in", clear: clearPrivateDeviceData(BEA) },
	])("cannot finish a download in flight once $name", ({ clear }) =>
		Effect.gen(function* () {
			const { answer, keepText, names } = yield* device;

			yield* keepText(ADA, ESSAY);

			const paused = pausedSecondPiece();

			answer(paused.answer);
			const keeping = yield* Effect.forkChild(keepSpeech(ADA, ESSAY, FIRST));
			yield* paused.reached;
			yield* clear;
			yield* paused.release;
			yield* Effect.flip(Fiber.join(keeping));
			assert.isFalse((yield* names).includes(speechCacheOf(ADA, ESSAY, FIRST)));
			assert.isNull(yield* keptSpeechVersion(ADA, ESSAY));
		})
	);

	describe("the text it reads", () => {
		const OLD = bodiesOf("Old");

		const NEW = bodiesOf("New");

		const replaced = Effect.gen(function* () {
			const held = yield* device;

			yield* held.keepText(ADA, BOOK);
			yield* keepSpeech(ADA, BOOK, FIRST);
			held.rewrite("New");
			held.publish(SECOND);

			return held;
		});

		it.effect("is brought up to date with the new voice", () =>
			Effect.gen(function* () {
				const { keptText } = yield* replaced;

				yield* keepSpeech(ADA, BOOK, SECOND);
				assert.deepStrictEqual(yield* keptText(ADA, BOOK), NEW);
				assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), SECOND);
			})
		);

		it.effect("is read past the copy on this device", () =>
			Effect.gen(function* () {
				const { asked } = yield* replaced;

				asked.length = 0;
				yield* keepSpeech(ADA, BOOK, SECOND);

				const texts = asked.filter((url) => url.startsWith("/copies/"));

				assert.isNotEmpty(texts);
				assert.isTrue(texts.every((url) => url.endsWith("?fresh")));
			})
		);

		it.effect.each([
			{ name: "its contents", file: "contents.json" },
			{ name: "a section", file: "ch1.xhtml" },
			{ name: "a picture", file: "one.png" },
		])(
			"stays with the old voice when $name cannot be fetched, then retries",
			({ file }) =>
				Effect.gen(function* () {
					const { answer, keptText } = yield* replaced;

					answer((path) =>
						path.includes(file) ? new Response(null, { status: 410 }) : null
					);

					const failure = yield* failureOf(ADA, BOOK, SECOND);

					assert.strictEqual(failure.reason, "its text answered 410");
					assert.deepStrictEqual(yield* keptText(ADA, BOOK), OLD);
					assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), FIRST);

					answer(asUsual);
					yield* keepSpeech(ADA, BOOK, SECOND);
					assert.deepStrictEqual(yield* keptText(ADA, BOOK), NEW);
					assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), SECOND);
				})
		);

		it.effect("is left alone when it changes again during the download", () =>
			Effect.gen(function* () {
				const { answer, keptText, publish, rewrite } = yield* replaced;

				answer((path) => {
					if (path.includes("one.png")) {
						rewrite("Newer");
						publish("3333333333333333");
					}

					return null;
				});

				const failure = yield* failureOf(ADA, BOOK, SECOND);

				assert.strictEqual(
					failure.reason,
					"this version of its voice is not ready"
				);
				assert.deepStrictEqual(yield* keptText(ADA, BOOK), OLD);
				assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), FIRST);
			})
		);

		it.effect("goes back to what it was when the device is full", () =>
			Effect.gen(function* () {
				const { keptText, storage } = yield* replaced;
				const open = storage.open.bind(storage);
				let isFull = true;

				storage.open = async (name) => {
					const cache = await open(name);
					const put = cache.put.bind(cache);

					cache.put = async (request, response) => {
						const body = await response.clone().text();

						if (isFull && body.startsWith("{") && body.includes("New")) {
							throw new Error("the device is full");
						}

						await put(request, response);
					};

					return cache;
				};

				const failure = yield* failureOf(ADA, BOOK, SECOND);

				assert.strictEqual(failure.reason, "the device is full");
				assert.deepStrictEqual(yield* keptText(ADA, BOOK), OLD);
				assert.isNull(yield* keptSpeechVersion(ADA, BOOK));

				isFull = false;
				yield* keepSpeech(ADA, BOOK, SECOND);
				assert.deepStrictEqual(yield* keptText(ADA, BOOK), NEW);
				assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), SECOND);
			})
		);

		it.effect("is not swapped for a text that has an audiobook", () =>
			Effect.gen(function* () {
				const { keptText, rewrite } = yield* replaced;

				rewrite("New", "book.m4b");

				const failure = yield* failureOf(ADA, BOOK, SECOND);

				assert.strictEqual(failure.reason, "it has a published audiobook now");
				assert.deepStrictEqual(yield* keptText(ADA, BOOK), OLD);
				assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), FIRST);
			})
		);

		it.effect("must be on this device first", () =>
			Effect.gen(function* () {
				const { names } = yield* device;
				const failure = yield* failureOf(ADA, BOOK, FIRST);

				assert.strictEqual(failure.reason, "its text is not on this device");
				assert.isFalse((yield* names).includes(cacheOf(BOOK)));
				assert.isNull(yield* keptSpeechVersion(ADA, BOOK));
			})
		);
	});

	it.effect("cleans up by reader and import and leaves shared copies", () =>
		Effect.gen(function* () {
			const { keepText, names, signIn } = yield* device;

			yield* keepText(ADA, BOOK);
			yield* keepText(ADA, ESSAY);
			yield* keepText(ADA, NOTE);
			yield* keepText(BEA, ESSAY);
			yield* keepSpeech(ADA, BOOK, FIRST);
			yield* keepSpeech(ADA, ESSAY, FIRST);
			yield* keepSpeech(ADA, NOTE, FIRST);
			yield* signIn(BEA);
			yield* keepSpeech(BEA, ESSAY, FIRST);
			yield* prunePrivateCopies(ADA, [NOTE]);
			assert.deepStrictEqual(yield* names, [
				APP_CACHE,
				cacheOf(BOOK),
				privateCacheOf(ADA, NOTE),
				privateCacheOf(BEA, ESSAY),
				speechCacheOf(ADA, BOOK, FIRST),
				speechCacheOf(ADA, NOTE, FIRST),
				speechCacheOf(BEA, ESSAY, FIRST),
			]);

			yield* dropSpeech(ADA, NOTE);
			assert.isNull(yield* keptSpeechVersion(ADA, NOTE));
			assert.strictEqual(yield* keptSpeechVersion(ADA, BOOK), FIRST);

			yield* clearPrivateDeviceData(BEA);
			assert.deepStrictEqual(yield* names, [
				APP_CACHE,
				cacheOf(BOOK),
				privateCacheOf(BEA, ESSAY),
				speechCacheOf(BEA, ESSAY, FIRST),
			]);

			yield* clearPrivateDeviceData();
			assert.deepStrictEqual(yield* names, [APP_CACHE, cacheOf(BOOK)]);
		})
	);

	it.effect("goes with the copy it reads", () =>
		Effect.gen(function* () {
			const { keepText, names } = yield* device;

			yield* keepText(ADA, BOOK);
			yield* keepText(ADA, ESSAY);
			yield* keepSpeech(ADA, BOOK, FIRST);
			yield* keepSpeech(ADA, ESSAY, FIRST);
			yield* RemoveCopy.make({ work: BOOK, reader: ADA }).effect;
			assert.deepStrictEqual(yield* names, [
				APP_CACHE,
				privateCacheOf(ADA, ESSAY),
				speechCacheOf(ADA, ESSAY, FIRST),
			]);
			yield* DropCopy.make({ work: ESSAY, reader: ADA }).effect;
			assert.deepStrictEqual(yield* names, [APP_CACHE]);
		})
	);
});
