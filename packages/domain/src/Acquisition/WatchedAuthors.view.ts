import * as Domain from "@alchemy.run/domain";
import { DateTime, Effect, Record, Schema } from "effect";

import { comparableName } from "../Library/Catalogue.ts";
import { SHELF, ShelfName } from "../Library/Shelf.view.ts";
import { AuthorWatch } from "./AuthorWatch.aggregate.ts";
import { knowing } from "./KnownWorks.ts";

export const UpcomingWork = Schema.Struct({
	key: Schema.String,
	title: Schema.String,
	releaseDate: Schema.NullOr(Schema.String),
	year: Schema.NullOr(Schema.Int),
});

export type UpcomingWork = typeof UpcomingWork.Type;

export const WatchedAuthorTarget = Schema.Struct({
	name: Schema.String,
	watchedAt: Schema.Finite,
	knownKeys: Schema.Array(Schema.String),
	knownTitles: Schema.Array(Schema.String),
	upcoming: Schema.Array(UpcomingWork).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
});

export type WatchedAuthorTarget = typeof WatchedAuthorTarget.Type;

const State = Schema.Struct({
	authors: Schema.Record(Schema.String, WatchedAuthorTarget),
});

type State = typeof State.Type;

const changed = (
	watched: State,
	author: string,
	change: (target: WatchedAuthorTarget) => WatchedAuthorTarget
): State => {
	const target = watched.authors[author];

	return target === undefined
		? watched
		: { authors: { ...watched.authors, [author]: change(target) } };
};

export class WatchedAuthors extends Domain.View("WatchedAuthors", {
	from: [AuthorWatch],
	key: ShelfName,
	keyOf: { AuthorWatch: () => SHELF },
	state: State,
	initial: { authors: {} },
	evolve: {
		AuthorWatched: (watched, e, { source, at }) => ({
			authors: {
				...watched.authors,
				[source.id]: {
					name: e.name,
					watchedAt: DateTime.toEpochMillis(at),
					knownKeys: e.knownKeys,
					knownTitles: e.knownTitles,
					upcoming: [],
				},
			},
		}),
		AuthorUnwatched: (watched, _e, { source }) => ({
			authors: Record.remove(watched.authors, source.id),
		}),
		AuthorReleaseDismissed: (watched, e, { source }) =>
			changed(watched, source.id, (target) => ({
				...target,
				upcoming: target.upcoming.filter((work) => work.key !== e.key),
			})),
		AuthorReleasesRecorded: (watched, e, { source }) =>
			changed(watched, source.id, (target) => ({
				...target,
				...knowing(target, e.additions),
				upcoming: [
					...target.upcoming.filter((work) => !e.promoted.includes(work.key)),
					...e.additions.flatMap(({ key, title, releaseDate, year, timing }) =>
						timing === "upcoming"
							? [{ key, title: comparableName(title), releaseDate, year }]
							: []
					),
				],
			})),
	},
}) {}

export const judgeWatchedAuthors = (_request: Domain.Read.Request<ShelfName>) =>
	Effect.void;

export const WatchedAuthorsLive = WatchedAuthors.toLayer(
	Effect.succeed(judgeWatchedAuthors)
);
