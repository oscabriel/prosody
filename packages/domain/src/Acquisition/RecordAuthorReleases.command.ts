import * as Domain from "@alchemy.run/domain";
import { Schema } from "effect";

import { AuthorId } from "../Library/Author.id.ts";
import { SeriesPosition } from "../Library/Catalogue.ts";

export const ReleaseTiming = Schema.Literals(["upcoming", "outNow"]);

export type ReleaseTiming = typeof ReleaseTiming.Type;

export const NewRelease = Schema.Struct({
	key: Schema.String,
	title: Schema.String,
	releaseDate: Schema.NullOr(Schema.String),
	year: Schema.NullOr(Schema.Int),
	cover: Schema.NullOr(Schema.String),
	series: Schema.NullOr(SeriesPosition),
	timing: ReleaseTiming,
});

export type NewRelease = typeof NewRelease.Type;

export const DiscoveredWork = Schema.Struct({
	...NewRelease.fields,
	seenAt: Schema.Finite,
});

export type DiscoveredWork = typeof DiscoveredWork.Type;

interface Discovered {
	readonly key: string;
	readonly timing: ReleaseTiming;
}

const isPromoted = (
	{ key, timing }: Discovered,
	keys: ReadonlyArray<string>
): boolean => timing === "upcoming" && keys.includes(key);

export const promotedAmong = (
	discovered: ReadonlyArray<Discovered>,
	keys: ReadonlyArray<string>
): ReadonlyArray<string> =>
	discovered.flatMap((work) => (isPromoted(work, keys) ? [work.key] : []));

export const promoting = <A extends Discovered>(
	discovered: ReadonlyArray<A>,
	keys: ReadonlyArray<string>
): ReadonlyArray<A> =>
	discovered.map((work) =>
		isPromoted(work, keys) ? { ...work, timing: "outNow" as const } : work
	);

const Found = {
	additions: Schema.Array(NewRelease),
	promoted: Schema.Array(Schema.String),
};

export class AuthorReleasesRecorded extends Domain.Event(
	"AuthorReleasesRecorded",
	Found
) {}

export class RecordAuthorReleases extends Domain.Command(
	"RecordAuthorReleases",
	{
		input: { author: AuthorId, ...Found },
		events: [AuthorReleasesRecorded],
	}
) {}
