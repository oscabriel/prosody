import { comparableName } from "@prosody/domain/Library/Catalogue";
import type {
	AuthorSeriesGroup,
	AuthorWork,
	AuthorWorkKind,
	SeriesPosition,
} from "@prosody/domain/Library/Catalogue";

export interface FoundWork extends Omit<AuthorWork, "kind" | "series"> {
	readonly series: ReadonlyArray<SeriesPosition>;
	readonly isCompilation: boolean;
}

export interface ClassifiedWorks {
	readonly series: ReadonlyArray<AuthorSeriesGroup>;
	readonly standalone: ReadonlyArray<AuthorWork>;
	readonly extras: ReadonlyArray<AuthorWork>;
}

const COMPILATION =
	/\b(?:box(?:ed)?\s*set|omnibus|collection|anthology|complete\s+series|trilogy|books?\s+\d+\s*[-–]\s*\d+|\d+-book\s+set)\b/iu;

const EXTRA =
	/\b(?:study\s+guide|summary\s+of|companion\s+guide|colou?ring\s+book|workbook|sampler|excerpt)\b/iu;

const SEVERAL = /\d\s*[-–]\s*\d/u;

const kindOf = (
	{ title, isCompilation }: FoundWork,
	series: SeriesPosition | null
): AuthorWorkKind => {
	if (EXTRA.test(title)) {
		return "extra";
	}

	return isCompilation ||
		COMPILATION.test(title) ||
		SEVERAL.test(series?.position ?? "")
		? "compilation"
		: "book";
};

const earliest = (a: number | null, b: number | null): number | null =>
	a === null || b === null ? (a ?? b) : Math.min(a, b);

const joined = (kept: FoundWork, again: FoundWork): FoundWork => ({
	key: kept.key,
	title: kept.title,
	year: earliest(kept.year, again.year),
	releaseDate: kept.releaseDate ?? again.releaseDate,
	cover: kept.cover ?? again.cover,
	series: kept.series.length > 0 ? kept.series : again.series,
	isCompilation: kept.isCompilation && again.isCompilation,
	asin: kept.asin ?? again.asin,
	openLibrary: kept.openLibrary ?? again.openLibrary,
});

const distinctWorks = (
	works: ReadonlyArray<FoundWork>
): ReadonlyArray<FoundWork> => {
	const byTitle = new Map<string, FoundWork>();

	for (const work of works) {
		const name = comparableName(work.title);
		const title = name === "" ? work.title : name;
		const kept = byTitle.get(title);

		byTitle.set(title, kept === undefined ? work : joined(kept, work));
	}

	return [...byTitle.values()];
};

export const enrichedWorks = (
	works: ReadonlyArray<FoundWork>,
	recorded: ReadonlyArray<FoundWork>
): ReadonlyArray<FoundWork> => {
	const byTitle = new Map(
		distinctWorks(recorded).flatMap(
			(work): ReadonlyArray<[string, FoundWork]> => {
				const key = comparableName(work.title);

				return key === "" ? [] : [[key, work]];
			}
		)
	);

	return works.map((work) => {
		const key = comparableName(work.title);
		const match = key === "" ? undefined : byTitle.get(key);

		return match === undefined
			? work
			: {
					...work,
					releaseDate: work.releaseDate ?? match.releaseDate,
					cover: work.cover ?? match.cover,
					series: work.series.length > 0 ? work.series : match.series,
				};
	});
};

const isNumbered = ({ position }: SeriesPosition): boolean =>
	/\d/u.test(position ?? "");

const placeIn = (series: SeriesPosition | null): number => {
	const place = /\d+(?:\.\d+)?/u.exec(series?.position ?? "")?.[0];

	return place === undefined ? Number.POSITIVE_INFINITY : Number(place);
};

const compare = (a: number, b: number): number => (a === b ? 0 : a - b);

const byTitle = (a: AuthorWork, b: AuthorWork): number =>
	a.title.localeCompare(b.title, "en");

const inOrder = (a: AuthorWork, b: AuthorWork): number =>
	compare(placeIn(a.series), placeIn(b.series)) ||
	compare(
		a.year ?? Number.POSITIVE_INFINITY,
		b.year ?? Number.POSITIVE_INFINITY
	) ||
	byTitle(a, b);

const newestFirst = (a: AuthorWork, b: AuthorWork): number =>
	compare(
		b.year ?? Number.NEGATIVE_INFINITY,
		a.year ?? Number.NEGATIVE_INFINITY
	) || byTitle(a, b);

const mainSeriesIn = (works: ReadonlyArray<FoundWork>) => {
	const members = new Map<string, number>();

	for (const { name } of works.flatMap(({ series }) => series)) {
		const key = comparableName(name);

		members.set(key, (members.get(key) ?? 0) + 1);
	}

	const sizeOf = ({ name }: SeriesPosition): number =>
		members.get(comparableName(name)) ?? 0;

	return ({ series }: FoundWork): SeriesPosition | null => {
		const numbered = series.filter(isNumbered);
		const choices = numbered.length > 0 ? numbered : series;

		return choices.toSorted((a, b) => sizeOf(b) - sizeOf(a))[0] ?? null;
	};
};

export const classifyAuthorWorks = (
	found: ReadonlyArray<FoundWork>
): ClassifiedWorks => {
	const distinct = distinctWorks(found);
	const mainSeriesOf = mainSeriesIn(distinct);
	const groups = new Map<string, { name: string; works: Array<AuthorWork> }>();
	const standalone: Array<AuthorWork> = [];
	const extras: Array<AuthorWork> = [];

	for (const each of distinct) {
		const series = mainSeriesOf(each);

		const work: AuthorWork = {
			key: each.key,
			title: each.title,
			year: each.year,
			releaseDate: each.releaseDate,
			cover: each.cover,
			series,
			kind: kindOf(each, series),
			asin: each.asin,
			openLibrary: each.openLibrary,
		};

		if (work.kind !== "book") {
			extras.push(work);
		} else if (series === null) {
			standalone.push(work);
		} else {
			const key = comparableName(series.name);
			const group = groups.get(key);

			if (group === undefined) {
				groups.set(key, { name: series.name, works: [work] });
			} else {
				group.works.push(work);
			}
		}
	}

	return {
		series: Array.from(groups.values(), ({ name, works }) => ({
			name,
			works: works.toSorted(inOrder),
		})),
		standalone: standalone.toSorted(newestFirst),
		extras: extras.toSorted(newestFirst),
	};
};

const wordsOf = (name: string): string =>
	comparableName(name).split(" ").toSorted().join(" ");

export const isNamed = (
	asked: string,
	names: ReadonlyArray<string>
): boolean => {
	const words = wordsOf(asked);

	return words !== "" && names.some((name) => wordsOf(name) === words);
};
