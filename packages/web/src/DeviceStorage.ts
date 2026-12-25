import { Effect, Option } from "effect";

const OUT_OF_ROOM = "this device ran out of room for it";

export const reasonOf = (cause: unknown): string => {
	if (cause instanceof DOMException && cause.name === "QuotaExceededError") {
		return OUT_OF_ROOM;
	}

	return cause instanceof Error ? cause.message : String(cause);
};

const answered = <A>(ask: () => Promise<A>): Effect.Effect<Option.Option<A>> =>
	Effect.tryPromise({ try: ask, catch: () => "unavailable" }).pipe(
		Effect.option
	);

const isRefused = (stays: Option.Option<boolean>): boolean =>
	Option.contains(stays, false);

const askToStay = answered(async () => await navigator.storage.persist());

export const mayClearAfterAsking: Effect.Effect<boolean> = Effect.map(
	askToStay,
	isRefused
);

export const mayClear: Effect.Effect<boolean> = Effect.map(
	answered(async () => await navigator.storage.persisted()),
	isRefused
);

export const isStandalone = (): boolean =>
	window.matchMedia("(display-mode: standalone)").matches;

export const roomLeft: Effect.Effect<Option.Option<number>> = answered(
	async () => await navigator.storage.estimate()
).pipe(
	Effect.map(
		Option.flatMap(({ quota, usage }) =>
			quota === undefined || usage === undefined
				? Option.none()
				: Option.some(Math.max(0, quota - usage))
		)
	)
);
