import { Duration, Effect, Schedule, Schema } from "effect";

const PATIENCE = Duration.minutes(5);

const RETRY_AFTER = Duration.seconds(1);

const RETRIES = 2;

const PASSING = new Set([408, 429, 500, 502, 503, 504]);

export class Interrupted extends Schema.TaggedError<Interrupted>()(
	"Interrupted",
	{}
) {}

export class Unexpected extends Schema.TaggedError<Unexpected>()("Unexpected", {
	status: Schema.Int,
}) {}

export interface Downloaded {
	readonly headers: Headers;
	readonly blob: Blob;
}

const ask = async (
	url: string,
	headers: Readonly<Record<string, string>>,
	signal: AbortSignal
): Promise<Response> => await fetch(url, { headers, signal });

const once = (
	url: string,
	wanted: number,
	headers: Readonly<Record<string, string>>
): Effect.Effect<Downloaded, Interrupted | Unexpected> =>
	Effect.gen(function* () {
		const response = yield* Effect.tryPromise({
			try: async (signal) => await ask(url, headers, signal),
			catch: () => new Interrupted(),
		});

		if (response.status !== wanted) {
			return yield* PASSING.has(response.status)
				? new Interrupted()
				: new Unexpected({ status: response.status });
		}

		const blob = yield* Effect.tryPromise({
			try: async () => await response.blob(),
			catch: () => new Interrupted(),
		});

		return { headers: response.headers, blob };
	}).pipe(
		Effect.timeoutOrElse({
			duration: PATIENCE,
			orElse: () => Effect.fail(new Interrupted()),
		})
	);

export const download = Effect.fn("Transfer.download")(
	(
		url: string,
		wanted: number,
		headers: Readonly<Record<string, string>> = {}
	): Effect.Effect<Downloaded, Interrupted | Unexpected> =>
		once(url, wanted, headers).pipe(
			Effect.retry({
				schedule: Schedule.exponential(RETRY_AFTER),
				times: RETRIES,
				while: ({ _tag }) => _tag === "Interrupted",
			})
		)
);

export const downloadPart = (
	url: string,
	from: number,
	to: number
): Effect.Effect<Downloaded, Interrupted | Unexpected> =>
	download(url, 206, { range: `bytes=${from}-${to}` });
