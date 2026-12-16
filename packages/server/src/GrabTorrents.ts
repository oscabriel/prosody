import { PgClient } from "@effect/sql-pg";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import {
	Clock,
	Config,
	Context,
	Effect,
	Exit,
	Layer,
	Option,
	Schema,
	Scope,
	SynchronizedRef,
} from "effect";
import type { Redacted } from "effect";
import { SqlClient } from "effect/sql";
import type { SqlError } from "effect/sql";

export class GrabTorrentsError extends Schema.TaggedError<GrabTorrentsError>()(
	"GrabTorrentsError",
	{ reason: Schema.String, cause: Schema.optionalKey(Schema.Defect()) }
) {}

const MAX_CONNECTIONS = 2;

const Row = Schema.Struct({ grab: GrabId, hash: Schema.String });

const decodeRows = (rows: ReadonlyArray<unknown>) =>
	Schema.decodeUnknownEffect(Schema.Array(Row))(rows).pipe(
		Effect.mapError(
			(cause) =>
				new GrabTorrentsError({
					reason: "The record of grabbed torrents could not be read",
					cause,
				})
		)
	);

const unavailable = (cause: SqlError.SqlError) =>
	Effect.fail(
		new GrabTorrentsError({
			reason: "The record of grabbed torrents did not answer",
			cause,
		})
	);

const createTable = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;

	yield* sql.withTransaction(
		Effect.gen(function* () {
			yield* sql`SELECT pg_advisory_xact_lock(hashtext('prosody_grab_torrents'))`;
			yield* sql`CREATE TABLE IF NOT EXISTS prosody_grab_torrents (
				grab TEXT PRIMARY KEY,
				hash TEXT NOT NULL,
				created_at BIGINT NOT NULL
			)`;
			yield* sql`CREATE INDEX IF NOT EXISTS prosody_grab_torrents_hash ON prosody_grab_torrents (hash)`;
		})
	);
});

const tableAt = (url: Redacted.Redacted) =>
	Layer.effectDiscard(createTable).pipe(
		Layer.provideMerge(PgClient.layer({ url, maxConnections: MAX_CONNECTIONS }))
	);

const databaseUrl = Config.option(
	Config.Redacted("PROSODY_DATABASE_URL").pipe(
		Config.orElse(() => Config.Redacted("CLUSTER_DATABASE_URL"))
	)
);

export class GrabTorrentsDatabase extends Context.Service<
	GrabTorrentsDatabase,
	{
		readonly sql: Effect.Effect<SqlClient.SqlClient, GrabTorrentsError>;
	}
>()("@prosody/server/GrabTorrentsDatabase", {
	make: Effect.gen(function* () {
		const url = yield* databaseUrl;

		const ready = yield* SynchronizedRef.make(
			Option.none<SqlClient.SqlClient>()
		);

		const connect = Effect.gen(function* () {
			if (Option.isNone(url)) {
				return yield* new GrabTorrentsError({
					reason:
						"Neither PROSODY_DATABASE_URL nor CLUSTER_DATABASE_URL is set",
				});
			}

			const attempt = yield* Scope.make();

			const context = yield* Layer.buildWithScope(
				tableAt(url.value),
				attempt
			).pipe(Effect.onError(() => Scope.close(attempt, Exit.void)));

			return Context.get(context, SqlClient.SqlClient);
		});

		const sql = SynchronizedRef.modifyEffect(ready, (current) =>
			Option.match(current, {
				onSome: (client) => Effect.succeed([client, current] as const),
				onNone: () =>
					Effect.map(
						connect,
						(client) => [client, Option.some(client)] as const
					),
			})
		).pipe(
			Effect.tapError((cause) =>
				Effect.logError("the record of grabbed torrents is not ready", {
					cause,
				})
			),
			Effect.catchTag("SqlError", unavailable),
			Effect.withSpan("GrabTorrentsDatabase.sql")
		);

		return { sql };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export class GrabTorrents extends Context.Service<
	GrabTorrents,
	{
		readonly remember: (
			grab: GrabId,
			hash: string
		) => Effect.Effect<void, GrabTorrentsError>;
		readonly hashOf: (
			grab: GrabId
		) => Effect.Effect<Option.Option<string>, GrabTorrentsError>;
		readonly all: Effect.Effect<
			ReadonlyMap<string, ReadonlyArray<GrabId>>,
			GrabTorrentsError
		>;
		readonly forget: (grab: GrabId) => Effect.Effect<void, GrabTorrentsError>;
	}
>()("@prosody/server/GrabTorrents", {
	make: Effect.gen(function* () {
		const database = yield* GrabTorrentsDatabase;

		const remember = Effect.fn("GrabTorrents.remember")(
			function* (grab: GrabId, hash: string) {
				const sql = yield* database.sql;
				const now = yield* Clock.currentTimeMillis;

				yield* sql`INSERT INTO prosody_grab_torrents (grab, hash, created_at) VALUES (${grab}, ${hash.toLowerCase()}, ${now}) ON CONFLICT (grab) DO UPDATE SET hash = EXCLUDED.hash, created_at = EXCLUDED.created_at`;
			},
			Effect.catchTag("SqlError", unavailable)
		);

		const hashOf = Effect.fn("GrabTorrents.hashOf")(
			function* (grab: GrabId) {
				const sql = yield* database.sql;

				const rows =
					yield* sql`SELECT grab, hash FROM prosody_grab_torrents WHERE grab = ${grab}`.pipe(
						Effect.flatMap(decodeRows)
					);

				return Option.map(Option.fromUndefinedOr(rows[0]), ({ hash }) => hash);
			},
			Effect.catchTag("SqlError", unavailable)
		);

		const all = Effect.gen(function* () {
			const sql = yield* database.sql;

			const rows =
				yield* sql`SELECT grab, hash FROM prosody_grab_torrents ORDER BY created_at, grab`.pipe(
					Effect.flatMap(decodeRows)
				);

			const byHash = new Map<string, Array<GrabId>>();

			for (const { grab, hash } of rows) {
				const list = byHash.get(hash);

				if (list === undefined) {
					byHash.set(hash, [grab]);
				} else {
					list.push(grab);
				}
			}

			return byHash;
		}).pipe(
			Effect.catchTag("SqlError", unavailable),
			Effect.withSpan("GrabTorrents.all")
		);

		const forget = Effect.fn("GrabTorrents.forget")(
			function* (grab: GrabId) {
				const sql = yield* database.sql;

				yield* sql`DELETE FROM prosody_grab_torrents WHERE grab = ${grab}`;
			},
			Effect.catchTag("SqlError", unavailable)
		);

		return { remember, hashOf, all, forget };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(GrabTorrentsDatabase.layer)
	);
}
