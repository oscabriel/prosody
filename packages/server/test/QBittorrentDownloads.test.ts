import { createHash } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { Downloads } from "@prosody/domain/Acquisition/Downloads.external";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import type { Release } from "@prosody/domain/Acquisition/Release";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer, Option } from "effect";

import { GrabTorrents } from "../src/GrabTorrents.ts";
import { QBittorrentDownloads } from "../src/QBittorrentDownloads.ts";
import { FakeGrabTorrents } from "./FakeGrabTorrents.ts";
import { fakeQBittorrent, torrentNamed } from "./FakeQBittorrent.ts";

const GRAB = GrabId.make("w-c0ffee000001.1");

const INFO = "d4:name4:booke";

const HYBRID = "d12:meta versioni2e4:name4:book6:pieces0:e";

const fileOf = (info: string) =>
	new Uint8Array(Buffer.from(`d4:info${info}e`, "latin1"));

const digest = (algorithm: string, info: string) =>
	createHash(algorithm).update(info).digest("hex").slice(0, 40);

const HASH = digest("sha1", INFO);

const release: Release = {
	id: "4_one",
	indexer: "Bookish",
	title: "The Odyssey",
	kind: "text",
	bytes: 1000,
	seeders: 3,
	published: "2021-05-04T00:00:00Z",
	page: null,
	link: "/4/download?link=one&file=The+Odyssey",
};

type StandIn = ReturnType<typeof fakeQBittorrent>;

const stage = (standIn: StandIn) =>
	Layer.mergeAll(
		QBittorrentDownloads.pipe(Layer.provideMerge(FakeGrabTorrents)),
		RuntimeContext.phantom
	).pipe(Layer.provideMerge(standIn.layer));

const resumed = (hashes: string) => [
	{ path: "torrents/start", fields: { hashes } },
	{ path: "torrents/reannounce", fields: { hashes } },
];

const fetched = { path: "indexer", fields: {} };

const added = [
	fetched,
	{
		path: "torrents/add",
		fields: { torrents: `${GRAB}.torrent`, category: "books" },
	},
];

const deleted = (hashes: string) => ({
	path: "torrents/delete",
	fields: { hashes, deleteFiles: "false" },
});

const untagged = { path: "torrents/deleteTags", fields: { tags: GRAB } };

