import {
	Indexer,
	IndexerFailed,
} from "@prosody/domain/Acquisition/Indexer.external";
import type { Release } from "@prosody/domain/Acquisition/Release";
import type { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import { kindsOf } from "@prosody/domain/Acquisition/WantedFormat";
import { comparableName } from "@prosody/domain/Library/Catalogue";
import {
	Cause,
	Config,
	DateTime,
	Effect,
	Layer,
	Option,
	Predicate,
	Redacted,
	Schema,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

const AUDIOBOOKS = 3030;

const EBOOKS = 7020;

const OFFERS = 10;

const SEARCH_TIME = "1 minute";

const ANSWER_TIME = "3 seconds";

const TORRENT_INDEXERS = -2;

const HISTORY_PAGE = 100;

const INDEXER_QUERY = 2;

export const Found = Schema.Struct({
	guid: Schema.String,
	indexerId: Schema.Int,
	indexer: Schema.String,
	title: Schema.String,
	size: Schema.Finite,
	seeders: Schema.optionalKey(Schema.NullOr(Schema.Int)),
	publishDate: Schema.String,
	infoUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
	downloadUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
	categories: Schema.Array(Schema.Struct({ id: Schema.Int })),
	protocol: Schema.optionalKey(Schema.String),
});

export type Found = typeof Found.Type;

const kindOfCategory = (id: number): Release["kind"] | undefined => {
	if (id >= 3000 && id < 4000) {
		return "audio";
	}

	return id >= 7000 && id < 8000 ? "text" : undefined;
};

const AUDIO_TOKEN =
	/(?<![\p{L}\p{N}])(?:m4b|m4a|mp3|aax|audio\s*books?|audible|flac|narrated\s+by|\d{2,3}\s*kbps)(?![\p{L}\p{N}])|[[(/]\s*opus\s*[/\])]/iu;

const TEXT_TOKEN =
	/(?<![\p{L}\p{N}])(?:epub|azw3?|mobi|kfx|pdf|e-?books?|cbz|cbr|djvu)(?![\p{L}\p{N}])/iu;

const categoryKindOf = (found: Found): Release["kind"] | undefined => {
	const kinds = new Set(found.categories.map(({ id }) => kindOfCategory(id)));

	if (kinds.has("audio")) {
		return "audio";
	}

	return kinds.has("text") ? "text" : undefined;
};

export const kindOf = (found: Found): Release["kind"] | undefined => {
	const filed = categoryKindOf(found);
	const hasAudio = AUDIO_TOKEN.test(found.title);
	const hasText = TEXT_TOKEN.test(found.title);

	if (filed === undefined || hasAudio === hasText) {
		return filed;
	}

	return hasAudio ? "audio" : "text";
};

const ENGLISH = new Set(["english", "eng", "en"]);

const FOREIGN = new Set(
	[
		"spanish espanol castellano es spa esp",
		"french francais fr fre fra vf vff vostfr",
		"german deutsch de ger deu",
		"italian italiano ita",
		"portuguese portugues pt por",
		"russian ru rus",
		"dutch nederlands nl dut nld",
		"polish polski pl pol",
		"swedish svenska sv swe",
		"norwegian norsk nor",
		"danish dansk da dan",
		"finnish suomi fi fin",
		"czech cestina cs cze",
		"turkish turkce tr tur",
		"japanese ja jpn",
		"chinese zh chi",
		"korean ko kor",
		"arabic ar ara",
		"ukrainian ukr",
		"greek el gre",
		"hebrew heb",
		"hungarian hu hun",
		"romanian ro rum",
		"catalan",
	].flatMap((names) => names.split(" "))
).add("pt br");

const BRACKETED = /[[({](?<inside>[^[\](){}]+)[\])}]/gu;

const NATIVE_FOREIGN =
	/(?<![\p{L}\p{N}])(?:espa[nñ]ol|fran[cç]ais|deutsch|italiano|portugu[eê]s|nederlands|polski|svenska|[cč]e[sš]tina|t[uü]rk[cç]e)(?![\p{L}\p{N}])/iu;

const NON_LATIN =
	/[\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Greek}]/u;

const SHORTEST_IN_PROSE = 3;

const tagsOf = (title: string): ReadonlyArray<string> =>
	[...title.matchAll(BRACKETED)]
		.flatMap((match) => (match.groups?.inside ?? "").split(/[/|;+&]/u))
		.flatMap((part) => {
			const tags = part
				.split(",")
				.map((tag) =>
					comparableName(tag).replace(/ (?:edition|version|language)$/u, "")
				);

			return tags.length === 1
				? tags
				: tags.filter((tag) => tag.length >= SHORTEST_IN_PROSE);
		});

const isForeign = (text: string): boolean => {
	const tags = tagsOf(text);

	if (tags.some((tag) => ENGLISH.has(tag))) {
		return false;
	}

	return (
		NON_LATIN.test(text) ||
		NATIVE_FOREIGN.test(text.normalize("NFC")) ||
		tags.some((tag) => FOREIGN.has(tag))
	);
};

export const languageRankOf = (title: string, query: string): 0 | 1 =>
	!isForeign(query) && isForeign(title) ? 1 : 0;

const KINDS: ReadonlyArray<Release["kind"]> = ["audio", "text"];

const CATEGORY = { audio: AUDIOBOOKS, text: EBOOKS } as const;

const wantedKinds = (format: WantedFormat): Array<Release["kind"]> =>
	KINDS.filter((kind) => kindsOf(format).includes(kind));

const categoriesOf = (format: WantedFormat): Array<number> =>
	wantedKinds(format).map((kind) => CATEGORY[kind]);

const failed = (reason: string) => new IndexerFailed({ reason });

const linkOf = (found: Found): string | undefined => {
	if (found.downloadUrl === undefined || found.downloadUrl === null) {
		return undefined;
	}

	const link = URL.parse(found.downloadUrl);

	if (
		link === null ||
		(link.protocol !== "https:" && link.protocol !== "http:")
	) {
		return undefined;
	}

	link.searchParams.delete("apikey");

	return `${link.pathname}${link.search}`;
};

export const releasesOf = (
	results: ReadonlyArray<Found>,
	format: WantedFormat = "both",
	query = ""
): Array<Release> => {
	const kinds = wantedKinds(format);

	const inOrder = (a: Release, b: Release) =>
		languageRankOf(a.title, query) - languageRankOf(b.title, query) ||
		b.seeders - a.seeders;

	const releases = results
		.flatMap((found) => {
			const kind = kindOf(found);
			const link = linkOf(found);

			const isTorrent =
				found.protocol === undefined || found.protocol === "torrent";

			return kind === undefined ||
				!kinds.includes(kind) ||
				link === undefined ||
				!isTorrent
				? []
				: [
						{
							id: `${found.indexerId}_${found.guid}`,
							indexer: found.indexer,
							title: found.title,
							kind,
							bytes: found.size,
							seeders: found.seeders ?? 0,
							published: found.publishDate,
							page: found.infoUrl ?? null,
							link,
						},
					];
		})
		.toSorted(inOrder);

	const most = (kind: Release["kind"]) =>
		releases.filter((release) => release.kind === kind).slice(0, OFFERS);

	return kinds.flatMap(most).toSorted(inOrder);
};

export const NOT_SET_UP = "Fetching is not set up on this host";

export const ProwlarrSettings = Config.all({
	url: Config.String("INDEXER_URL").pipe(Config.withDefault("")),
	key: Config.Redacted("INDEXER_API_KEY").pipe(
		Config.withDefault(Redacted.make(""))
	),
});

const settings = Effect.gen(function* () {
	const set = yield* Effect.orDie(ProwlarrSettings);

	return set.url === "" ? yield* failed(NOT_SET_UP) : set;
});

export const torrentOf = Effect.fn("Prowlarr.torrent")(function* (
	link: string
) {
	const { url, key } = yield* settings;
	const client = yield* HttpClient.HttpClient;

	const response = yield* client
		.get(`${url}${link}`, { headers: { "X-Api-Key": Redacted.value(key) } })
		.pipe(
			Effect.timeout(SEARCH_TIME),
			Effect.mapError(() => failed("The indexer did not answer"))
		);

	if (response.status !== 200) {
		return yield* failed(
			`The indexer could not fetch the release: it answered ${response.status}`
		);
	}

	const bytes = yield* response.arrayBuffer.pipe(
		Effect.mapError(() => failed("The indexer's release could not be read"))
	);

	return new Uint8Array(bytes);
});

const Category = Schema.Struct({
	id: Schema.Int,
	subCategories: Schema.optionalKey(
		Schema.NullOr(Schema.Array(Schema.Struct({ id: Schema.Int })))
	),
});

const Listed = Schema.Struct({
	id: Schema.Int,
	name: Schema.String,
	enable: Schema.Boolean,
	protocol: Schema.String,
	capabilities: Schema.optionalKey(
		Schema.NullOr(
			Schema.Struct({
				categories: Schema.optionalKey(Schema.NullOr(Schema.Array(Category))),
			})
		)
	),
});

type Listed = typeof Listed.Type;

const Paused = Schema.Struct({
	indexerId: Schema.Int,
	mostRecentFailure: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

type Paused = typeof Paused.Type;

const Queried = Schema.Struct({
	indexerId: Schema.Int,
	date: Schema.String,
	successful: Schema.Boolean,
	eventType: Schema.String,
	data: Schema.optionalKey(
		Schema.NullOr(
			Schema.Struct({
				query: Schema.optionalKey(Schema.NullOr(Schema.String)),
				categories: Schema.optionalKey(Schema.NullOr(Schema.String)),
			})
		)
	),
});

type Queried = typeof Queried.Type;

const History = Schema.Struct({ records: Schema.Array(Queried) });

interface Evidence {
	readonly query: string;
	readonly format: WantedFormat;
	readonly since: DateTime.Utc;
	readonly indexers: ReadonlyArray<Listed>;
	readonly before: ReadonlyArray<Paused>;
	readonly after: ReadonlyArray<Paused>;
	readonly history: ReadonlyArray<Queried>;
}

interface Trouble {
	readonly eligible: number;
	readonly uncertain: boolean;
	readonly failed: ReadonlyArray<string>;
	readonly skipped: ReadonlyArray<string>;
}

const queryOf = (title: string, author: string): string =>
	[title, author]
		.flatMap((part) => (part.trim() === "" ? [] : [part.trim()]))
		.join(" ");

const plain = (text: string) =>
	text.trim().replaceAll(/\s+/gu, " ").toLowerCase();

const sameQuery = (a: string, b: string) => plain(a) === plain(b);

const failureOf = (paused: ReadonlyArray<Paused>, id: number) =>
	paused.find(({ indexerId }) => indexerId === id);

const searchesBooks = (indexer: Listed, format: WantedFormat): boolean => {
	const categories = indexer.capabilities?.categories;

	if (categories === undefined || categories === null) {
		return true;
	}

	const wanted = categoriesOf(format);
	const isSearched = ({ id }: { id: number }) => wanted.includes(id);

	return categories.some(
		(category) =>
			isSearched(category) || (category.subCategories ?? []).some(isSearched)
	);
};

const isForFormat = (entry: Queried, format: WantedFormat): boolean => {
	const recorded = (entry.data?.categories ?? "")
		.split(",")
		.flatMap((part) => (/^\s*\d+\s*$/u.test(part) ? [Number(part)] : []));

	if (recorded.length === 0) {
		return true;
	}

	const expected = categoriesOf(format);

	return (
		recorded.length === expected.length &&
		expected.every((id) => recorded.includes(id))
	);
};

const isThisSearch = (entry: Queried, evidence: Evidence): boolean =>
	sameQuery(entry.data?.query ?? "", evidence.query) &&
	isForFormat(entry, evidence.format);

const isSince = (since: DateTime.Utc) => (entry: Queried) =>
	Option.match(DateTime.make(entry.date), {
		onNone: () => false,
		onSome: (date) =>
			DateTime.toEpochMillis(date) >= DateTime.toEpochMillis(since),
	});

const troubleOf = (evidence: Evidence): Trouble => {
	const recent = evidence.history.filter(
		(entry) =>
			entry.eventType.toLowerCase() === "indexerquery" &&
			isSince(evidence.since)(entry)
	);

	const searching = evidence.indexers.filter(
		(indexer) =>
			indexer.enable &&
			indexer.protocol === "torrent" &&
			searchesBooks(indexer, evidence.format)
	);

	const verdicts = searching.map((indexer) => {
		const rows = recent.filter(({ indexerId }) => indexerId === indexer.id);

		const mine = rows.filter((entry) => isThisSearch(entry, evidence));

		const failedElsewhere = rows.some(
			(entry) => !entry.successful && !isThisSearch(entry, evidence)
		);

		const answered = mine.some(({ successful }) => successful);
		const was = failureOf(evidence.before, indexer.id);
		const now = failureOf(evidence.after, indexer.id);

		const failedSince =
			now !== undefined &&
			(was === undefined ||
				(now.mostRecentFailure ?? null) !== (was.mostRecentFailure ?? null));

		if (
			mine.some(({ successful }) => !successful) ||
			(failedSince && !failedElsewhere)
		) {
			return { name: indexer.name, verdict: "failed" as const };
		}

		if (answered) {
			return { name: indexer.name, verdict: "searched" as const };
		}

		return was === undefined
			? { name: indexer.name, verdict: "unknown" as const }
			: { name: indexer.name, verdict: "skipped" as const };
	});

	const named = (verdict: "failed" | "skipped") =>
		verdicts.filter((each) => each.verdict === verdict).map(({ name }) => name);

	return {
		eligible: searching.length,
		uncertain: verdicts.some(({ verdict }) => verdict === "unknown"),
		failed: named("failed"),
		skipped: named("skipped"),
	};
};

const listOf = (names: ReadonlyArray<string>) => names.join(", ");

const accountOf = (trouble: Trouble): string | undefined => {
	const parts: Array<string> = [];

	if (trouble.failed.length > 0) {
		parts.push(`${listOf(trouble.failed)} failed`);
	}

	if (trouble.skipped.length > 0) {
		const were = trouble.skipped.length === 1 ? "was" : "were";

		parts.push(
			`${listOf(trouble.skipped)} ${were} skipped after earlier failures`
		);
	}

	return parts.length === 0 ? undefined : parts.join(". ");
};

const unchecked = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	effect.pipe(
		Effect.timeout(ANSWER_TIME),
		Effect.asSome,
		Effect.catchCause((cause) => {
			const problem = Cause.squash(cause);

			return Effect.logWarning("the indexer's search could not be checked", {
				problem: Predicate.hasProperty(problem, "_tag")
					? String(problem._tag)
					: "unknown",
			}).pipe(Effect.as(Option.none<A>()));
		})
	);

const SEARCHED_FOR = {
	both: "audiobooks or ebooks",
	audio: "audiobooks",
	text: "ebooks",
} as const;

export const noIndexersFor = (format: WantedFormat): string =>
	`No enabled torrent indexer searches for ${SEARCHED_FOR[format]}`;

export const NO_INDEXERS = noIndexersFor("both");

export const UNCHECKED =
	"No offers found. Prosody could not confirm that every indexer answered.";

const answerOf = (
	releases: ReadonlyArray<Release>,
	trouble: Option.Option<Trouble>,
	format: WantedFormat
): Effect.Effect<
	{ releases: ReadonlyArray<Release>; note?: string },
	IndexerFailed
> =>
	Option.match(trouble, {
		onNone: () =>
			Effect.succeed(
				releases.length === 0 ? { releases, note: UNCHECKED } : { releases }
			),
		onSome: (found) => {
			const account = accountOf(found);

			if (releases.length > 0) {
				return Effect.succeed(
					account === undefined
						? { releases }
						: { releases, note: `Some offers may be missing. ${account}` }
				);
			}

			if (account !== undefined) {
				return Effect.fail(failed(`No offers found. ${account}`));
			}

			if (found.eligible === 0) {
				return Effect.fail(failed(noIndexersFor(format)));
			}

			return Effect.succeed(
				found.uncertain ? { releases, note: UNCHECKED } : { releases }
			);
		},
	});

export const ProwlarrIndexer = Indexer.toLayer(
	Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;

		const ask = (
			{ url, key }: { url: string; key: Redacted.Redacted },
			path: string,
			urlParams: Record<string, string | number | ReadonlyArray<number>> = {}
		) =>
			client
				.get(`${url}${path}`, {
					urlParams,
					headers: { "X-Api-Key": Redacted.value(key) },
				})
				.pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));

		const pausedNow = (set: { url: string; key: Redacted.Redacted }) =>
			ask(set, "/api/v1/indexerstatus").pipe(
				Effect.flatMap((response) =>
					HttpClientResponse.schemaBodyJson(Schema.Array(Paused))(
						response
					).pipe(
						Effect.map((paused) => ({ paused, date: response.headers.date }))
					)
				)
			);

		const diagnosed = Effect.fn("Prowlarr.diagnose")(function* (
			set: { url: string; key: Redacted.Redacted },
			query: string,
			format: WantedFormat,
			before: { paused: ReadonlyArray<Paused>; since: DateTime.Utc }
		) {
			const [indexers, after, history] = yield* Effect.all(
				[
					ask(set, "/api/v1/indexer").pipe(
						Effect.flatMap(
							HttpClientResponse.schemaBodyJson(Schema.Array(Listed))
						)
					),
					pausedNow(set),
					ask(set, "/api/v1/history", {
						page: 1,
						pageSize: HISTORY_PAGE,
						eventType: INDEXER_QUERY,
						sortKey: "date",
						sortDirection: "descending",
					}).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(History))),
				],
				{ concurrency: "unbounded" }
			);

			return troubleOf({
				query,
				format,
				since: before.since,
				indexers,
				before: before.paused,
				after: after.paused,
				history: history.records,
			});
		});

		return {
			search: Effect.fn("Prowlarr.search")(function* ({
				title,
				author,
				format = "both",
			}) {
				const set = yield* settings;
				const query = queryOf(title, author);

				if (query === "") {
					return yield* failed("There is nothing to search for");
				}

				const ourClock = yield* DateTime.now;

				const before = yield* unchecked(
					pausedNow(set).pipe(
						Effect.map(({ paused, date }) => ({
							paused,
							since: Option.getOrElse(
								Option.flatMap(Option.fromUndefinedOr(date), (header) =>
									DateTime.make(header)
								),
								() => ourClock
							),
						}))
					)
				);

				const trouble = Effect.fn("Prowlarr.trouble")(function* () {
					return Option.isNone(before)
						? Option.none<Trouble>()
						: yield* unchecked(diagnosed(set, query, format, before.value));
				});

				const response = yield* client
					.get(`${set.url}/api/v1/search`, {
						urlParams: {
							query,
							type: "search",
							categories: categoriesOf(format),
							indexerIds: [TORRENT_INDEXERS],
							limit: 100,
						},
						headers: { "X-Api-Key": Redacted.value(set.key) },
					})
					.pipe(
						Effect.timeout(SEARCH_TIME),
						Effect.mapError(() => failed("The indexer did not answer"))
					);

				if (response.status === 401) {
					return yield* failed("The indexer refused its API key");
				}

				if (response.status === 400) {
					const checked = yield* trouble();

					if (Option.exists(checked, (found) => found.eligible === 0)) {
						return yield* failed(noIndexersFor(format));
					}

					const account = Option.flatMap(checked, (found) =>
						Option.fromUndefinedOr(accountOf(found))
					);

					return yield* failed(
						Option.match(account, {
							onNone: () => "The indexer answered 400",
							onSome: (text) => `No indexer could search. ${text}`,
						})
					);
				}

				if (response.status !== 200) {
					return yield* failed(`The indexer answered ${response.status}`);
				}

				const results = yield* HttpClientResponse.schemaBodyJson(
					Schema.Array(Found)
				)(response).pipe(
					Effect.mapError(() =>
						failed("The indexer's answer could not be read")
					)
				);

				return yield* answerOf(
					releasesOf(results, format, query),
					yield* trouble(),
					format
				);
			}),
		};
	})
).pipe(Layer.provide(FetchHttpClient.layer));
