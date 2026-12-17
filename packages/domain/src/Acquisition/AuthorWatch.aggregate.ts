import * as Domain from "@alchemy.run/domain";
import { Effect, Schema } from "effect";

import { AuthorId } from "../Library/Author.id.ts";
import { asAdmin } from "../Session.middleware.ts";
import {
	AuthorReleaseDismissed,
	DismissAuthorRelease,
} from "./DismissAuthorRelease.command.ts";
import { comparableTitles, knowing, unknownAmong } from "./KnownWorks.ts";
import {
	AuthorReleasesRecorded,
	NewRelease,
	promotedAmong,
	promoting,
	RecordAuthorReleases,
} from "./RecordAuthorReleases.command.ts";
import {
	AuthorUnwatched,
	NotWatching,
	UnwatchAuthor,
} from "./UnwatchAuthor.command.ts";
import {
	AuthorWatched,
	EmptyAuthorName,
	WatchAuthor,
} from "./WatchAuthor.command.ts";

const State = Schema.Struct({
	isWatching: Schema.Boolean,
	name: Schema.String,
	aliases: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	image: Schema.NullOr(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	),
	knownKeys: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	knownTitles: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	discovered: Schema.Array(NewRelease).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
}).annotate({ identifier: "AuthorWatchState" });

export class AuthorWatch extends Domain.Aggregate("AuthorWatch", {
	id: AuthorId,
	state: State,
	initial: {
		isWatching: false,
		name: "",
		aliases: [],
		image: null,
		knownKeys: [],
		knownTitles: [],
		discovered: [],
	},
	commands: [
		WatchAuthor,
		UnwatchAuthor,
		DismissAuthorRelease,
		RecordAuthorReleases,
	],
	keyOf: (cmd) => cmd.author,
	decide: {
		WatchAuthor: Effect.fn(function* (watch, cmd) {
			yield* asAdmin;

			const name = cmd.name.trim();

			if (name === "") {
				return yield* new EmptyAuthorName();
			}

			return watch.isWatching
				? []
				: [
						new AuthorWatched({
							name,
							aliases: cmd.aliases,
							image: cmd.image,
							knownKeys: [...new Set(cmd.knownKeys)],
							knownTitles: comparableTitles(cmd.knownTitles),
						}),
					];
		}),
		UnwatchAuthor: Effect.fn(function* (watch) {
			yield* asAdmin;

			if (!watch.isWatching) {
				return yield* new NotWatching();
			}

			return [new AuthorUnwatched()];
		}),
		DismissAuthorRelease: Effect.fn(function* (watch, cmd) {
			yield* asAdmin;

			if (!watch.isWatching) {
				return yield* new NotWatching();
			}

			return watch.discovered.some(({ key }) => key === cmd.key)
				? [new AuthorReleaseDismissed({ key: cmd.key })]
				: [];
		}),
		RecordAuthorReleases: (watch, cmd) => {
			if (!watch.isWatching) {
				return [];
			}

			const additions = unknownAmong(watch, cmd.additions);
			const promoted = promotedAmong(watch.discovered, cmd.promoted);

			return additions.length === 0 && promoted.length === 0
				? []
				: [new AuthorReleasesRecorded({ additions, promoted })];
		},
	},
	evolve: {
		AuthorWatched: (_watch, e) => ({
			isWatching: true,
			name: e.name,
			aliases: e.aliases,
			image: e.image,
			knownKeys: e.knownKeys,
			knownTitles: e.knownTitles,
			discovered: [],
		}),
		AuthorUnwatched: (watch) => ({
			...watch,
			isWatching: false,
			discovered: [],
		}),
		AuthorReleaseDismissed: (watch, e) => ({
			...watch,
			discovered: watch.discovered.filter(({ key }) => key !== e.key),
		}),
		AuthorReleasesRecorded: (watch, e) => ({
			...watch,
			...knowing(watch, e.additions),
			discovered: [...promoting(watch.discovered, e.promoted), ...e.additions],
		}),
	},
}) {}
