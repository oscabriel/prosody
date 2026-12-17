import { once } from "node:events";

import { Layer, Predicate } from "effect";
import { FetchHttpClient } from "effect/http";

export type Reply = object | number | "silent";

export interface Asked {
	readonly host: string;
	readonly path: string;
	readonly params: URLSearchParams;
	readonly headers: Headers;
	readonly body: string;
}

export type Answer = (asked: Asked) => Reply;

export interface Replies {
	readonly openLibrary?: Answer;
	readonly authors?: Answer;
	readonly audible?: Answer;
	readonly audnexus?: Answer;
	readonly hardcover?: Answer;
	readonly author?: Answer;
	readonly contributor?: Answer;
}

export const OPEN_LIBRARY = "openlibrary.org/search.json";

export const OPEN_LIBRARY_AUTHORS = "openlibrary.org/search/authors.json";

export const OPEN_LIBRARY_AUTHOR = "openlibrary.org/authors/";

export const AUDIBLE_AUTHOR = "api.audible.com/1.0/catalog/contributors/";

export const AUDIBLE = "api.audible.com/1.0/catalog/products";

export const HARDCOVER = "api.hardcover.app/v1/graphql";

export const placeOf = ({ host, path }: Asked): string => `${host}${path}`;

const replyTo = (replies: Replies, asked: Asked): Reply => {
	const answers = new Map([
		[OPEN_LIBRARY, replies.openLibrary],
		[OPEN_LIBRARY_AUTHORS, replies.authors],
		[AUDIBLE, replies.audible],
		[HARDCOVER, replies.hardcover],
	]);

	const place = placeOf(asked);

	if (asked.host === "api.audnex.us") {
		return replies.audnexus?.(asked) ?? 500;
	}

	if (place.startsWith(OPEN_LIBRARY_AUTHOR)) {
		return replies.author?.(asked) ?? 500;
	}

	if (place.startsWith(AUDIBLE_AUTHOR)) {
		return replies.contributor?.(asked) ?? 500;
	}

	return answers.get(place)?.(asked) ?? 500;
};

const neverAnswered = async (signal: AbortSignal): Promise<Response> => {
	await once(signal, "abort");

	throw new DOMException("Aborted", "AbortError");
};

export const fakeCatalogues = (
	replies: () => Replies,
	log: Array<Asked> = []
) =>
	Layer.succeed(FetchHttpClient.Fetch, async (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);

		const asked: Asked = {
			host: url.host,
			path: url.pathname,
			params: url.searchParams,
			headers: request.headers,
			body: request.method === "GET" ? "" : await request.text(),
		};

		log.push(asked);

		const reply = replyTo(replies(), asked);

		if (reply === "silent") {
			return await neverAnswered(request.signal);
		}

		return Predicate.isNumber(reply)
			? Response.json({}, { status: reply })
			: Response.json(reply);
	});
