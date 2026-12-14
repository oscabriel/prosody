import type { WantedBook } from "@prosody/domain/Acquisition/Wanted.view";
import {
	kindsOf,
	missingOf,
	WantedFormat,
} from "@prosody/domain/Acquisition/WantedFormat";
import type { WantedKind } from "@prosody/domain/Acquisition/WantedFormat";
import { Option } from "effect";

import type { HubShared } from "./HubContract.ts";

export type Edition = WantedKind;

export const EDITIONS: ReadonlyArray<Edition> = kindsOf("both");

export const FORMATS: ReadonlyArray<WantedFormat> = WantedFormat.literals;

export const DEFAULT_FORMAT: WantedFormat = "both";

export const FORMAT_LABEL: Readonly<Record<WantedFormat, string>> = {
	both: "Both",
	text: "Ebook",
	audio: "Audiobook",
};

export const EDITION_LABEL: Readonly<Record<Edition, string>> = {
	text: "Ebook",
	audio: "Audiobook",
};

export type WantStatus = "wanted" | "needsText" | "needsAudio" | "fulfilled";

export const STATUS_LABEL: Readonly<Record<WantStatus, string>> = {
	wanted: "Wanted",
	needsText: "Needs ebook",
	needsAudio: "Needs audiobook",
	fulfilled: "Fulfilled",
};

export const formatOf = (book: WantedBook): WantedFormat =>
	book.format ?? DEFAULT_FORMAT;

const onTheShelfOf = (hub: HubShared, work: string): ReadonlyArray<Edition> =>
	Option.match(hub.shelf, {
		onNone: () => [],
		onSome: ({ works }) => {
			const entry = works[work];

			return entry === undefined
				? []
				: EDITIONS.filter((edition) => entry[edition]);
		},
	});

const grabbedOntoShelfOf = (
	hub: HubShared,
	work: string
): ReadonlyArray<Edition> =>
	Option.match(hub.wanted, {
		onNone: () => [],
		onSome: ({ grabs }) =>
			Object.values(grabs)
				.filter((grabbed) => grabbed.work === work)
				.flatMap((grabbed) =>
					grabbed.shelf === null
						? []
						: [grabbed.release.kind, ...onTheShelfOf(hub, grabbed.shelf.work)]
				),
	});

export const ownedOf = (
	hub: HubShared,
	work: string,
	book: WantedBook
): ReadonlyArray<Edition> => {
	const recorded = book.shelved ?? [];
	const held = book.holder === undefined ? [] : onTheShelfOf(hub, book.holder);

	const owned = new Set([
		...recorded,
		...onTheShelfOf(hub, work),
		...held,
		...grabbedOntoShelfOf(hub, work),
	]);

	return EDITIONS.filter((edition) => owned.has(edition));
};

export const isOnTheShelf = (
	hub: HubShared,
	work: string,
	owned: ReadonlyArray<Edition>
): boolean =>
	owned.length > 0 ||
	Option.exists(hub.shelf, ({ works }) => works[work] !== undefined);

export const neededOf = missingOf;

export const wantStatusOf = (
	format: WantedFormat,
	owned: ReadonlyArray<Edition>
): WantStatus => {
	const needed = neededOf(format, owned);

	if (needed.length === 0) {
		return "fulfilled";
	}

	if (format === "both" && needed.length === 1) {
		return needed[0] === "text" ? "needsText" : "needsAudio";
	}

	return "wanted";
};

const editionsOf = (editions: ReadonlyArray<Edition>): string =>
	editions.map((edition) => EDITION_LABEL[edition].toLowerCase()).join(" and ");

export const soughtEditionsOf = (format: WantedFormat): string =>
	format === "both"
		? "the ebook and the audiobook"
		: `the ${EDITION_LABEL[format].toLowerCase()}`;

export const formatNoteOf = (
	format: WantedFormat,
	owned: ReadonlyArray<Edition>
): string => {
	const asked = `Wants ${soughtEditionsOf(format)}`;

	return owned.length === 0
		? asked
		: `${asked} · ${editionsOf(owned)} on the shelf`;
};
