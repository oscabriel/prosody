import { SpeechStatus } from "@prosody/domain/Reading/Speech";
import type { SpeechRequest } from "@prosody/domain/Reading/Speech";
import { Context, Effect, identity, Layer, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { PRESS_ALIAS } from "./Front.ts";

const StatusJson = Schema.fromJsonString(SpeechStatus);

const ErrorJson = Schema.fromJsonString(
	Schema.Struct({ error: Schema.String })
);

const REFUSALS = new Set([404, 409, 429, 507]);

export class SpeechRefused extends Schema.TaggedError<SpeechRefused>()(
	"SpeechRefused",
	{ status: Schema.Int, error: Schema.String }
) {}

export class SpeechUnavailable extends Schema.TaggedError<SpeechUnavailable>()(
	"SpeechUnavailable",
	{ reason: Schema.String }
) {}

const urlOf = ({ reader, work }: SpeechRequest) =>
	`http://${PRESS_ALIAS}:3000/speech/${reader}/${work}`;

const wanting = (from: Option.Option<string>) =>
	Option.match(from, {
		onNone: () => identity,
		onSome: (sentence) => HttpClientRequest.setUrlParam("from", sentence),
	});

type Answer = Effect.Effect<SpeechStatus, SpeechRefused | SpeechUnavailable>;

type Heard = (request: SpeechRequest, from: Option.Option<string>) => Answer;

export class PressSpeech extends Context.Service<
	PressSpeech,
	{
		readonly status: Heard;
		readonly start: Heard;
		readonly remove: (request: SpeechRequest) => Answer;
	}
>()("@prosody/server/PressSpeech", {
	make: Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;

		const ask = Effect.fnUntraced(
			function* (request: HttpClientRequest.HttpClientRequest) {
				const response = yield* client.execute(request);
				const body = yield* response.text;

				if (response.status === 200) {
					return yield* Schema.decodeEffect(StatusJson)(body);
				}

				if (REFUSALS.has(response.status)) {
					return yield* new SpeechRefused({
						status: response.status,
						error: Option.match(Schema.decodeOption(ErrorJson)(body), {
							onNone: () => "This book cannot be read aloud",
							onSome: ({ error }) => error,
						}),
					});
				}

				return yield* new SpeechUnavailable({
					reason: `press answered ${response.status}`,
				});
			},
			Effect.catchTags({
				HttpClientError: ({ message }) =>
					Effect.fail(new SpeechUnavailable({ reason: message })),
				SchemaError: ({ message }) =>
					Effect.fail(new SpeechUnavailable({ reason: message })),
			}),
			(asked, _request) =>
				Effect.timeoutOrElse(asked, {
					duration: "15 seconds",
					orElse: () =>
						Effect.fail(
							new SpeechUnavailable({ reason: "press did not answer in time" })
						),
				}),
			Effect.provideService(FetchHttpClient.RequestInit, { keepalive: false }),
			Effect.tapErrorTag("SpeechUnavailable", ({ reason }) =>
				Effect.logWarning("generated speech is unavailable", reason)
			)
		);

		const status = Effect.fn("PressSpeech.status")(
			(request: SpeechRequest, from: Option.Option<string>) =>
				ask(wanting(from)(HttpClientRequest.get(urlOf(request))))
		);

		const start = Effect.fn("PressSpeech.start")(
			(request: SpeechRequest, from: Option.Option<string>) =>
				ask(wanting(from)(HttpClientRequest.post(urlOf(request))))
		);

		const remove = Effect.fn("PressSpeech.remove")((request: SpeechRequest) =>
			ask(HttpClientRequest.delete(urlOf(request)))
		);

		return { status, start, remove };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
