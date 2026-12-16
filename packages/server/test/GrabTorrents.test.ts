import { assert, describe, it, layer } from "@effect/vitest";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { ConfigProvider, Context, Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { GrabTorrents, GrabTorrentsDatabase } from "../src/GrabTorrents.ts";
import { FakeGrabTorrents } from "./FakeGrabTorrents.ts";

const DATABASE = process.env.PROSODY_TEST_DATABASE_URL ?? "";

const FIRST = GrabId.make("w-c0ffee000001.1");

const SECOND = GrabId.make("w-c0ffee000001.2");

const remembers = Effect.gen(function* () {
	const grabTorrents = yield* GrabTorrents;

	assert.deepStrictEqual(yield* grabTorrents.hashOf(FIRST), Option.none());

	yield* grabTorrents.remember(FIRST, "ABC1");
	yield* grabTorrents.remember(SECOND, "abc2");

	assert.deepStrictEqual(
		yield* grabTorrents.hashOf(FIRST),
		Option.some("abc1")
	);
	assert.deepStrictEqual(
		yield* grabTorrents.all,
		new Map([
			["abc1", [FIRST]],
			["abc2", [SECOND]],
		])
	);

	yield* grabTorrents.remember(FIRST, "abc3");

	assert.deepStrictEqual(
		yield* grabTorrents.hashOf(FIRST),
		Option.some("abc3")
	);

	yield* grabTorrents.forget(FIRST);
	yield* grabTorrents.forget(FIRST);

	assert.deepStrictEqual(yield* grabTorrents.hashOf(FIRST), Option.none());

	yield* grabTorrents.forget(SECOND);

	assert.deepStrictEqual(yield* grabTorrents.all, new Map());
});

const sharedHash = Effect.gen(function* () {
	const grabTorrents = yield* GrabTorrents;

	yield* TestClock.setTime(2000);
	yield* grabTorrents.remember(FIRST, "abc1");
	yield* TestClock.setTime(3000);
	yield* grabTorrents.remember(SECOND, "abc1");

	assert.deepStrictEqual(
		yield* grabTorrents.all,
		new Map([["abc1", [FIRST, SECOND]]])
	);

	yield* TestClock.setTime(4000);
	yield* grabTorrents.remember(FIRST, "abc1");

	assert.deepStrictEqual(
		yield* grabTorrents.all,
		new Map([["abc1", [SECOND, FIRST]]])
	);

	yield* grabTorrents.forget(FIRST);
	yield* grabTorrents.forget(SECOND);
});

const storeAt = (settings: Readonly<Record<string, string>>) =>
	GrabTorrents.layer.pipe(
		Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings)))
	);

const Database = GrabTorrentsDatabase.layer.pipe(
	Layer.provide(
		ConfigProvider.layer(
			ConfigProvider.fromUnknown({ PROSODY_DATABASE_URL: DATABASE })
		)
	)
);

describe("the stand-in record of grabbed torrents", () => {
	layer(FakeGrabTorrents)((test) => {
		test.effect("keeps one lowercase hash for each grab", () => remembers);

		test.effect("keeps every grab that shares a hash", () => sharedHash);
	});
});

describe("the record of grabbed torrents", () => {
	it.effect("fails only when used if no database is set", () =>
		Effect.gen(function* () {
			const grabTorrents = yield* GrabTorrents;
			const error = yield* Effect.flip(grabTorrents.hashOf(FIRST));

			assert.strictEqual(error._tag, "GrabTorrentsError");
			assert.include(error.reason, "CLUSTER_DATABASE_URL");
		}).pipe(Effect.provide([storeAt({})]))
	);

	it.effect("builds without reaching its database", () =>
		Effect.asVoid(GrabTorrents).pipe(
			Effect.provide([
				storeAt({
					PROSODY_DATABASE_URL: "postgres://database.example.com:1/none",
				}),
			])
		)
	);
});

describe.skipIf(DATABASE === "")(
	"the record of grabbed torrents in Postgres",
	() => {
		layer(storeAt({ CLUSTER_DATABASE_URL: DATABASE }))((test) => {
			test.effect("keeps one lowercase hash for each grab", () => remembers);

			test.effect("keeps every grab that shares a hash", () => sharedHash);
		});

		it.effect("makes its table once when processes start together", () =>
			Effect.gen(function* () {
				const started = yield* GrabTorrentsDatabase;
				const sql = yield* started.sql;

				yield* sql`DROP TABLE prosody_grab_torrents`;

				const starting = Effect.gen(function* () {
					const context = yield* Layer.build(Layer.fresh(Database));

					yield* Context.get(context, GrabTorrentsDatabase).sql;
				});

				yield* Effect.all([starting, starting, starting, starting], {
					concurrency: "unbounded",
				});

				assert.deepStrictEqual(
					yield* sql`SELECT grab FROM prosody_grab_torrents`,
					[]
				);
			}).pipe(Effect.provide([Database]))
		);
	}
);
