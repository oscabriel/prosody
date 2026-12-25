import { Effect, Schema, Stream } from "effect";

class WakeLockRefused extends Schema.TaggedError<WakeLockRefused>()(
	"WakeLockRefused",
	{}
) {}

interface Held {
	lock: WakeLockSentinel | undefined;
	released: boolean;
}

const requestLock = (lock: Held): Effect.Effect<void> =>
	Effect.tryPromise({
		try: async () => {
			if (lock.released || document.visibilityState !== "visible") {
				return;
			}

			const sentinel = await navigator.wakeLock.request("screen");

			if (lock.released) {
				await sentinel.release();
			} else {
				lock.lock = sentinel;
			}
		},
		catch: () => new WakeLockRefused(),
	}).pipe(Effect.ignore);

const releaseLock = (lock: Held): Effect.Effect<void> =>
	Effect.tryPromise({
		try: async () => {
			const sentinel = lock.lock;

			lock.released = true;
			lock.lock = undefined;
			await sentinel?.release();
		},
		catch: () => new WakeLockRefused(),
	}).pipe(Effect.ignore);

const held: Stream.Stream<never> = Stream.unwrap(
	Effect.acquireRelease(
		Effect.sync((): Held => ({ lock: undefined, released: false })).pipe(
			Effect.tap(requestLock)
		),
		releaseLock
	).pipe(
		Effect.map((lock) =>
			Stream.fromEventListener(document, "visibilitychange").pipe(
				Stream.filter(
					() =>
						document.visibilityState === "visible" &&
						(lock.lock === undefined || lock.lock.released)
				),
				Stream.mapEffect(() => requestLock(lock)),
				Stream.drain
			)
		)
	)
);

export const wakeLock: Stream.Stream<never> = Stream.suspend(() =>
	"document" in globalThis ? held : Stream.empty
);
