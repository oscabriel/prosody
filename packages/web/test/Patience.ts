import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

const settling = TestClock.withLive(Effect.sleep("1 millis"));

export const patiently = <A, E, R>(
	waiting: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
	Effect.gen(function* () {
		const fiber = yield* Effect.forkChild(waiting);

		while (fiber.pollUnsafe() === undefined) {
			yield* settling;
			yield* TestClock.adjust("1 second");
		}

		return yield* Fiber.join(fiber);
	});
