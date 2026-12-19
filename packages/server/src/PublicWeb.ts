import { Context, Effect, Layer, Option, Schema } from "effect";

import { isPublicAddress } from "./PublicAddress.ts";
import { isPublicLink, webUrlOf } from "./PublicLink.ts";
import { HostNames, WebTransport } from "./WebTransport.ts";
import type { WebAnswer } from "./WebTransport.ts";

const MAX_REDIRECTS = 5;

const MAX_ADDRESSES = 3;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export interface PublicRequest {
	readonly url: URL;
	readonly accept: string;
	readonly maxBytes: number;
}

export interface PublicAnswer {
	readonly url: URL;
	readonly contentType: string;
	readonly body: Uint8Array;
}

export class LinkRefused extends Schema.TaggedError<LinkRefused>()(
	"LinkRefused",
	{ reason: Schema.Literals(["private", "downgrade", "redirects"]) }
) {}

export class LinkUnreachable extends Schema.TaggedError<LinkUnreachable>()(
	"LinkUnreachable",
	{ cause: Schema.Defect() }
) {}

export class LinkTooLarge extends Schema.TaggedError<LinkTooLarge>()(
	"LinkTooLarge",
	{ limit: Schema.Int }
) {}

export class LinkAnswered extends Schema.TaggedError<LinkAnswered>()(
	"LinkAnswered",
	{ status: Schema.Int }
) {}

export type PublicWebError =
	| LinkRefused
	| LinkUnreachable
	| LinkTooLarge
	| LinkAnswered;

const ipv4First = (addresses: ReadonlyArray<string>): ReadonlyArray<string> =>
	addresses.toSorted(
		(a, b) => Number(a.includes(":")) - Number(b.includes(":"))
	);

export class PublicWeb extends Context.Service<
	PublicWeb,
	{
		readonly get: (
			request: PublicRequest
		) => Effect.Effect<PublicAnswer, PublicWebError>;
	}
>()("@prosody/server/PublicWeb", {
	make: Effect.gen(function* () {
		const names = yield* HostNames;
		const transport = yield* WebTransport;

		const checkedAddresses = Effect.fnUntraced(function* (url: URL) {
			if (!isPublicLink(url)) {
				return yield* new LinkRefused({ reason: "private" });
			}

			const addresses = yield* names
				.addressesOf(url.hostname)
				.pipe(
					Effect.catchTag("NameUnresolved", (cause) =>
						Effect.fail(new LinkUnreachable({ cause }))
					)
				);

			if (addresses.some((address) => !isPublicAddress(address))) {
				return yield* new LinkRefused({ reason: "private" });
			}

			return ipv4First(addresses).slice(0, MAX_ADDRESSES);
		});

		const exchange = Effect.fnUntraced(function* (
			request: PublicRequest,
			addresses: ReadonlyArray<string>
		): Effect.fn.Return<WebAnswer, LinkUnreachable | LinkTooLarge> {
			const [address, ...others] = addresses;

			if (address === undefined) {
				return yield* new LinkUnreachable({ cause: "no address answered" });
			}

			return yield* transport.exchange({ ...request, address }).pipe(
				Effect.catchTags({
					AnswerTooLarge: ({ limit }) =>
						Effect.fail(new LinkTooLarge({ limit })),
					ConnectionFailed: (cause) =>
						others.length === 0
							? Effect.fail(new LinkUnreachable({ cause }))
							: exchange(request, others),
				})
			);
		});

		const follow = Effect.fnUntraced(function* (
			request: PublicRequest,
			redirectsLeft: number
		): Effect.fn.Return<PublicAnswer, PublicWebError> {
			const addresses = yield* checkedAddresses(request.url);
			const answer = yield* exchange(request, addresses);

			if (!REDIRECTS.has(answer.status) || answer.location === undefined) {
				return answer.status >= 200 && answer.status < 300
					? {
							url: request.url,
							contentType: answer.contentType,
							body: answer.body,
						}
					: yield* new LinkAnswered({ status: answer.status });
			}

			if (redirectsLeft === 0) {
				return yield* new LinkRefused({ reason: "redirects" });
			}

			const next = webUrlOf(answer.location, request.url);

			if (Option.isNone(next)) {
				return yield* new LinkRefused({ reason: "private" });
			}

			if (
				request.url.protocol === "https:" &&
				next.value.protocol !== "https:"
			) {
				return yield* new LinkRefused({ reason: "downgrade" });
			}

			return yield* follow({ ...request, url: next.value }, redirectsLeft - 1);
		});

		return {
			get: Effect.fn("PublicWeb.get")((request: PublicRequest) =>
				follow(request, MAX_REDIRECTS)
			),
		};
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
