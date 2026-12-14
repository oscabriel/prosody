import { Schema } from "effect";

import { Release } from "./Release.ts";

export const WantedFormat = Schema.Literals(["both", "text", "audio"]);

export type WantedFormat = typeof WantedFormat.Type;

export const WantedKind = Release.fields.kind;

export type WantedKind = typeof WantedKind.Type;

export const kindsOf = (format: WantedFormat): ReadonlyArray<WantedKind> =>
	format === "both" ? ["text", "audio"] : [format];

export const missingOf = (
	format: WantedFormat,
	shelved: ReadonlyArray<WantedKind>
): ReadonlyArray<WantedKind> =>
	kindsOf(format).filter((kind) => !shelved.includes(kind));

export const isFulfilled = (
	format: WantedFormat,
	shelved: ReadonlyArray<WantedKind>
): boolean => missingOf(format, shelved).length === 0;

export const stillWanted = <A extends { readonly kind: WantedKind }>(
	format: WantedFormat,
	shelved: ReadonlyArray<WantedKind>,
	releases: ReadonlyArray<A>
): ReadonlyArray<A> => {
	const missing = missingOf(format, shelved);

	return releases.filter(({ kind }) => missing.includes(kind));
};

interface Holding {
	readonly text: string | null;
	readonly audio: string | null;
}

export const heldIn = (holdings: ReadonlyArray<Holding>): Array<WantedKind> =>
	kindsOf("both").filter((kind) =>
		holdings.some((holding) => holding[kind] !== null)
	);
