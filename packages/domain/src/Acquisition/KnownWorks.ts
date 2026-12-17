import { comparableName } from "../Library/Catalogue.ts";

interface Known {
	readonly knownKeys: ReadonlyArray<string>;
	readonly knownTitles: ReadonlyArray<string>;
}

interface Named {
	readonly key: string;
	readonly title: string;
}

const distinct = (values: ReadonlyArray<string>): ReadonlyArray<string> => [
	...new Set(values.filter((value) => value !== "")),
];

export const comparableTitles = (
	titles: ReadonlyArray<string>
): ReadonlyArray<string> => distinct(titles.map(comparableName));

export const knowing = (
	{ knownKeys, knownTitles }: Known,
	works: ReadonlyArray<Named>
): Known => ({
	knownKeys: distinct([...knownKeys, ...works.map(({ key }) => key)]),
	knownTitles: distinct([
		...knownTitles,
		...works.map(({ title }) => comparableName(title)),
	]),
});

export const unknownAmong = <A extends Named>(
	{ knownKeys, knownTitles }: Known,
	works: ReadonlyArray<A>
): ReadonlyArray<A> => {
	const keys = new Set(knownKeys);
	const titles = new Set(knownTitles);

	return works.filter(({ key, title }) => {
		const name = comparableName(title);

		if (keys.has(key) || titles.has(name)) {
			return false;
		}

		keys.add(key);

		if (name !== "") {
			titles.add(name);
		}

		return true;
	});
};
