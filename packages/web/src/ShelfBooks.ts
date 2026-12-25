import type { WantedKind } from "@prosody/domain/Acquisition/WantedFormat";
import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import type { ImportKind } from "@prosody/domain/Import/Import.id";
import type { PersonalImportEntry } from "@prosody/domain/Import/Imports.view";
import type {
	Made,
	ShelfEntry,
	Sync,
} from "@prosody/domain/Library/Shelf.view";
import { editionToCopy } from "@prosody/domain/Reading/CopyEdition.command";
import type { Standing } from "@prosody/domain/Reading/Nightstand.view";
import type { Stage } from "@prosody/domain/Reading/Stage";
import { Option } from "effect";

import type { HubShared } from "./HubContract.ts";
import { creditOf, sourceNameOf } from "./ImportSource.ts";
import type { Copying, ShelfFilter, ShelfSort, ShelfUi } from "./Model.ts";
import { percentOf, sizeIn } from "./OnDevice.ts";

export type BookKind =
	| "synced"
	| "text"
	| "audio"
	| "pages"
	| "none"
	| "unknown";

export type BookState =
	| "ready"
	| "syncing"
	| "copying"
	| "failed"
	| "unpaired"
	| "unmade"
	| "none";

export interface Keeping {
	readonly done: number;
	readonly of: number;
}

export interface ShelfBook {
	readonly id: string;
	readonly title: string;
	readonly author: string;
	readonly kind: BookKind;
	readonly state: BookState;
	readonly opens: boolean;
	readonly stage: Stage;
	readonly at: number;
	readonly device: string;
	readonly progress: Option.Option<number>;
	readonly keptBytes: number;
	readonly keeping: Option.Option<Keeping>;
	readonly missing: Option.Option<WantedKind>;
	readonly isPersonal: boolean;
	readonly hasCover: boolean;
	readonly importKind: Option.Option<ImportKind>;
}

export type StatusTone = "muted" | "ok" | "danger";

export interface BookStatus {
	readonly text: string;
	readonly tone: StatusTone;
	readonly isKept: boolean;
}

export type ShelfSource = Pick<
	HubShared,
	"shelf" | "nightstand" | "copies" | "copying" | "imports" | "importMeta"
>;

export interface ShelfSift {
	readonly isOnline: boolean;
	readonly shelfUi: Pick<
		ShelfUi,
		"query" | "sort" | "filter" | "showAllOffline"
	>;
}

export interface FilterChip {
	readonly filter: ShelfFilter;
	readonly label: string;
}

interface Readiness {
	readonly kind: BookKind;
	readonly state: BookState;
	readonly opens: boolean;
}

const PAIR_STATE = {
	syncing: { state: "syncing", opens: true },
	synced: { state: "ready", opens: true },
	failed: { state: "failed", opens: true },
} as const;

const ALONE_STATE = {
	copying: { state: "copying", opens: false },
	made: { state: "ready", opens: true },
	failed: { state: "failed", opens: true },
} as const;

const readinessOf = (
	entry: ShelfEntry,
	sync: Sync | undefined,
	made: Made | undefined
): Readiness => {
	if (entry.text && entry.audio) {
		return sync === undefined
			? { kind: "synced", state: "unpaired", opens: false }
			: { kind: "synced", ...PAIR_STATE[sync.state] };
	}

	const alone = editionToCopy((kind) => entry[kind]);

	if (alone === undefined) {
		return { kind: "none", state: "none", opens: false };
	}

	return made === undefined
		? { kind: alone, state: "unmade", opens: false }
		: { kind: alone, ...ALONE_STATE[made.state] };
};

export const missingEditionOf = (
	entry: Pick<ShelfEntry, "text" | "audio">
): Option.Option<WantedKind> => {
	if (entry.text === entry.audio) {
		return Option.none();
	}

	return Option.some(entry.text ? "audio" : "text");
};

const keepingOf = (
	copying: Option.Option<Copying>,
	work: string
): Option.Option<Keeping> =>
	Option.map(
		Option.filter(
			copying,
			(active) => active.work === work && active.problem === null
		),
		({ done, of }) => ({ done, of })
	);

const UNOPENED: Standing = {
	stage: "unopened",
	at: 0,
	device: "",
	progress: null,
};

