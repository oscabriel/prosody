import type { Contents } from "@prosody/domain/Reading/Copy";
import { Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";
import type { Html } from "effect/ui/html";

import { copyUrl } from "./Copy.ts";
import { afterPaint } from "./Dom.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { panelId } from "./RoomPanels.ts";
import { sheetHeadView } from "./RoomParts.ts";
import { seenInstead } from "./RoomSpeech.ts";

type H = Html.H<RoomMessage>;

const PAGE = "data-original-page";

const elementAt = (id: string): Element | null =>
	id === "" ? null : document.querySelector(`#${CSS.escape(id)}`);

const pageAt = (id: string): number => {
	const shown = Option.getOrElse(seenInstead(), () => id);

	const marked =
		elementAt(shown)?.closest(`[${PAGE}]`) ??
		document.querySelector(`main [${PAGE}]`);

	return Number(marked?.getAttribute(PAGE) ?? "1");
};

export const FindOriginal = Command.make(
	"FindOriginal",
	{ args: { id: Schema.String } },
	({ id }) =>
		afterPaint.pipe(
			Effect.andThen(Effect.sync(() => pageAt(id))),
			Effect.map((page) => RoomMessage.ShowedOriginal({ page }))
		)
);

export const hasOriginals = ({ originals = [] }: Contents): boolean =>
	originals.length > 0;

export const originalMenuView = (h: H, contents: Contents) =>
	hasOriginals(contents) &&
	h.div.class("menu-section").children(
		h.p.class("menu-label").children("PDF"),
		h.button
			.attr("type", "button")
			.class("menu-item")
			.on("click", () =>
				RoomMessage.OpenedPanel({ panel: "original", fromPlayerSheet: false })
			)
			.children(h.span.children("Show the original page"))
	);

export const originalView = (
	h: H,
	room: Room,
	{ originals = [] }: Contents
) => {
	const page = Math.min(room.originalPage, originals.length);
	const picture = Option.fromUndefinedOr(originals[page - 1]);

	const turn = (label: string, to: number) =>
		h.button
			.attr("type", "button")
			.class("btn btn-secondary btn-sm")
			.disabled(to < 1 || to > originals.length)
			.on("click", () => RoomMessage.ShowedOriginal({ page: to }))
			.children(label);

	return h.aside
		.key("original")
		.id(panelId("original"))
		.class("original-sheet")
		.attrs({ role: "dialog", "aria-label": "Original page" })
		.children(
			sheetHeadView(
				h,
				`Page ${page} of ${originals.length}`,
				"Close the original page"
			),
			h.div.class("original-page").children(
				Option.getOrUndefined(
					Option.map(picture, (name) =>
						h.img.key(name).attrs({
							src: copyUrl(room.work, `pictures/${name}`),
							alt: `Page ${page} of the original PDF`,
						})
					)
				)
			),
			h.div
				.class("original-turns")
				.children(turn("Previous page", page - 1), turn("Next page", page + 1))
		);
};