describe("downloading a grab", () => {
	it.effect("adds its torrent without a tag and remembers the hash", () => {
		const standIn = fakeQBittorrent({ file: fileOf(INFO) });

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* downloads.download({ grab: GRAB, release });

			assert.deepStrictEqual(standIn.sent(), added);
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(GRAB),
				Option.some(HASH)
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("resumes the torrent it remembers", () => {
		const standIn = fakeQBittorrent({ torrents: [torrentNamed(HASH)] });

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, HASH);
			yield* downloads.download({ grab: GRAB, release });

			assert.deepStrictEqual(standIn.sent(), resumed(HASH));
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("resumes an older tagged torrent and remembers its hash", () => {
		const standIn = fakeQBittorrent({
			torrents: [torrentNamed("ABC1", { tags: `keep, ${GRAB}` })],
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* downloads.download({ grab: GRAB, release });

			assert.deepStrictEqual(standIn.sent(), resumed("ABC1"));
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(GRAB),
				Option.some("abc1")
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("takes up a torrent already in its category", () => {
		const standIn = fakeQBittorrent({
			torrents: [torrentNamed(HASH)],
			file: fileOf(INFO),
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* downloads.download({ grab: GRAB, release });

			assert.deepInclude(standIn.received, {
				path: "torrents/info",
				fields: { category: "books", hashes: HASH },
			});
			assert.deepStrictEqual(standIn.sent(), [fetched, ...resumed(HASH)]);
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(GRAB),
				Option.some(HASH)
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("knows a hybrid torrent by its version 2 hash too", () => {
		const listed = digest("sha256", HYBRID);

		const standIn = fakeQBittorrent({
			torrents: [torrentNamed(listed)],
			file: fileOf(HYBRID),
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, digest("sha1", HYBRID));
			yield* downloads.download({ grab: GRAB, release });

			assert.deepStrictEqual(standIn.sent(), [fetched, ...resumed(listed)]);
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(GRAB),
				Option.some(listed)
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("keeps the hash when the torrent is refused", () => {
		const standIn = fakeQBittorrent({
			file: fileOf(INFO),
			refusing: ["torrents/add"],
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			const error = yield* Effect.flip(
				downloads.download({ grab: GRAB, release })
			);

			assert.include(error.reason, "would not add it");
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(GRAB),
				Option.some(HASH)
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("leaves a matching hash in another category untouched", () => {
		const standIn = fakeQBittorrent({
			torrents: [torrentNamed(HASH)],
			categories: { [HASH]: "movies" },
			file: fileOf(INFO),
			refusing: ["torrents/add"],
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, HASH);

			const error = yield* Effect.flip(
				downloads.download({ grab: GRAB, release })
			);

			assert.include(error.reason, "would not add it");
			assert.deepStrictEqual(standIn.sent(), added);

			yield* downloads.remove({ grab: GRAB });

			assert.deepStrictEqual(standIn.sent(), added);
			assert.deepStrictEqual(yield* grabTorrents.hashOf(GRAB), Option.none());
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("says so when the release's file is not a torrent", () => {
		const standIn = fakeQBittorrent({
			file: new Uint8Array(Buffer.from("<html></html>")),
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;

			const error = yield* Effect.flip(
				downloads.download({ grab: GRAB, release })
			);

			assert.include(error.reason, "torrent file could not be read");
			assert.deepStrictEqual(standIn.sent(), [fetched]);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("needs a link when there is no torrent to resume", () => {
		const standIn = fakeQBittorrent({});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;

			const error = yield* Effect.flip(
				downloads.download({ grab: GRAB, release: { ...release, link: null } })
			);

			assert.include(error.reason, "search again");
			assert.deepStrictEqual(standIn.sent(), []);
		}).pipe(Effect.provide([stage(standIn)]));
	});
});

describe("releasing a grab", () => {
	it.effect("removes the torrent it remembers and keeps its files", () => {
		const standIn = fakeQBittorrent({
			torrents: [torrentNamed(HASH), torrentNamed("other")],
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, HASH);
			yield* downloads.remove({ grab: GRAB });

			assert.deepStrictEqual(standIn.sent(), [deleted(HASH)]);
			assert.deepStrictEqual(yield* grabTorrents.hashOf(GRAB), Option.none());
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("removes an older torrent once, with its tag", () => {
		const standIn = fakeQBittorrent({
			torrents: [torrentNamed("ABC1", { tags: GRAB })],
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, "abc1");
			yield* downloads.remove({ grab: GRAB });

			assert.deepStrictEqual(standIn.sent(), [deleted("ABC1"), untagged]);
			assert.deepStrictEqual(yield* grabTorrents.hashOf(GRAB), Option.none());
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("succeeds when the legacy tag cannot be deleted", () => {
		const standIn = fakeQBittorrent({
			torrents: [torrentNamed("abc1", { tags: GRAB })],
			refusing: ["torrents/deleteTags"],
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;

			yield* downloads.remove({ grab: GRAB });

			assert.deepStrictEqual(standIn.sent(), [deleted("abc1"), untagged]);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("keeps the remembered hash when the torrent is not removed", () => {
		const standIn = fakeQBittorrent({
			torrents: [torrentNamed(HASH)],
			refusing: ["torrents/delete"],
		});

		return Effect.gen(function* () {
			const downloads = yield* Downloads;
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, HASH);

			const error = yield* Effect.flip(downloads.remove({ grab: GRAB }));

			assert.include(error.reason, "409");
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(GRAB),
				Option.some(HASH)
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});
});
