import { Command, Component } from "@effect/ui";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option, Schema } from "effect";

import { APPEARANCE_STORE, paintTheme } from "./Theme.ts";
import type { Scheme } from "./Theme.ts";

export const ThemeMode = Schema.Literals(["auto", "light", "sepia", "dark"]);

export type ThemeMode = typeof ThemeMode.Type;

export const Leading = Schema.Literals(["1.45", "1.6", "1.8"]);

export type Leading = typeof Leading.Type;

export const Measure = Schema.Literals(["52ch", "64ch", "74ch"]);

export type Measure = typeof Measure.Type;

export const PageFit = Schema.Literals(["page", "width"]);

export type PageFit = typeof PageFit.Type;

export const PageTone = Schema.Literals(["original", "dimmed", "inverted"]);

export type PageTone = typeof PageTone.Type;

export const ReadingMode = Schema.Literals(["pages", "scroll"]);

export type ReadingMode = typeof ReadingMode.Type;

export const ReaderFont = Schema.Literals(["serif", "sans"]);

export type ReaderFont = typeof ReaderFont.Type;

export const ReaderAlign = Schema.Literals(["left", "justify"]);

export type ReaderAlign = typeof ReaderAlign.Type;

export const ShelfLayout = Schema.Literals(["grid", "list"]);

export type ShelfLayout = typeof ShelfLayout.Type;

export const Appearance = Schema.Struct({
	theme: ThemeMode,
	size: Schema.Int,
	leading: Leading,
	measure: Measure,
	focusDim: Schema.Boolean,
	pageFit: PageFit,
	pageTone: PageTone,
	readingMode: ReadingMode.pipe(
		Schema.withDecodingDefaultKey(Effect.succeed<ReadingMode>("pages"))
	),
	font: ReaderFont.pipe(
		Schema.withDecodingDefaultKey(Effect.succeed<ReaderFont>("serif"))
	),
	align: ReaderAlign.pipe(
		Schema.withDecodingDefaultKey(Effect.succeed<ReaderAlign>("left"))
	),
});

export type Appearance = typeof Appearance.Type;

export const MIN_TEXT_SIZE = 85;

export const MAX_TEXT_SIZE = 150;

const TEXT_SIZES: ReadonlyArray<number> = [
	MIN_TEXT_SIZE,
	90,
	100,
	110,
	120,
	130,
	140,
	MAX_TEXT_SIZE,
];

export const DEFAULT_APPEARANCE: Appearance = Appearance.make({
	theme: "auto",
	size: 100,
	leading: "1.6",
	measure: "64ch",
	focusDim: true,
	pageFit: "page",
	pageTone: "dimmed",
	readingMode: "pages",
	font: "serif",
	align: "left",
});

export const DEFAULT_SHELF_LAYOUT: ShelfLayout = "grid";

const SHELF_VIEW_STORE = "prosody:shelf-view";

const AppearanceJson = Schema.fromJsonString(Appearance);

class StorageRefused extends Schema.TaggedError<StorageRefused>()(
	"StorageRefused",
	{}
) {}

const stored = (key: string): Effect.Effect<Option.Option<string>> =>
	Effect.try({
		try: () => Option.fromNullishOr(localStorage.getItem(key)),
		catch: () => new StorageRefused(),
	}).pipe(Effect.orElseSucceed(() => Option.none()));

const store = (key: string, value: string): Effect.Effect<void> =>
	Effect.try({
		try: () => {
			localStorage.setItem(key, value);
		},
		catch: () => new StorageRefused(),
	}).pipe(Effect.ignore);

export const clampTextSize = (size: number): number =>
	Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, Math.round(size)));

export const stepTextSize = (size: number, by: 1 | -1): number =>
	by > 0
		? (TEXT_SIZES.find((step) => step > size) ?? MAX_TEXT_SIZE)
		: (TEXT_SIZES.findLast((step) => step < size) ?? MIN_TEXT_SIZE);

