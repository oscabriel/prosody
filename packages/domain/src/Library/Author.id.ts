import { Schema } from "effect";

export const AuthorId = Schema.String.check(
	Schema.isPattern(/^(?:hc|ol|au)-[a-zA-Z0-9_-]{1,80}$/u)
).pipe(Schema.brand("AuthorId"));

export type AuthorId = typeof AuthorId.Type;
