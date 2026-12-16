import type { Schema } from "effect";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

const AGENT = "Prosody (a self-hosted book catalogue)";

export const CATALOGUE_TIME = "6 seconds";

export const HARDCOVER_TIME = "4 seconds";

export const catalogueClient = Effect.map(HttpClient.HttpClient, (client) =>
	HttpClient.filterStatusOk(
		client.pipe(
			HttpClient.mapRequest(HttpClientRequest.setHeader("User-Agent", AGENT))
		)
	)
);

export const catalogueJson = Effect.fnUntraced(function* <
	S extends Schema.Constraint,
>(
	schema: S,
	url: string,
	urlParams: Readonly<Record<string, string | number>>
) {
	const client = yield* catalogueClient;
	const response = yield* client.get(url, { urlParams });

	return yield* HttpClientResponse.schemaBodyJson(schema)(response);
});
