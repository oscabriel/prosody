import * as Domain from "@alchemy.run/domain";

import { AuthorId } from "../Library/Author.id.ts";
import { Forbidden, Session } from "../Session.middleware.ts";

export class AuthorUnwatched extends Domain.Event("AuthorUnwatched", {}) {}

export class NotWatching extends Domain.Rejection(
	"NotWatching",
	{},
	{ httpApiStatus: 409 }
) {}

export class UnwatchAuthor extends Domain.Command("UnwatchAuthor", {
	input: { author: AuthorId },
	middleware: [Session],
	events: [AuthorUnwatched],
	rejects: [NotWatching, Forbidden],
}) {}
