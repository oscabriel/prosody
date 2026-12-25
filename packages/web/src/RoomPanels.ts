import { Effect, Option } from "effect";
import { Command, Component } from "effect/ui";

import { afterPaint, FocusOn } from "./Dom.ts";
import { RoomPanel } from "./Model.ts";
import type { Room } from "./RoomContract.ts";
import type { Step } from "./Steps.ts";

export { FocusOn } from "./Dom.ts";

const WITHIN =
	'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export const panelId = (panel: RoomPanel): string => `room-panel-${panel}`;

export const openerId = (panel: RoomPanel): string =>
	`room-open-${panel === "original" ? "menu" : panel}`;

export const sheetOpenerId = (panel: RoomPanel): string =>
	`sheet-open-${panel}`;

export const isOpen = (room: Room, panel: RoomPanel): boolean =>
	Option.exists(room.openPanel, (open) => open === panel);

const enter = (panel: RoomPanel): void => {
	if (!("document" in globalThis)) {
		return;
	}

	const within = document.querySelector(`#${panelId(panel)}`);

	if (!(within instanceof HTMLElement)) {
		return;
	}

	const first =
		within.querySelector('input[type="search"]') ??
		within.querySelector(WITHIN);

	if (first instanceof HTMLElement) {
		first.focus({ preventScroll: true });
	}

	if (first instanceof HTMLInputElement && first.type === "number") {
		first.select();
	}

	within
		.querySelector('[aria-current="location"]')
		?.scrollIntoView({ block: "center" });
};

export const EnterPanel = Command.make(
	"EnterPanel",
	{ args: { panel: RoomPanel } },
	({ panel }) =>
		afterPaint.pipe(
			Effect.andThen(
				Effect.sync(() => {
					enter(panel);
				})
			),
			Effect.ignore,
			Effect.as(Component.noop)
		)
);

const shut = (room: Room): Room => ({
	...room,
	openPanel: Option.none(),
	returnToPlayerSheet: false,
	scrubbingTime: Option.none(),
});

export const withoutPanels = shut;

export const closed = (room: Room): Step =>
	Option.match(room.openPanel, {
		onNone: (): Step => [room, []],
		onSome: (panel): Step =>
			room.returnToPlayerSheet && panel !== "player"
				? [
						{ ...shut(room), openPanel: Option.some("player") },
						[FocusOn.make({ id: sheetOpenerId(panel) })],
					]
				: [
						{ ...shut(room), chromeHidden: false },
						[FocusOn.make({ id: openerId(panel) })],
					],
	});

export const opened = (
	room: Room,
	panel: RoomPanel,
	fromPlayerSheet: boolean
): Step =>
	isOpen(room, panel)
		? closed(room)
		: [
				{
					...shut(room),
					openPanel: Option.some(panel),
					returnToPlayerSheet: fromPlayerSheet,
					chromeHidden: false,
				},
				[EnterPanel.make({ panel })],
			];
