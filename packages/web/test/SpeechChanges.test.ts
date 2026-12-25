import { assert, describe, it } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { ReaderId } from "@prosody/domain/Reader.id";
import { SpeechVersion } from "@prosody/domain/Reading/Speech";
import type { SpeechStatus } from "@prosody/domain/Reading/Speech";
import { Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import { ACTIVE_READER_KEY, APP_CACHE } from "../src/OnDevice.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import { AskSpeech, RemoveSpeech } from "../src/RoomSpeech.ts";
import { SpeechApi } from "../src/SpeechApi.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";
import { ADA, BEA } from "./Readers.ts";

const BOOK = WorkId.make("w-0123456789ab");

const none: SpeechStatus = {
	state: "none",
	done: 0,
	total: 0,
	version: null,
	reason: null,
};

const queued: SpeechStatus = { ...none, state: "queued" };

const ready: SpeechStatus = {
	...none,
	state: "ready",
	version: SpeechVersion.make("1111111111111111"),
};

const device = Effect.acquireRelease(
	Effect.promise(async () => {
		const { restore, storage } = installMemoryCaches();
		const app = await storage.open(APP_CACHE);

		const signIn = (reader: ReaderId) =>
			Effect.promise(async () => {
				await app.put(ACTIVE_READER_KEY, new Response(reader));
			});

		const signOut = Effect.promise(async () => {
			await app.delete(ACTIVE_READER_KEY);
		});

		return { restore, signIn, signOut };
	}),
	({ restore }) => Effect.sync(restore)
);

const hostWith = (answer: SpeechStatus) => {
	const calls: Array<string> = [];

	const answered = (call: string, status: SpeechStatus) =>
		Effect.sync(() => {
			calls.push(call);

			return status;
		}).pipe(Effect.tap(() => Effect.sleep("10 seconds")));

	const serve = Effect.provideService(SpeechApi, {
		status: () => Effect.succeed(none),
		ask: () => answered("ask", answer),
		remove: () => answered("remove", none),
		text: () => Effect.die("No text is read here."),
		timeline: () => Effect.succeed([]),
		plan: () => Effect.die("No plan is read here."),
		passage: () => Effect.die("No passage is read here."),
	});

	return { calls, serve };
};

const ask = (reader: ReaderId) =>
	AskSpeech.make({
		work: BOOK,
		turn: 1,
		reader: Option.some(reader),
		from: Option.none(),
	}).effect;

const remove = (reader: ReaderId) =>
	RemoveSpeech.make({ work: BOOK, turn: 2, reader: Option.some(reader) })
		.effect;

const passTime = TestClock.adjust("10 seconds").pipe(
	Effect.repeat({ times: 3 })
);

describe("a request that waits across an account change", () => {
	it.effect("goes ahead for the reader who made it", () =>
		Effect.gen(function* () {
			const { signIn } = yield* device;
			const { calls, serve } = hostWith(queued);

			yield* signIn(ADA);
			yield* Effect.forkChild(serve(ask(ADA)), { startImmediately: true });
			yield* Effect.forkChild(serve(remove(ADA)), { startImmediately: true });
			yield* Effect.forkChild(serve(ask(ADA)), { startImmediately: true });
			yield* passTime;

			assert.deepStrictEqual(calls, ["ask", "remove", "ask"]);
		})
	);

	it.effect.each(["another reader", "nobody"] as const)(
		"neither removes nor asks once %s is signed in",
		(who) =>
			Effect.gen(function* () {
				const { signIn, signOut } = yield* device;
				const { calls, serve } = hostWith(queued);

				yield* signIn(ADA);
				yield* Effect.forkChild(serve(ask(ADA)), { startImmediately: true });

				const removing = yield* Effect.forkChild(serve(remove(ADA)), {
					startImmediately: true,
				});

				const asking = yield* Effect.forkChild(serve(ask(ADA)), {
					startImmediately: true,
				});

				yield* who === "nobody" ? signOut : signIn(BEA);
				yield* passTime;

				assert.deepStrictEqual(calls, ["ask"]);
				assert.isTrue(
					RoomMessage.guards.MissedSpeech(yield* Fiber.join(removing))
				);
				assert.isTrue(
					RoomMessage.guards.MissedSpeech(yield* Fiber.join(asking))
				);
			})
	);

	it.effect("never answers the next reader with the last one's voice", () =>
		Effect.gen(function* () {
			const { signIn } = yield* device;
			const { calls, serve } = hostWith(ready);

			yield* signIn(ADA);
			yield* Effect.forkChild(serve(ask(ADA)), { startImmediately: true });
			yield* signIn(BEA);

			const removing = yield* Effect.forkChild(serve(remove(BEA)), {
				startImmediately: true,
			});

			yield* passTime;

			assert.deepStrictEqual(calls, ["ask", "remove"]);
			assert.deepStrictEqual(
				yield* Fiber.join(removing),
				RoomMessage.ReceivedSpeech({ work: BOOK, turn: 2, status: none })
			);
		})
	);

	it.effect("drops a ready answer that arrives after the change", () =>
		Effect.gen(function* () {
			const { signIn } = yield* device;
			const { calls, serve } = hostWith(ready);

			yield* signIn(ADA);
			yield* Effect.forkChild(serve(ask(ADA)), { startImmediately: true });

			const removing = yield* Effect.forkChild(serve(remove(ADA)), {
				startImmediately: true,
			});

			yield* signIn(BEA);
			yield* passTime;

			assert.deepStrictEqual(calls, ["ask"]);
			assert.isTrue(
				RoomMessage.guards.MissedSpeech(yield* Fiber.join(removing))
			);
		})
	);
});