export const effectiveTheme = (
	theme: ThemeMode,
	systemDark: boolean
): Scheme => {
	if (theme === "auto") {
		return systemDark ? "dark" : "light";
	}

	return theme;
};

export const nextToggleTheme = (
	theme: ThemeMode,
	systemDark: boolean
): ThemeMode =>
	effectiveTheme(theme, systemDark) === "dark" ? "light" : "dark";

export const readerVarsOf = (appearance: Appearance) => ({
	"--reader-size": `${(1.25 * clampTextSize(appearance.size)) / 100}rem`,
	"--reader-leading": appearance.leading,
	"--reader-measure": appearance.measure,
	"--reader-font":
		appearance.font === "sans" ? "var(--font-ui)" : "var(--font-serif)",
	"--reader-align": appearance.align === "justify" ? "justify" : "start",
});

export const applyAppearance = (appearance: Appearance): void => {
	paintTheme(appearance.theme === "auto" ? undefined : appearance.theme);

	const root = document.documentElement;

	for (const [name, value] of Object.entries(readerVarsOf(appearance))) {
		root.style.setProperty(name, value);
	}
};

export const isPaged = (appearance: Appearance): boolean =>
	appearance.readingMode === "pages";

export const lookOf = (appearance: Appearance): string =>
	[
		appearance.size,
		appearance.leading,
		appearance.measure,
		appearance.font,
		appearance.align,
	].join(" ");

export const savedAppearance: Effect.Effect<Appearance> = Effect.map(
	stored(APPEARANCE_STORE),
	(raw) =>
		Option.getOrElse(
			Option.flatMap(raw, Schema.decodeOption(AppearanceJson)),
			() => DEFAULT_APPEARANCE
		)
);

export const saveAppearance = (appearance: Appearance): Effect.Effect<void> =>
	Option.match(Schema.encodeOption(AppearanceJson)(appearance), {
		onNone: () => Effect.void,
		onSome: (encoded) => store(APPEARANCE_STORE, encoded),
	});

const RATE_STORE = "prosody:speed";

export const savedRate: Effect.Effect<number> = Effect.map(
	stored(RATE_STORE),
	(raw) =>
		Option.getOrElse(
			Option.filter(Option.map(raw, Number), (rate) => Number.isFinite(rate)),
			() => 1
		)
);

export const saveRate = (rate: number): Effect.Effect<void> =>
	store(RATE_STORE, String(rate));

export const savedShelfLayout: Effect.Effect<ShelfLayout> = Effect.map(
	stored(SHELF_VIEW_STORE),
	(raw) =>
		Option.getOrElse(
			Option.flatMap(raw, Schema.decodeUnknownOption(ShelfLayout)),
			() => DEFAULT_SHELF_LAYOUT
		)
);

export const saveShelfLayout = (layout: ShelfLayout): Effect.Effect<void> =>
	store(SHELF_VIEW_STORE, layout);

const LAST_ROOM_STORE = "prosody:last-room";

export const savedLastRoom: Effect.Effect<Option.Option<string>> = Effect.map(
	stored(LAST_ROOM_STORE),
	Option.filter(Schema.is(WorkId))
);

export const saveLastRoom = (work: string): Effect.Effect<void> =>
	store(LAST_ROOM_STORE, work);

export const forgetLastRoom: Effect.Effect<void> = Effect.try({
	try: () => {
		localStorage.removeItem(LAST_ROOM_STORE);
	},
	catch: () => new StorageRefused(),
}).pipe(Effect.ignore);

export const ApplyAppearance = Command.make(
	"ApplyAppearance",
	{ args: { appearance: Appearance } },
	({ appearance }) =>
		Effect.sync(() => {
			applyAppearance(appearance);
		}).pipe(
			Effect.andThen(saveAppearance(appearance)),
			Effect.as(Component.noop)
		)
);

export const SaveShelfLayout = Command.make(
	"SaveShelfLayout",
	{ args: { layout: ShelfLayout } },
	({ layout }) => saveShelfLayout(layout).pipe(Effect.as(Component.noop))
);
