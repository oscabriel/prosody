import type { WantedBook } from "@prosody/domain/Acquisition/Wanted.view";
import { WantedKind } from "@prosody/domain/Acquisition/WantedFormat";
import { comparableName } from "@prosody/domain/Library/Catalogue";
import type { ShelfEntry } from "@prosody/domain/Library/Shelf.view";
import { shelfmarkOf } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Option, Schema } from "effect";
import { UiSchema } from "effect/ui";

import type { HubShared } from "./HubContract.ts";
import { EDITIONS, formatOf, neededOf, ownedOf } from "./WantStatus.ts";

export const CatalogueMatch = UiSchema.TaggedEnum({
	OnShelfBoth: { work: WorkId },
	OnShelfOne: { work: WorkId, owned: WantedKind, missing: WantedKind },
	AlreadyWanted: { work: Schema.String },
	Available: { work: Schema.NullOr(WorkId) },
});

export type CatalogueMatch = typeof CatalogueMatch.Type;

interface Shelved {
	readonly work: string;
	readonly entry: ShelfEntry;
}

interface Asked {
	readonly work: string;
	readonly book: WantedBook;
	readonly names: ReadonlyArray<string>;
}

const nameKeyOf = (title: string, author: string): string => {
	const name = comparableName(title);
	const by = comparableName(author);

	return name === "" || by === "" ? "" : `${by}/${name}`;
};

const shelvedIn = (hub: HubShared): ReadonlyArray<Shelved> =>
	Option.match(hub.shelf, {
		onNone: () => [],
		onSome: ({ works }) =>
			Object.entries(works).map(([work, entry]) => ({ work, entry })),
	});

const askedIn = (hub: HubShared): ReadonlyArray<Asked> =>
	Option.match(hub.wanted, {
		onNone: () => [],
		onSome: ({ wants, catalogue }) =>
			Object.entries(wants).map(([work, book]) => {
				const catalogued = catalogue[work];
				const given = nameKeyOf(book.title, book.author);

				return {
					work,
					book,
					names:
						catalogued === undefined
							? [given]
							: [given, nameKeyOf(catalogued.title, catalogued.author)],
				};
			}),
	});

const isMatched = (match: CatalogueMatch): boolean =>
	!CatalogueMatch.guards.Available(match) || match.work !== null;

export const catalogueMatcherOf = (hub: HubShared) => {
	const shelved = shelvedIn(hub);
	const asked = askedIn(hub);
	const byWork = new Map(shelved.map((held) => [held.work, held]));

	const byMark = new Map<string, Shelved>(
		shelved.map((held) => [held.entry.shelfmark, held])
	);

	const byName = new Map(
		shelved.map((held) => [
			nameKeyOf(held.entry.title, held.entry.author),
			held,
		])
	);

	const heldFor = (named: ReadonlyArray<Asked>): Shelved | undefined =>
		named
			.map(({ work, book }) => byWork.get(book.holder ?? work))
			.find((held) => held !== undefined);

	const matchOne = (title: string, author: string): CatalogueMatch => {
		const name = nameKeyOf(title, author);

		if (name === "") {
			return CatalogueMatch.Available({ work: null });
		}

		const isNamed = ({ names }: Asked): boolean => names.includes(name);

		const held =
			byMark.get(shelfmarkOf(author, title)) ??
			byName.get(name) ??
			heldFor(asked.filter(isNamed));

		if (held === undefined) {
			const first = asked.find(isNamed);

			return first === undefined
				? CatalogueMatch.Available({ work: null })
				: CatalogueMatch.AlreadyWanted({ work: first.work });
		}

		const work = WorkId.make(held.work);
		const owned = EDITIONS.find((edition) => held.entry[edition]);
		const missing = EDITIONS.find((edition) => !held.entry[edition]);

		if (missing === undefined) {
			return CatalogueMatch.OnShelfBoth({ work });
		}

		const waiting = asked.find(
			(want) =>
				(want.work === held.work ||
					want.book.holder === held.work ||
					isNamed(want)) &&
				neededOf(formatOf(want.book), ownedOf(hub, want.work, want.book)).some(
					(edition) => !held.entry[edition]
				)
		);

		if (waiting !== undefined) {
			return CatalogueMatch.AlreadyWanted({ work: waiting.work });
		}

		return owned === undefined
			? CatalogueMatch.Available({ work })
			: CatalogueMatch.OnShelfOne({ work, owned, missing });
	};

	return (
		title: string,
		author: string,
		aliases: ReadonlyArray<string> = []
	): CatalogueMatch => {
		for (const each of [author, ...aliases]) {
			const match = matchOne(title, each);

			if (isMatched(match)) {
				return match;
			}
		}

		return CatalogueMatch.Available({ work: null });
	};
};

export const matchCatalogueBook = (
	hub: HubShared,
	title: string,
	author: string,
	aliases: ReadonlyArray<string> = []
): CatalogueMatch => catalogueMatcherOf(hub)(title, author, aliases);

export const isLibraryReady = (hub: HubShared): boolean =>
	Option.isSome(hub.wanted) &&
	(Option.isSome(hub.shelf) || (hub.hasAnswered && Option.isNone(hub.error)));
