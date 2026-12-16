import { assert, describe, it } from "@effect/vitest";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { GrabTorrents, GrabTorrentsError } from "@prosody/server/GrabTorrents";
import { ConfigProvider, Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";

import {
	FakeGrabTorrents,
	makeFakeGrabTorrents,
} from "../../server/test/FakeGrabTorrents.ts";
import {
	fakeQBittorrent,
	torrentNamed,
} from "../../server/test/FakeQBittorrent.ts";
import { watchDownloads } from "../src/Watch.ts";

const GRAB = GrabId.make("w-c0ffee000001.1");

const OLDER = GrabId.make("w-c0ffee000002.1");

type Press = Parameters<typeof watchDownloads>[0];

type Report = Parameters<Press[keyof Press]>[0];

const RECORDED = { reply: undefined, stream: "Grab", version: 1, commits: [] };

const fakePress = () => {
	const reports: Array<readonly [string, Report]> = [];

	const recording = (name: string) => (report: Report) =>
		Effect.sync(() => {
			reports.push([name, report]);

			return RECORDED;
		});

	return {
		reports,
		press: {
			RecordPayloadArrived: recording("arrived"),
			RecordProgress: recording("progress"),
			RecordSeeding: recording("seeding"),
			RecordStall: recording("stall"),
		},
	};
};

const stage = (standIn: ReturnType<typeof fakeQBittorrent>) =>
	Layer.mergeAll(FakeGrabTorrents, FetchHttpClient.layer, standIn.layer);

describe("watching the downloads", () => {
	it.effect("knows a torrent by its remembered hash", () => {
		const { press, reports } = fakePress();

		const standIn = fakeQBittorrent({
			torrents: [
				torrentNamed("ABC1", { state: "error" }),
				torrentNamed("someone-elses"),
			],
		});

		return Effect.gen(function* () {
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, "abc1");
			yield* watchDownloads(press, grabTorrents);

			assert.deepStrictEqual(reports, [
				["progress", { grab: GRAB, percent: 42 }],
				[
					"stall",
					{
						grab: GRAB,
						reason: "The downloads client reports an error with it",
					},
				],
			]);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("prefers the remembered hash to an older tag", () => {
		const { press, reports } = fakePress();

		const standIn = fakeQBittorrent({
			torrents: [torrentNamed("abc1", { tags: OLDER })],
		});

		return Effect.gen(function* () {
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, "abc1");
			yield* watchDownloads(press, grabTorrents);

			assert.deepStrictEqual(reports, [
				["progress", { grab: GRAB, percent: 42 }],
			]);
			assert.deepStrictEqual(yield* grabTorrents.hashOf(OLDER), Option.none());
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("knows an older torrent by its tag and remembers its hash", () => {
		const { press, reports } = fakePress();

		const standIn = fakeQBittorrent({
			torrents: [
				torrentNamed("ABC2", {
					tags: `keep, ${OLDER}`,
					progress: 1,
					seeding_time: 7200,
				}),
			],
		});

		return Effect.gen(function* () {
			const grabTorrents = yield* GrabTorrents;

			yield* watchDownloads(press, grabTorrents);

			assert.deepStrictEqual(reports, [
				["arrived", { grab: OLDER, payload: "The Odyssey" }],
				["seeding", { grab: OLDER, hours: 2 }],
			]);
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(OLDER),
				Option.some("abc2")
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("corrects the hash of a hybrid torrent listed by version 2", () => {
		const { press, reports } = fakePress();

		const standIn = fakeQBittorrent({
			torrents: [torrentNamed("v2", { infohash_v1: "V1" })],
		});

		return Effect.gen(function* () {
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, "v1");
			yield* watchDownloads(press, grabTorrents);

			assert.deepStrictEqual(reports, [
				["progress", { grab: GRAB, percent: 42 }],
			]);
			assert.deepStrictEqual(
				yield* grabTorrents.hashOf(GRAB),
				Option.some("v2")
			);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("still reports a tagged torrent it could not remember", () => {
		const { press, reports } = fakePress();

		const standIn = fakeQBittorrent({
			torrents: [torrentNamed("abc2", { tags: OLDER })],
		});

		const forgetful = Layer.succeed(GrabTorrents, {
			...makeFakeGrabTorrents(),
			remember: () => Effect.fail(new GrabTorrentsError({ reason: "Away" })),
		});

		return Effect.gen(function* () {
			yield* watchDownloads(press, yield* GrabTorrents);

			assert.deepStrictEqual(reports, [
				["progress", { grab: OLDER, percent: 42 }],
			]);
		}).pipe(Effect.provide([Layer.mergeAll(stage(standIn), forgetful)]));
	});

	it.effect("reports every grab that shares a hash", () => {
		const { press, reports } = fakePress();

		const standIn = fakeQBittorrent({
			torrents: [
				torrentNamed("abc1", {
					progress: 1,
					seeding_time: 7200,
				}),
			],
		});

		return Effect.gen(function* () {
			const grabTorrents = yield* GrabTorrents;

			yield* grabTorrents.remember(GRAB, "abc1");
			yield* grabTorrents.remember(OLDER, "abc1");
			yield* watchDownloads(press, grabTorrents);

			assert.deepStrictEqual(reports, [
				["arrived", { grab: GRAB, payload: "The Odyssey" }],
				["seeding", { grab: GRAB, hours: 2 }],
				["arrived", { grab: OLDER, payload: "The Odyssey" }],
				["seeding", { grab: OLDER, hours: 2 }],
			]);
		}).pipe(Effect.provide([stage(standIn)]));
	});

	it.effect("does nothing when fetching is not set up", () => {
		const { press, reports } = fakePress();

		const standIn = fakeQBittorrent({
			torrents: [torrentNamed("abc2", { tags: OLDER })],
		});

		return Effect.gen(function* () {
			yield* watchDownloads(press, yield* GrabTorrents);

			assert.deepStrictEqual(reports, []);
			assert.deepStrictEqual(standIn.received, []);
		}).pipe(
			Effect.provide([
				stage(standIn),
				ConfigProvider.layer(ConfigProvider.fromUnknown({})),
			])
		);
	});
});
