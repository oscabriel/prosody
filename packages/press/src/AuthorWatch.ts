import type {
	NewRelease,
	ReleaseTiming,
} from "@prosody/domain/Acquisition/RecordAuthorReleases.command";
import type { WatchedAuthorTarget } from "@prosody/domain/Acquisition/WatchedAuthors.view";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import { comparableName } from "@prosody/domain/Library/Catalogue";
import type {
	AuthorBibliography,
	AuthorWork,
} from "@prosody/domain/Library/Catalogue";
import { SHELF } from "@prosody/domain/Library/Shelf.view";
import type { PressApi } from "@prosody/domain/PressApi.api";
import type { Catalogue } from "@prosody/server/Catalogue";
import { DateTime, Effect } from "effect";

type Model = Pick<
	Effect.Success<ReturnType<typeof PressApi.clientHttp>>,
	"RecordAuthorReleases"
> & {
	readonly WatchedAuthors: Pick<
		Effect.Success<ReturnType<typeof PressApi.clientHttp>>["WatchedAuthors"],
		"get"
	>;
};

type Bibliographies = Pick<Catalogue["Service"], "author">;

const BETWEEN_AUTHORS = "2 seconds";

interface Dated {
	readonly releaseDate: string | null;
	readonly year: number | null;
}

export const timingOf = (
	{ releaseDate, year }: Dated,
	now: DateTime.Utc
): ReleaseTiming => {
	const isUpcoming =
		releaseDate === null
			? year !== null && year > DateTime.getPartUtc(now, "year")
			: releaseDate > DateTime.formatIsoDateUtc(now);

	return isUpcoming ? "upcoming" : "outNow";
};

const isBacklist = (
	{ releaseDate, year }: Dated,
	watchedAt: number
): boolean => {
	const since = DateTime.getPartUtc(DateTime.makeUnsafe(watchedAt), "year") - 1;

	return (
		(year !== null && year < since) ||
		(releaseDate !== null && releaseDate < String(since))
	);
};

const booksOf = ({
	series,
	standalone,
}: AuthorBibliography): ReadonlyArray<AuthorWork> => [
	...series.flatMap(({ works }) => works),
	...standalone,
];

const releaseOf = (work: AuthorWork, timing: ReleaseTiming): NewRelease => ({
	key: work.key,
	title: work.title,
	releaseDate: work.releaseDate,
	year: work.year,
	cover: work.cover,
	series: work.series,
	timing,
});

export const foundSince = (
	page: AuthorBibliography,
	{ watchedAt, knownKeys, knownTitles, upcoming }: WatchedAuthorTarget,
	now: DateTime.Utc
) => {
	const keys = new Set(knownKeys);
	const titles = new Set(knownTitles);
	const upcomingByKey = new Map(upcoming.map((entry) => [entry.key, entry]));

	const upcomingByTitle = new Map(
		upcoming.flatMap((entry) =>
			entry.title === "" ? [] : [[entry.title, entry] as const]
		)
	);

	const additions: Array<NewRelease> = [];
	const promoted: Array<string> = [];
	const seenPromoted = new Set<string>();

	for (const work of booksOf(page)) {
		const titleKey = comparableName(work.title);

		const scheduled =
			upcomingByKey.get(work.key) ??
			(titleKey === "" ? undefined : upcomingByTitle.get(titleKey));

		if (scheduled !== undefined) {
			const effective: Dated = {
				releaseDate: work.releaseDate ?? scheduled.releaseDate,
				year: work.year ?? scheduled.year,
			};

			if (
				timingOf(effective, now) === "outNow" &&
				!seenPromoted.has(scheduled.key)
			) {
				seenPromoted.add(scheduled.key);
				promoted.push(scheduled.key);
			}
		} else if (
			!keys.has(work.key) &&
			(titleKey === "" || !titles.has(titleKey)) &&
			!isBacklist(work, watchedAt)
		) {
			additions.push(releaseOf(work, timingOf(work, now)));
		}
	}

	return { additions, promoted };
};

const watchAuthor = Effect.fn("Press.watchAuthor")(function* (
	press: Model,
	catalogue: Bibliographies,
	id: string,
	target: WatchedAuthorTarget
) {
	const author = AuthorId.make(id);
	const page = yield* catalogue.author(author);
	const now = yield* DateTime.now;
	const { additions, promoted } = foundSince(page, target, now);

	if (additions.length > 0 || promoted.length > 0) {
		yield* press.RecordAuthorReleases({ author, additions, promoted });
		yield* Effect.log("new releases from a watched author", {
			author,
			additions: additions.length,
			promoted: promoted.length,
		});
	}
});

export const watchAuthors = Effect.fn("Press.watchAuthors")(function* (
	press: Model,
	catalogue: Bibliographies
) {
	const watched = yield* press.WatchedAuthors.get(SHELF);
	const authors = Object.entries(watched?.authors ?? {});

	yield* Effect.forEach(
		authors,
		([id, target], index) =>
			Effect.sleep(index === 0 ? 0 : BETWEEN_AUTHORS).pipe(
				Effect.andThen(watchAuthor(press, catalogue, id, target)),
				Effect.catchCause(Effect.logWarning)
			),
		{ concurrency: 1, discard: true }
	);
});
