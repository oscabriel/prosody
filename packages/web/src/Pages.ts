import type { Contents } from "@prosody/domain/Reading/Copy";
import { Clock, Effect, Option, Schema, Stream } from "effect";
import type { View } from "effect/ui";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

import { effectiveTheme } from "./Appearance.ts";
import type { Appearance, PageFit, PageTone } from "./Appearance.ts";
import { copyUrl } from "./Copy.ts";
import { isTouchOf, isZoomed, passesEdge, swipeOf, TAP } from "./Gestures.ts";
import type { Point } from "./Gestures.ts";
import type { HubShared } from "./HubContract.ts";
import { backIcon, chevRightIcon } from "./Icons.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { isOpen, openerId, panelId } from "./RoomPanels.ts";
import { changed, fillOf, segmentView, themeRowView } from "./RoomParts.ts";

export const PRINTED = "printed";

const EDGE = 0.25;

export type Turn = "prev" | "next" | "toggle" | "none";

export type Side = "prev" | "next" | "middle";

export interface Sheet {
	readonly left: number;
	readonly width: number;
}

export const touchTurnOf = (down: Point, up: Point): Turn => {
	const swipe = swipeOf(down, up);

	if (swipe === "prev" || swipe === "next") {
		return swipe;
	}

	return Math.abs(up.x - down.x) >= TAP || Math.abs(up.y - down.y) >= TAP
		? "none"
		: "toggle";
};

export const turnOf = (down: Point, up: Point, page: Sheet): Turn => {
	const turned = touchTurnOf(down, up);

	if (turned !== "toggle") {
		return turned;
	}

	const side = sideOf(up.x, page);

	return side === "middle" ? "toggle" : side;
};

export const sideOf = (x: number, page: Sheet): Side => {
	const within = page.width > 0 ? (x - page.left) / page.width : 0.5;

	if (within < EDGE) {
		return "prev";
	}

	return within > 1 - EDGE ? "next" : "middle";
};

export const EDGE_ATTRIBUTE = "data-edge";

const pointedAt = (element: HTMLElement, side: Side): Effect.Effect<void> => {
	const shown = Effect.sync(() => {
		element.setAttribute(EDGE_ATTRIBUTE, side);
	});

	return side === "middle"
		? shown.pipe(
				Effect.andThen(Effect.sleep("2 seconds")),
				Effect.andThen(
					Effect.sync(() => {
						element.removeAttribute(EDGE_ATTRIBUTE);
					})
				)
			)
		: shown;
};

export const edgesOn = (element: HTMLElement): Stream.Stream<never> =>
	Stream.merge(
		Stream.fromEventListener<PointerEvent>(element, "pointermove").pipe(
			Stream.filter((moved) => moved.pointerType === "mouse"),
			Stream.map((moved) =>
				sideOf(moved.clientX, element.getBoundingClientRect())
			),
			Stream.switchMap((side) => Stream.fromEffect(pointedAt(element, side)))
		),
		Stream.fromEventListener<PointerEvent>(element, "pointerleave").pipe(
			Stream.tap(() =>
				Effect.sync(() => {
					element.removeAttribute(EDGE_ATTRIBUTE);
				})
			)
		)
	).pipe(Stream.drain);

const pointOf = (touch: Touch | undefined): Point => ({
	x: touch?.clientX ?? 0,
	y: touch?.clientY ?? 0,
});

interface Leafing {
	index: number;
}

const turnFrom = (
	figure: HTMLElement,
	leafing: Leafing,
	from: Point,
	to: Point
): Stream.Stream<RoomMessage> => {
	const turned = turnOf(from, to, figure.getBoundingClientRect());

	if (turned === "none") {
		return Stream.empty;
	}

	if (turned === "toggle") {
		return Stream.succeed(RoomMessage.ToggledChrome());
	}

	return Stream.succeed(
		RoomMessage.TurnedPage({
			index: turned === "next" ? leafing.index + 1 : leafing.index - 1,
		})
	);
};

const clicksOn = (
	figure: HTMLElement,
	leafing: Leafing
): Stream.Stream<RoomMessage> =>
	Stream.fromEventListener<PointerEvent>(figure, "pointerdown").pipe(
		Stream.filter((down) => down.pointerType === "mouse" && down.button === 0),
		Stream.switchMap((down) =>
			Stream.fromEventListener<PointerEvent>(figure, "pointerup").pipe(
				Stream.take(1),
				Stream.flatMap((up) =>
					up.pointerType === "mouse"
						? turnFrom(
								figure,
								leafing,
								{ x: down.clientX, y: down.clientY },
								{ x: up.clientX, y: up.clientY }
							)
						: Stream.empty
				)
			)
		)
	);

const touchesOn = (
	figure: HTMLElement,
	leafing: Leafing
): Stream.Stream<RoomMessage> =>
	Stream.fromEventListener<TouchEvent>(figure, "touchstart").pipe(
		Stream.switchMap((start) =>
			start.touches.length > 1 || isZoomed()
				? Stream.empty
				: Stream.fromEventListener<TouchEvent>(figure, "touchend").pipe(
						Stream.take(1),
						Stream.flatMap((end) =>
							turnFrom(
								figure,
								leafing,
								pointOf(start.changedTouches[0]),
								pointOf(end.changedTouches[0])
							)
						)
					)
		)
	);