const IMPORT_STATE = {
	importing: { state: "copying", opens: false },
	ready: { state: "ready", opens: true },
	failed: { state: "failed", opens: true },
} as const;

const personalBooksOf = (
	model: ShelfSource,
	standings: Readonly<Record<string, Standing>>
): ReadonlyArray<ShelfBook> =>
	Option.match(model.imports, {
		onNone: (): Array<ShelfBook> => [],
		onSome: ({ items }) =>
			Object.values(items).map((entry: PersonalImportEntry) => {
				const meta = model.importMeta[entry.work];
				const standing = standings[entry.work] ?? UNOPENED;
				const kept = model.copies[entry.work];
				const title = meta?.title ?? kept?.title ?? "Saved text";

				const author =
					meta === undefined
						? (sourceNameOf(kept?.author ?? null) ?? "")
						: creditOf(meta);

				const readiness = IMPORT_STATE[entry.status];

				return {
					id: entry.work,
					title,
					author,
					kind: "text" as const,
					state: readiness.state,
					opens: readiness.opens || kept !== undefined,
					stage: standing.stage,
					at: Math.max(standing.at, entry.updatedAt),
					device: standing.device,
					progress: Option.fromNullOr(standing.progress),
					keptBytes: kept?.bytes ?? 0,
					keeping: keepingOf(model.copying, entry.work),
					missing: Option.none(),
					isPersonal: true,
					hasCover: meta?.hasCover ?? false,
					importKind: Option.some(entry.kind),
				};
			}),
	});

export const booksOf = (model: ShelfSource): ReadonlyArray<ShelfBook> => {
	const standings = Option.match(model.nightstand, {
		onNone: (): Readonly<Record<string, Standing>> => ({}),
		onSome: ({ works }) => works,
	});

	return Option.match(model.shelf, {
		onNone: () => {
			const personal = personalBooksOf(model, standings);
			const personalIds = new Set(personal.map((book) => book.id));

			const keptOnly = Object.entries(model.copies).flatMap(([id, copy]) => {
				if (personalIds.has(id)) {
					return [];
				}

				const standing = standings[id] ?? UNOPENED;

				return [
					{
						id,
						title: copy.title,
						author: isPersonalWork(id)
							? (sourceNameOf(copy.author) ?? "")
							: copy.author,
						kind: "unknown" as const,
						state: "ready" as const,
						opens: true,
						stage: standing.stage,
						at: standing.at,
						device: standing.device,
						progress: Option.fromNullOr(standing.progress),
						keptBytes: copy.bytes,
						keeping: Option.none(),
						missing: Option.none(),
						isPersonal: isPersonalWork(id),
						hasCover: !isPersonalWork(id),
						importKind: Option.none(),
					},
				];
			});

			return [...keptOnly, ...personal];
		},
		onSome: ({ works, syncs, copies }) => {
			const shared = Object.entries(works).map(([id, entry]) => {
				const standing = standings[id] ?? UNOPENED;

				return {
					id,
					title: entry.title,
					author: entry.author,
					...readinessOf(entry, syncs[id], copies[id]),
					stage: standing.stage,
					at: standing.at,
					device: standing.device,
					progress: Option.fromNullOr(standing.progress),
					keptBytes: model.copies[id]?.bytes ?? 0,
					keeping: keepingOf(model.copying, id),
					missing: missingEditionOf(entry),
					isPersonal: false,
					hasCover: true,
					importKind: Option.none(),
				};
			});

			return [...shared, ...personalBooksOf(model, standings)];
		},
	});
};

const GENERATION = /^(?:jr|sr|ii|iii|iv)\.?$/iu;

export const surnameOf = (author: string): string => {
	const parts = author.trim().split(/\s+/u);
	const last = parts.at(-1) ?? "";

	if (parts.length > 1 && GENERATION.test(last)) {
		return parts.at(-2) ?? last;
	}

	return last;
};

const byTitle = (a: ShelfBook, b: ShelfBook): number =>
	a.title.localeCompare(b.title);

const byAuthor = (a: ShelfBook, b: ShelfBook): number =>
	surnameOf(a.author).localeCompare(surnameOf(b.author)) ||
	a.author.localeCompare(b.author) ||
	byTitle(a, b);

