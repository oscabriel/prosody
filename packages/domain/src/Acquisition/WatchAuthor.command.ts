import * as Domain from "@alchemy.run/domain";
import { Effect, Schema } from "effect";

import { AuthorId } from "../Library/Author.id.ts";
import { Forbidden, Session } from "../Session.middleware.ts";

const Watched = {
	name: Schema.String,
	aliases: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	image: Schema.NullOr(Schema.String),
	knownKeys: Schema.Array(Schema.String),
	knownTitles: Schema.Array(Schema.String),
};

export class AuthorWatched extends Domain.Event("AuthorWatched", Watched) {}

export class EmptyAuthorName extends Domain.Rejection(
	"EmptyAuthorName",
	{},
	{ httpApiStatus: 400 }
) {}

export class WatchAuthor extends Domain.Command("WatchAuthor", {
	input: { author: AuthorId, ...Watched },
	middleware: [Session],
	events: [AuthorWatched],
	rejects: [EmptyAuthorName, Forbidden],
}) {}
