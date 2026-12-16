import { ConfigProvider, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import type { Torrent } from "../src/QBittorrent.ts";

const CLIENT = "http://downloads.example.com";

const INDEXER = "http://indexer.example.com";

interface Received {
	readonly path: string;
	readonly fields: Readonly<Record<string, string>>;
}

interface StandIn {
	readonly torrents?: ReadonlyArray<Torrent>;
	readonly categories?: Readonly<Record<string, string>>;
	readonly file?: Uint8Array<ArrayBuffer>;
	readonly refusing?: ReadonlyArray<string>;
}

export const torrentNamed = (
	hash: string,
	change: Partial<Torrent> = {}
): Torrent => ({
	hash,
	state: "downloading",
	progress: 0.427,
	tags: "",
	save_path: "/data/torrents/books",
	content_path: "/data/torrents/books/The Odyssey",
	seeding_time: 0,
	last_activity: 0,
	added_on: 0,
	...change,
});

const isAsked = (
	torrent: Torrent,
	asked: URLSearchParams,
	categories: Readonly<Record<string, string>>
): boolean => {
	const category = asked.get("category");
	const tag = asked.get("tag");
	const hashes = asked.get("hashes");
	const torrentCategory = categories[torrent.hash.toLowerCase()] ?? "books";

	return (
		(category === null || torrentCategory === category) &&
		(tag === null || torrent.tags.split(", ").includes(tag)) &&
		(hashes === null ||
			hashes.toLowerCase().split("|").includes(torrent.hash.toLowerCase()))
	);
};

const fieldsOf = async (request: Request, body: RequestInit["body"]) => {
	const fields =
		body instanceof FormData ? body : new URLSearchParams(await request.text());

	return Object.fromEntries(
		[...fields].map(([name, value]) => [
			name,
			value instanceof File ? value.name : value,
		])
	);
};

export const fakeQBittorrent = ({
	torrents = [],
	categories = {},
	file = new Uint8Array(),
	refusing = [],
}: StandIn) => {
	const received: Array<Received> = [];

	const answer: typeof fetch = async (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);

		if (url.origin === INDEXER) {
			received.push({ path: "indexer", fields: {} });

			return new Response(file);
		}

		const path = url.pathname.replace("/api/v2/", "");

		if (path === "auth/login") {
			return new Response("Ok.", { headers: { "Set-Cookie": "SID=1" } });
		}

		received.push({
			path,
			fields:
				request.method === "GET"
					? Object.fromEntries(url.searchParams)
					: await fieldsOf(request, init?.body),
		});

		if (refusing.includes(path)) {
			return new Response("Fails.", {
				status: path === "torrents/add" ? 200 : 409,
			});
		}

		return path === "torrents/info"
			? Response.json(
					torrents.filter((torrent) =>
						isAsked(torrent, url.searchParams, categories)
					)
				)
			: new Response("Ok.");
	};

	const layer = Layer.merge(
		Layer.succeed(FetchHttpClient.Fetch, answer),
		ConfigProvider.layer(
			ConfigProvider.fromUnknown({
				DOWNLOADS_URL: CLIENT,
				DOWNLOADS_USERNAME: "reader",
				DOWNLOADS_PASSWORD: "secret",
				INDEXER_URL: INDEXER,
				INDEXER_API_KEY: "key",
			})
		)
	);

	const sent = () => received.filter(({ path }) => path !== "torrents/info");

	return { layer, received, sent };
};
