import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Stream } from "effect";

import type { Appearance, ThemeMode } from "./Appearance.ts";
import { closeIcon } from "./Icons.ts";
import { RoomMessage } from "./RoomContract.ts";

const FLICK = 60;

export const ariaBool = (value: boolean): "true" | "false" =>
	value ? "true" : "false";

export const fillOf = (value: number, max: number): string =>
	`${max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0}%`;

export const segmentView = (
	h: Html.H<RoomMessage>,
	label: string,
	isPressed: boolean,
	message: RoomMessage
) =>
	h.button
		.attrs({ type: "button", "aria-pressed": ariaBool(isPressed) })
		.class("segmented-btn")
		.on("click", () => message)
		.children(label);

export const changed = (appearance: Appearance): RoomMessage =>
	RoomMessage.ChangedAppearance({ appearance });

const THEMES: ReadonlyArray<readonly [ThemeMode, string]> = [
	["auto", "Auto"],
	["light", "Paper"],
	["sepia", "Sepia"],
	["dark", "Ink"],
];

export const themeRowView = (h: Html.H<RoomMessage>, appearance: Appearance) =>
	h.div.class("setting-row").children(
		h.span.class("setting-name").children("Theme"),
		h.div
			.class("segmented")
			.attrs({ role: "group", "aria-label": "Color theme" })
			.children(
				THEMES.map(([theme, label]) =>
					segmentView(
						h,
						label,
						appearance.theme === theme,
						changed({ ...appearance, theme })
					)
				)
			)
	);

export const closeButtonView = (h: Html.H<RoomMessage>, label: string) =>
	h.button
		.attrs({ type: "button", "aria-label": label })
		.class("icon-btn")
		.on("click", () => RoomMessage.ClosedPanels())
		.children(closeIcon(h));

const flicked = (start: TouchEvent, end: TouchEvent): boolean => {
	const [from] = start.changedTouches;
	const [to] = end.changedTouches;

	if (from === undefined || to === undefined) {
		return false;
	}

	const down = to.clientY - from.clientY;
	const across = Math.abs(to.clientX - from.clientX);

	return down >= FLICK && down > across;
};

export const Flick = Mount.makeStream(
	"Flick",
	{},
	(element: HTMLElement): Stream.Stream<RoomMessage> =>
		Stream.fromEventListener<TouchEvent>(element, "touchstart", {
			passive: true,
		}).pipe(
			Stream.switchMap((start) =>
				Stream.fromEventListener<TouchEvent>(element, "touchend").pipe(
					Stream.take(1),
					Stream.filter((end) => flicked(start, end)),
					Stream.map(() => RoomMessage.ClosedPanels())
				)
			)
		)
);

export const sheetHeadView = (
	h: Html.H<RoomMessage>,
	title: string,
	closeLabel: string
) =>
	h.div
		.class("sheet-top")
		.onMount(Flick())
		.children(
			h.div.class("sheet-grabber hide-wide").attr("aria-hidden", "true"),
			h.div
				.class("sheet-head")
				.children(
					h.h2.class("sheet-title").children(title),
					closeButtonView(h, closeLabel)
				)
		);