export const Leaf = Mount.makeStream(
	"Leaf",
	{ args: { index: Schema.Int } },
	(figure: HTMLElement, args, changes): Stream.Stream<RoomMessage> => {
		const leafing: Leafing = { index: args.index };

		const followed = changes.pipe(
			Stream.tap(({ index }) =>
				Effect.sync(() => {
					leafing.index = index;
				})
			),
			Stream.drain
		);

		const shown = Stream.fromEffect(
			Effect.map(Clock.currentTimeMillis, (at) =>
				RoomMessage.ShowedPage({ index: args.index, at })
			).pipe(Effect.delay("1 second"))
		);

		const atTop = Stream.fromEffect(
			Effect.sync(() => {
				if (window.scrollY > 0) {
					window.scrollTo({ top: 0 });
				}
			})
		).pipe(Stream.drain);

		return Stream.mergeAll(
			[
				atTop,
				shown,
				clicksOn(figure, leafing),
				touchesOn(figure, leafing),
				edgesOn(figure),
				followed,
			],
			{ concurrency: "unbounded" }
		);
	}
);

export const edgeHintsView = (h: Html.H<RoomMessage>) => [
	h.span
		.key("edge-prev")
		.class("edge-hint is-prev")
		.attr("aria-hidden", "true")
		.children(backIcon(h, 22)),
	h.span
		.key("edge-next")
		.class("edge-hint is-next")
		.attr("aria-hidden", "true")
		.children(chevRightIcon(h, 22)),
];

const edgeTurnView = (
	h: Html.H<RoomMessage>,
	side: "prev" | "next",
	label: string
) =>
	h.button
		.key(`edge-${side}`)
		.class(`edge-hint is-turn is-${side}`)
		.attrs({ type: "button", "aria-label": label })
		.on("click", ({ pointerType }) =>
			passesEdge(isTouchOf(pointerType))
				? undefined
				: RoomMessage.TurnedTextPage({ by: side === "next" ? 1 : -1 })
		)
		.children(side === "next" ? chevRightIcon(h, 22) : backIcon(h, 22));

export const edgeTurnsView = (h: Html.H<RoomMessage>) => [
	edgeTurnView(h, "prev", "Previous page"),
	edgeTurnView(h, "next", "Next page"),
];

export const headingAt = (contents: Contents, shown: number): number =>
	contents.headings.findLastIndex(({ page }) => page <= shown + 1);

export const pageLabel = (shown: number, count: number): string =>
	`Page ${shown + 1} of ${count}`;

const FIGURE_FIT: Readonly<Record<PageFit, string>> = {
	page: "",
	width: " is-fit-width",
};

const FIGURE_TONE: Readonly<Record<PageTone, string>> = {
	original: "",
	dimmed: " is-dimmed",
	inverted: " is-inverted",
};

const isInk = (hub: HubShared): boolean =>
	effectiveTheme(hub.appearance.theme, hub.systemDark) === "dark";

export const pagesView = (
	h: Html.H<RoomMessage>,
	hub: HubShared,
	room: Room,
	contents: Contents
): View.Children<RoomMessage, never> => {
	const { shown } = room;
	const count = contents.pictures.length;

	const picture = (index: number) =>
		copyUrl(room.work, `pictures/${contents.pictures[index] ?? ""}`);

	const tone = isInk(hub) ? FIGURE_TONE[hub.appearance.pageTone] : "";

	return [
		h.figure
			.key(String(shown))
			.id(PRINTED)
			.class(`pages-figure${FIGURE_FIT[hub.appearance.pageFit]}${tone}`)
			.attr(
				"title",
				"Tap the left or right edge to turn the page; tap the middle to show or hide the controls"
			)
			.onMount(Leaf({ index: shown }))
			.children(
				h.img.attrs({ src: picture(shown), alt: pageLabel(shown, count) }),
				edgeHintsView(h)
			),
		shown + 1 < count &&
			h.img.class("pages-ahead").attrs({
				src: picture(shown + 1),
				alt: "",
				"aria-hidden": "true",
			}),
	];
};

