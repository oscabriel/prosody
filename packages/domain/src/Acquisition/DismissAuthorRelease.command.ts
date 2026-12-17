import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { AuthorId } from "../Library/Author.id.ts";
import { Forbidden, Session } from "../Session.middleware.ts";
import { NotWatching } from "./UnwatchAuthor.command.ts";

export class AuthorReleaseDismissed extends Domain.Event(
	"AuthorReleaseDismissed",
	{ key: Schema.String }
) {}

export class DismissAuthorRelease extends Domain.Command(
	"DismissAuthorRelease",
	{
		input: { author: AuthorId, key: Schema.String },
		middleware: [Session],
		events: [AuthorReleaseDismissed],
		rejects: [NotWatching, Forbidden],
	}
) {}
