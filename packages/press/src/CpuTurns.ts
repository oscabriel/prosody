import { Context, Effect, Latch, Layer } from "effect";

export class CpuTurns extends Context.Service<
	CpuTurns,
	{
		readonly first: <A, E, R>(
			work: Effect.Effect<A, E, R>
		) => Effect.Effect<A, E, R>;
		readonly spare: <A, E, R>(
			work: Effect.Effect<A, E, R>
		) => Effect.Effect<A, E, R>;
		readonly giveWay: Effect.Effect<boolean>;
	}
>()("@prosody/press/CpuTurns", {
	make: Effect.gen(function* () {
		const clear = yield* Latch.make(true);
		const resting = yield* Latch.make(true);
		let ahead = 0;

		const arrive = Effect.sync(() => {
			ahead += 1;
			clear.closeUnsafe();
		});

		const leave = Effect.sync(() => {
			ahead -= 1;

			if (ahead === 0) {
				clear.openUnsafe();
			}
		});

		const claimed = Effect.sync(() => {
			if (ahead > 0) {
				return false;
			}

			resting.closeUnsafe();

			return true;
		});

		const takeSpare = Effect.gen(function* () {
			do {
				yield* clear.await;
			} while (!(yield* claimed));
		});

		const first = <A, E, R>(work: Effect.Effect<A, E, R>) =>
			Effect.acquireUseRelease(
				arrive,
				() => Effect.andThen(resting.await, work),
				() => leave
			).pipe(Effect.withSpan("CpuTurns.first"));

		const spare = <A, E, R>(work: Effect.Effect<A, E, R>) =>
			Effect.andThen(takeSpare, work).pipe(
				Effect.ensuring(resting.open),
				Effect.withSpan("CpuTurns.spare")
			);

		const giveWay = Effect.suspend(() =>
			ahead === 0
				? Effect.succeed(false)
				: Effect.andThen(resting.open, Effect.as(takeSpare, true))
		).pipe(Effect.withSpan("CpuTurns.giveWay"));

		return { first, spare, giveWay };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