const byRecent = (a: ShelfBook, b: ShelfBook): number =>
	b.at - a.at || byTitle(a, b);

const ORDER = { recent: byRecent, author: byAuthor, title: byTitle };

export const sortBooks = (
	books: ReadonlyArray<ShelfBook>,
	sort: ShelfSort
): ReadonlyArray<ShelfBook> => books.toSorted(ORDER[sort]);

export const isKept = (book: ShelfBook): boolean => book.keptBytes > 0;

export const needsAttention = (book: ShelfBook): boolean =>
	book.state === "failed" ||
	book.state === "syncing" ||
	book.state === "copying";

const FILTERS: Readonly<Record<ShelfFilter, (book: ShelfBook) => boolean>> = {
	all: () => true,
	books: (book) => !book.isPersonal,
	articles: (book) => Option.contains(book.importKind, "article"),
	posts: (book) => Option.contains(book.importKind, "post"),
	documents: (book) =>
		Option.contains(book.importKind, "document") ||
		Option.contains(book.importKind, "note"),
	synced: (book) => book.kind === "synced",
	text: (book) => book.kind === "text",
	audio: (book) => book.kind === "audio",
	pages: (book) => book.kind === "pages",
	kept: isKept,
	finished: (book) => book.stage === "finished",
	attention: needsAttention,
};

const isFound = (book: ShelfBook, query: string): boolean => {
	const sought = query.trim().toLowerCase();

	return (
		sought === "" ||
		book.title.toLowerCase().includes(sought) ||
		book.author.toLowerCase().includes(sought)
	);
};

export const isKeptOnly = (model: ShelfSift): boolean =>
	!model.isOnline && !model.shelfUi.showAllOffline;

export const isSifted = (model: ShelfSift): boolean =>
	model.shelfUi.query.trim() !== "" || model.shelfUi.filter !== "all";

export const listedBooks = (
	model: ShelfSift,
	books: ReadonlyArray<ShelfBook>
): ReadonlyArray<ShelfBook> => {
	const { query, filter, sort } = model.shelfUi;
	const keptOnly = isKeptOnly(model);

	return sortBooks(
		books.filter(
			(book) =>
				(!keptOnly || isKept(book)) &&
				FILTERS[filter](book) &&
				isFound(book, query)
		),
		sort
	);
};

export const nightstandBooks = (
	model: ShelfSift,
	books: ReadonlyArray<ShelfBook>
): ReadonlyArray<ShelfBook> => {
	if (isSifted(model)) {
		return [];
	}

	const keptOnly = isKeptOnly(model);

	return books
		.filter((book) => book.stage === "reading" && (!keptOnly || isKept(book)))
		.toSorted((a, b) => b.at - a.at);
};

export const isAvailable = (book: ShelfBook, isOnline: boolean): boolean =>
	book.opens && (isOnline || isKept(book));

export const keepingLabel = ({ done, of }: Keeping): string =>
	of > 0 ? `Keeping · ${percentOf(done, of)}%` : "Keeping…";

const muted = (text: string): Option.Option<BookStatus> =>
	Option.some({ text, tone: "muted", isKept: false });

const STATE_STATUS: Readonly<Record<BookState, Option.Option<BookStatus>>> = {
	ready: Option.none(),
	syncing: muted("Syncing…"),
	copying: muted("Copying…"),
	failed: Option.none(),
	unpaired: muted("Not paired"),
	unmade: muted("One edition"),
	none: muted("No editions"),
};

export const readOf = (book: ShelfBook): Option.Option<number> =>
	Option.map(
		Option.filter(book.progress, () => book.stage === "reading"),
		(progress) => Math.min(100, Math.max(1, Math.round(progress * 100)))
	);

const standingStatusOf = (book: ShelfBook): Option.Option<BookStatus> => {
	if (book.stage === "finished") {
		return Option.some({
			text: isKept(book) ? "Finished · Kept" : "Finished",
			tone: "ok",
			isKept: isKept(book),
		});
	}

	const read = Option.map(readOf(book), (percent) => `${percent}% read`);

	return isKept(book)
		? Option.some({
				text: Option.match(read, {
					onNone: () => "Kept",
					onSome: (text) => `${text} · Kept`,
				}),
				tone: "ok",
				isKept: true,
			})
		: Option.map(read, (text) => ({
				text,
				tone: "muted" as const,
				isKept: false,
			}));
};

