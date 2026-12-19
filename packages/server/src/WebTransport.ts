import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import type { IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { brotliDecompress, gunzip } from "node:zlib";

import { Context, Effect, Layer, Predicate, Schema } from "effect";

const FIRST_BYTE_TIMEOUT = "6 seconds";

const AGENT = "Mozilla/5.0 (compatible; Prosody article reader)";

export interface WebRequest {
	readonly url: URL;
	readonly address: string;
	readonly accept: string;
	readonly maxBytes: number;
}

export interface WebAnswer {
	readonly status: number;
	readonly location: string | undefined;
	readonly contentType: string;
	readonly body: Uint8Array;
}

export interface WebTransportTargets {
	readonly httpPort: number;
	readonly httpsPort: number;
	readonly authorities: string | undefined;
}

export const WebTransportTarget = Context.Reference<WebTransportTargets>(
	"@prosody/server/WebTransportTarget",
	{
		defaultValue: () => ({
			httpPort: 80,
			httpsPort: 443,
			authorities: undefined,
		}),
	}
);

export class NameUnresolved extends Schema.TaggedError<NameUnresolved>()(
	"NameUnresolved",
	{ cause: Schema.Defect() }
) {}

export class ConnectionFailed extends Schema.TaggedError<ConnectionFailed>()(
	"ConnectionFailed",
	{ cause: Schema.Defect() }
) {}

export class AnswerTooLarge extends Schema.TaggedError<AnswerTooLarge>()(
	"AnswerTooLarge",
	{ limit: Schema.Int }
) {}

export class HostNames extends Context.Service<
	HostNames,
	{
		readonly addressesOf: (
			hostname: string
		) => Effect.Effect<ReadonlyArray<string>, NameUnresolved>;
	}
>()("@prosody/server/HostNames", {
	make: Effect.succeed({
		addressesOf: Effect.fn("HostNames.addressesOf")(function* (
			hostname: string
		) {
			const found = yield* Effect.tryPromise({
				try: async () => await lookup(hostname, { all: true }),
				catch: (cause) => new NameUnresolved({ cause }),
			});

			return found.map(({ address }) => address);
		}),
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

const hasBody = (status: number): boolean => status >= 200 && status < 300;

const bodyOf = (message: IncomingMessage, maxBytes: number) =>
	Effect.callback<Uint8Array, ConnectionFailed | AnswerTooLarge>((resume) => {
		const chunks: Array<Uint8Array> = [];
		let received = 0;

		const tooLarge = () => {
			resume(Effect.fail(new AnswerTooLarge({ limit: maxBytes })));
		};

		const cut = (cause: Error) => {
			resume(Effect.fail(new ConnectionFailed({ cause })));
		};

		const endedEarly = () => {
			resume(
				Effect.fail(new ConnectionFailed({ cause: "the answer ended early" }))
			);
		};

		if (Number(message.headers["content-length"] ?? 0) > maxBytes) {
			tooLarge();

			return;
		}

		message.on("data", (chunk: Uint8Array) => {
			received += chunk.byteLength;

			if (received > maxBytes) {
				message.destroy();
				tooLarge();

				return;
			}

			chunks.push(chunk);
		});
		message.on("end", () => {
			if (message.complete) {
				resume(Effect.succeed(new Uint8Array(Buffer.concat(chunks))));
			} else {
				endedEarly();
			}
		});
		message.on("error", cut);
		message.on("close", () => {
			endedEarly();
		});
	});

const ErrorCode = Schema.Struct({ code: Schema.String });

const isTooLarge = (cause: Error): boolean =>
	Schema.is(ErrorCode)(cause) && cause.code === "ERR_BUFFER_TOO_LARGE";

const unpacked = (body: Uint8Array, encoding: string, maxBytes: number) => {
	if (encoding === "" || encoding === "identity") {
		return Effect.succeed(body);
	}

	if (encoding !== "gzip" && encoding !== "br") {
		return Effect.fail(
			new ConnectionFailed({ cause: "unsupported content encoding" })
		);
	}

	return Effect.callback<Uint8Array, ConnectionFailed | AnswerTooLarge>(
		(resume) => {
			const answer = (cause: Error | null, whole: Uint8Array) => {
				if (Predicate.isNullish(cause)) {
					resume(Effect.succeed(new Uint8Array(whole)));
				} else {
					resume(
						Effect.fail(
							isTooLarge(cause)
								? new AnswerTooLarge({ limit: maxBytes })
								: new ConnectionFailed({ cause })
						)
					);
				}
			};

			if (encoding === "br") {
				brotliDecompress(body, { maxOutputLength: maxBytes }, answer);
			} else {
				gunzip(body, { maxOutputLength: maxBytes }, answer);
			}
		}
	);
};

export class WebTransport extends Context.Service<
	WebTransport,
	{
		readonly exchange: (
			input: WebRequest
		) => Effect.Effect<WebAnswer, ConnectionFailed | AnswerTooLarge>;
	}
>()("@prosody/server/WebTransport", {
	make: Effect.gen(function* () {
		const target = yield* WebTransportTarget;

		const answerTo = ({ url, address, accept }: WebRequest) =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const isSecure = url.protocol === "https:";

					const options = {
						agent: false,
						host: address,
						method: "GET",
						path: `${url.pathname}${url.search}`,
						headers: {
							host: url.host,
							accept,
							"accept-encoding": "gzip, br",
							"accept-language": "en, *;q=0.5",
							"user-agent": AGENT,
						},
					};

					return isSecure
						? httpsRequest({
								...options,
								port: target.httpsPort,
								servername: url.hostname,
								rejectUnauthorized: true,
								ca: target.authorities,
							})
						: httpRequest({ ...options, port: target.httpPort });
				}),
				(request) =>
					Effect.sync(() => {
						request.destroy();
					})
			).pipe(
				Effect.flatMap((request) =>
					Effect.callback<IncomingMessage, ConnectionFailed>((resume) => {
						request.on("error", (cause) => {
							resume(Effect.fail(new ConnectionFailed({ cause })));
						});
						request.on("response", (message) => {
							message.on("error", () => {
								request.destroy();
							});
							resume(Effect.succeed(message));
						});
						request.end();
					})
				),
				Effect.timeout(FIRST_BYTE_TIMEOUT),
				Effect.catchTag("TimeoutError", (cause) =>
					Effect.fail(new ConnectionFailed({ cause }))
				)
			);

		const exchange = Effect.fn("WebTransport.exchange")(function* (
			input: WebRequest
		) {
			const message = yield* answerTo(input);
			const status = message.statusCode ?? 0;

			const encoding = (message.headers["content-encoding"] ?? "")
				.trim()
				.toLowerCase();

			const body = hasBody(status)
				? yield* bodyOf(message, input.maxBytes).pipe(
						Effect.flatMap((packed) =>
							unpacked(packed, encoding, input.maxBytes)
						)
					)
				: new Uint8Array();

			return {
				status,
				location: message.headers.location,
				contentType: message.headers["content-type"] ?? "",
				body,
			};
		}, Effect.scoped);

		return { exchange };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