export const pagesBarView = (
	h: Html.H<RoomMessage>,
	room: Room,
	contents: Contents
): View.Content<RoomMessage> => {
	const count = contents.pictures.length;

	const page = Math.round(
		Option.getOrElse(room.scrubbingTime, () => room.shown + 1)
	);

	const label = `Page ${page} of ${count}`;
	const read = Math.round((page / Math.max(1, count)) * 100);

	return h.nav
		.class(room.chromeHidden ? "pages-bar is-hidden" : "pages-bar")
		.attr("aria-label", "Page navigation")
		.on("focusin", ({ within }) =>
			within ? undefined : RoomMessage.SetChromeHidden({ hidden: false })
		)
		.children(
			h.div.class("pages-bar-inner").children(
				h.button
					.attr("type", "button")
					.class("icon-btn")
					.attr("aria-label", "Previous page")
					.disabled(room.shown <= 0)
					.on("click", () => RoomMessage.TurnedPage({ index: room.shown - 1 }))
					.children(backIcon(h)),
				h.div.class("pages-bar-mid").children(
					h.div.class("scrubber-wrap").children(
						h.label
							.class("sr-only")
							.attr("for", "page-range")
							.children("Page number"),
						h.input
							.id("page-range")
							.class("scrubber")
							.attrs({
								type: "range",
								min: "1",
								max: String(Math.max(1, count)),
								step: "1",
								"aria-valuetext": label,
							})
							.value(String(page))
							.style({ "--val": fillOf(page - 1, count - 1) })
							.on("input", ({ value }) =>
								RoomMessage.ScrubbedAudio({ time: Number(value) })
							)
							.on("change", ({ value }) =>
								RoomMessage.TurnedPage({
									index: Math.round(Number(value)) - 1,
								})
							)
					),
					h.button
						.attr("type", "button")
						.id(openerId("jump"))
						.class("page-jump-btn tabular")
						.attrs({
							"aria-label": `${label}. Go to a page`,
							"aria-expanded": isOpen(room, "jump") ? "true" : "false",
						})
						.on("click", () =>
							RoomMessage.OpenedPanel({
								panel: "jump",
								fromPlayerSheet: false,
							})
						)
						.children(`${label} · ${read}%`)
				),
				h.button
					.attr("type", "button")
					.class("icon-btn")
					.attr("aria-label", "Next page")
					.disabled(room.shown + 1 >= count)
					.on("click", () => RoomMessage.TurnedPage({ index: room.shown + 1 }))
					.children(chevRightIcon(h))
			)
		);
};

const toneRowView = (h: Html.H<RoomMessage>, appearance: Appearance) =>
	h.div.class("setting-row").children(
		h.span.class("setting-name").children("Bright pages"),
		h.div
			.class("segmented")
			.attrs({ role: "group", "aria-label": "Page brightness in dark mode" })
			.children(
				segmentView(
					h,
					"Original",
					appearance.pageTone === "original",
					changed({ ...appearance, pageTone: "original" })
				),
				segmentView(
					h,
					"Dimmed",
					appearance.pageTone === "dimmed",
					changed({ ...appearance, pageTone: "dimmed" })
				),
				segmentView(
					h,
					"Inverted",
					appearance.pageTone === "inverted",
					changed({ ...appearance, pageTone: "inverted" })
				)
			)
	);

export const pageDisplayView = (
	h: Html.H<RoomMessage>,
	hub: HubShared
): View.Content<RoomMessage> => {
	const { appearance } = hub;

	return h.div
		.key("aa")
		.id(panelId("aa"))
		.class("popover")
		.attrs({ role: "dialog", "aria-label": "Page display options" })
		.children(
			h.h2.class("popover-title popover-title-spaced").children("Page display"),
			themeRowView(h, appearance),
			h.div.class("setting-row").children(
				h.span.class("setting-name").children("Fit"),
				h.div
					.class("segmented")
					.attrs({ role: "group", "aria-label": "Page fit" })
					.children(
						segmentView(
							h,
							"Fit page",
							appearance.pageFit === "page",
							changed({ ...appearance, pageFit: "page" })
						),
						segmentView(
							h,
							"Fit width",
							appearance.pageFit === "width",
							changed({ ...appearance, pageFit: "width" })
						)
					)
			),
			isInk(hub) && toneRowView(h, appearance)
		);
};

const PAGE_FIELD = "page";

const pageNumberOf = Schema.decodeUnknownOption(Schema.FiniteFromString);

const jumpedTo = (fields: Readonly<Record<string, string>>): RoomMessage =>
	RoomMessage.JumpedToPage({
		page: Option.getOrElse(
			Option.map(pageNumberOf(fields[PAGE_FIELD] ?? ""), Math.round),
			() => 0
		),
	});

export const jumpView = (
	h: Html.H<RoomMessage>,
	room: Room,
	contents: Contents
): View.Content<RoomMessage> => {
	const count = contents.pictures.length;

	return h.div
		.key("jump")
		.id(panelId("jump"))
		.class("popover from-bottom is-centered")
		.attrs({ role: "dialog", "aria-label": "Go to page" })
		.children(
			h.h2.class("popover-title").children("Go to page"),
			h.form
				.class("goto-form")
				.on("submit", ({ fields }) => jumpedTo(fields), {
					preventDefault: true,
				})
				.children(
					h.label
						.class("sr-only")
						.attr("for", "goto-input")
						.children(`Page number (1 to ${count})`),
					h.input
						.id("goto-input")
						.class("input")
						.attrs({
							name: PAGE_FIELD,
							type: "number",
							min: "1",
							max: String(count),
							inputmode: "numeric",
							value: String(room.shown + 1),
						}),
					h.button
						.attr("type", "submit")
						.class("btn btn-primary")
						.children("Go")
				)
		);
};
