import { assert, describe, it, vi } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { SpeechVersion } from "@prosody/domain/Reading/Speech";
import type { SpeechStatus } from "@prosody/domain/Reading/Speech";
import { Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import { SpeechApi } from "../src/SpeechApi.ts";

const ESSAY = WorkId.make("w-p0123456789ab");

const reader = Option.some(ReaderId.make("u-alice"));

const FIRST = SpeechVersion.make("1111111111111111");

const answering = (answer: () => Response | Promise<Response>) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const asked: Array<string> = [];
			const signals: Array<AbortSignal> = [];

			vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
				asked.push(`${init.method} ${url}`);

				if (init.method !== "GET") {
					assert.strictEqual(
						new Headers(init.headers).get("x-prosody-reader"),
						"u-alice"
					);
				}

				if (init.signal instanceof AbortSignal) {
					signals.push(init.signal);
				}

				return await answer();
			});

			return { asked, signals };
		}),
		() =>
			Effect.sync(() => {
				vi.unstubAllGlobals();
			})
	);

const running: SpeechStatus = {
	state: "running",
	done: 1,
	total: 4,
	version: null,
	reason: null,
};

describe("asking the server about narration", () => {
	it.effect("reads, asks for and removes it at one address", () =>
		Effect.gen(function* () {
			const { asked } = yield* answering(() => Response.json(running));
			const api = yield* SpeechApi;

			assert.deepStrictEqual(yield* api.status(ESSAY), running);
			yield* api.ask(ESSAY, reader);
			yield* api.remove(ESSAY, reader);
			assert.deepStrictEqual(asked, [
				`GET /speech/${ESSAY}`,
				`POST /speech/${ESSAY}`,
				`DELETE /speech/${ESSAY}`,
			]);
		})
	);

	it.effect("reads the timeline of one version", () =>
		Effect.gen(function* () {
			const { asked } = yield* answering(() =>
				Response.json([
					{ sentence: "ch1.xhtml#ps-1", state: "aligned", start: 0, end: 2 },
				])
			);

			const api = yield* SpeechApi;

			assert.lengthOf(yield* api.timeline(ESSAY, FIRST), 1);
			assert.deepStrictEqual(asked, [
				`GET /speech/${ESSAY}/${FIRST}/timeline.json`,
			]);
		})
	);

	it.effect("tells a refusal from an outage", () =>
		Effect.gen(function* () {
			const replies = [
				Response.json({ error: "the queue is full" }, { status: 429 }),
				Response.json({ error: "Narration is off." }, { status: 503 }),
				new Response("<html>", { status: 502 }),
				new Response("{}", { status: 200 }),
			];

			yield* answering(() => replies.shift() ?? Response.error());
			const api = yield* SpeechApi;
			const ask = Effect.flip(api.ask(ESSAY, reader));

			assert.deepInclude(yield* ask, {
				isRefused: true,
				reason: "The queue is full.",
			});
			assert.deepInclude(yield* ask, {
				isRefused: false,
				reason: "Narration is off.",
			});
			assert.deepInclude(yield* ask, {
				isRefused: false,
				reason: "Prosody answered 502.",
			});
			assert.isFalse((yield* ask).isRefused);
		})
	);

	it.effect("gives up after thirty seconds and drops the request", () =>
		Effect.gen(function* () {
			const { signals } = yield* answering(
				async () => await Promise.withResolvers<Response>().promise
			);

			const api = yield* SpeechApi;
			const asking = yield* Effect.forkChild(Effect.flip(api.status(ESSAY)));

			yield* TestClock.adjust("30 seconds");

			assert.isFalse((yield* Fiber.join(asking)).isRefused);
			assert.deepStrictEqual(
				signals.map(({ aborted }) => aborted),
				[true]
			);
		})
	);
});