export const statusOf = (
	book: ShelfBook,
	isOnline: boolean
): Option.Option<BookStatus> => {
	if (!isOnline && !isKept(book)) {
		return muted("Not on this device");
	}

	if (book.state === "failed") {
		return Option.some({
			text: book.kind === "synced" ? "Not synced" : "Not copied",
			tone: "danger",
			isKept: false,
		});
	}

	return Option.orElse(STATE_STATUS[book.state], () =>
		Option.orElse(
			Option.map(book.keeping, (keeping) => ({
				text: keepingLabel(keeping),
				tone: "muted" as const,
				isKept: false,
			})),
			() => standingStatusOf(book)
		)
	);
};

export const KIND_LABEL: Readonly<Record<BookKind, string>> = {
	synced: "Synced",
	text: "Text",
	audio: "Audio",
	pages: "Pages",
	none: "No editions",
	unknown: "",
};

export interface RowStatus {
	readonly text: string;
	readonly tone: StatusTone;
}

export const rowStatusOf = (book: ShelfBook, isOnline: boolean): RowStatus => {
	const kind: RowStatus = { text: KIND_LABEL[book.kind], tone: "muted" };

	return Option.match(statusOf(book, isOnline), {
		onNone: () => kind,
		onSome: ({ text, tone, isKept: hasKeptMark }) => {
			if (!hasKeptMark) {
				return { text, tone };
			}

			if (book.stage === "finished") {
				return { text: "Finished", tone: "ok" };
			}

			return Option.match(readOf(book), {
				onNone: () => kind,
				onSome: (percent) => ({ text: `${percent}% read`, tone: "muted" }),
			});
		},
	});
};

export interface KeptTotal {
	readonly count: number;
	readonly bytes: number;
}

export const keptTotalOf = (books: ReadonlyArray<ShelfBook>): KeptTotal => {
	const kept = books.filter(isKept);

	return {
		count: kept.length,
		bytes: kept.reduce((sum, book) => sum + book.keptBytes, 0),
	};
};

const PERSONAL_FILTERS: ReadonlySet<ShelfFilter> = new Set([
	"books",
	"articles",
	"posts",
	"documents",
]);

export const chipsOf = (
	books: ReadonlyArray<ShelfBook>,
	selected: ShelfFilter
): ReadonlyArray<FilterChip> => {
	const kept = keptTotalOf(books);
	const attention = books.filter(needsAttention).length;

	const hasPersonal =
		books.some((book) => book.isPersonal) || PERSONAL_FILTERS.has(selected);

	const chips: Array<FilterChip> = [{ filter: "all", label: "All" }];

	if (hasPersonal) {
		chips.push(
			{ filter: "books", label: "Books" },
			{ filter: "articles", label: "Articles" },
			{ filter: "posts", label: "Posts" },
			{ filter: "documents", label: "Documents" }
		);
	}

	chips.push(
		{ filter: "synced", label: "Synced" },
		{ filter: "text", label: "Text" },
		{ filter: "audio", label: "Audio" },
		{ filter: "pages", label: "Pages" },
		{
			filter: "kept",
			label:
				kept.count > 0
					? `On this device · ${kept.count} (${sizeIn(kept.bytes)})`
					: "On this device",
		},
		{ filter: "finished", label: "Finished" }
	);

	if (attention > 0 || selected === "attention") {
		chips.push({
			filter: "attention",
			label: `Needs attention · ${attention}`,
		});
	}

	return chips;
};

export const countOf = (count: number): string =>
	count === 1 ? "1 work" : `${count} works`;

export const offlineNotice = (
	books: ReadonlyArray<ShelfBook>,
	showsAll: boolean
): string => {
	const kept = keptTotalOf(books);

	if (kept.count === 0) {
		return "Offline — no books are kept on this device. Your place is kept locally and sent when you are back.";
	}

	const noun = kept.count === 1 ? "book" : "books";

	const lead = showsAll ? "Offline —" : "Offline — showing";

	return `${lead} ${kept.count} ${noun} kept on this device (${sizeIn(kept.bytes)}). Your place is kept locally and sent when you are back.`;
};
