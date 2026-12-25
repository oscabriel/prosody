import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import { Option } from "effect";
import type { Html } from "effect/ui/html";

import type { HubShared } from "./HubContract.ts";
import { keptIcon } from "./Icons.ts";
import { Book, ConfirmAction } from "./Model.ts";
import type { Copying, DeviceCopy } from "./Model.ts";
import { dayOf, standingOf } from "./Nightstand.ts";
import { sizeIn } from "./OnDevice.ts";
import { originalMenuView } from "./Original.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { panelId } from "./RoomPanels.ts";
import { isAlone, offersSwitch } from "./Rooms.ts";
import { speechMenuView, voiceKeepView } from "./SpeechView.ts";
import { entryOf, unsyncedIn } from "./Steps.ts";
import { badgeView, coverView, isAdminIn, KEEP_BUTTON } from "./Ui.ts";

type H = Html.H<RoomMessage>;

export const KEPT_ONCE_SYNCED = "Available to keep once synced";

const MAY_CLEAR =
	"Your browser may clear this if the device runs low on space.";

export interface Keeping {
	readonly kept: DeviceCopy | undefined;
	readonly copying: Option.Option<Copying>;
	readonly problem: Option.Option<string>;
	readonly isBusy: boolean;
	readonly isUnsynced: boolean;
	readonly canKeep: boolean;
}

export const keepingOf = (hub: HubShared, room: Room): Keeping => {
	const here = Option.filter(
		hub.copying,
		(copying) => copying.work === room.work
	);

	const isBusy = Option.exists(
		hub.copying,
		(copying) => copying.work !== room.work && copying.problem === null
	);

	return {
		kept: hub.copies[room.work],
		copying: Option.filter(here, (copying) => copying.problem === null),
		problem: Option.flatMap(here, (copying) =>
			Option.fromNullishOr(copying.problem)
		),
		isBusy,
		isUnsynced: unsyncedIn(room),
		canKeep:
			hub.isOnline &&
			Book.guards.Open(room.book) &&
			!unsyncedIn(room) &&
			!isBusy,
	};
};

const titleIn = (hub: HubShared, room: Room): string =>
	Option.match(entryOf(hub, room.work), {
		onNone: () => "This book",
		onSome: (entry) => entry.title,
	});

const standingLabel = (hub: HubShared, room: Room): Option.Option<string> =>
	Option.flatMap(standingOf(hub, room.work), ({ stage, at }) => {
		if (stage === "unopened") {
			return Option.none();
		}

		return Option.some(
			stage === "reading"
				? "On the nightstand"
				: `${stage === "finished" ? "Finished" : "Set aside"} on ${dayOf(at)}`
		);
	});

const standingBadge = (h: H, hub: HubShared, room: Room) =>
	Option.getOrUndefined(
		Option.map(standingLabel(hub, room), (label) =>
			badgeView(h, label, "neutral", false)
		)
	);

const summaryView = (h: H, hub: HubShared, room: Room) => {
	const entry = Option.getOrUndefined(entryOf(hub, room.work));

	return h.div.class("book-summary").children(
		coverView(h, {
			work: room.work,
			title: entry?.title ?? "",
			hasCopy:
				Book.guards.Open(room.book) &&
				(!isPersonalWork(room.work) || room.book.contents.cover !== null),
			badges: [],
		}),
		h.div.class("book-summary-meta").children(
			h.p
				.class("book-summary-title")
				.attr("dir", "auto")
				.children(entry?.title ?? ""),
			h.p
				.class("book-summary-author")
				.attr("dir", "auto")
				.children(entry?.author ?? ""),
			standingBadge(h, hub, room)
		)
	);
};

const nightstandView = (h: H, hub: HubShared, room: Room) =>
	hub.isOnline &&
	Option.exists(
		standingOf(hub, room.work),
		({ stage }) => stage === "reading"
	) &&
	h.div.class("menu-section").children(
		h.p.class("menu-label").children("Nightstand"),
		h.button
			.attr("type", "button")
			.class("menu-item")
			.on("click", () => RoomMessage.ClickedFinish())
			.children(h.span.children("Mark as finished")),
		h.button
			.attr("type", "button")
			.class("menu-item")
			.on("click", () => RoomMessage.ClickedSetAside())
			.children(h.span.children("Set it aside"))
	);

const keepButton = (h: H, room: Room) =>
	h.button
		.attr("type", "button")
		.class(`btn btn-secondary btn-sm ${KEEP_BUTTON}`)
		.on("click", () => RoomMessage.ClickedKeepCopy())
		.children(
			Option.match(room.keepBytes, {
				onNone: () => "Keep on this device",
				onSome: (bytes) => `Keep on this device · ${sizeIn(bytes)}`,
			})
		);

const keepNote = (h: H, text: string) => h.p.class("keep-note").children(text);

const trackView = (h: H, done: number, of: number) => {
	if (of <= 0) {
		return h.div
			.class("progress-track is-unmeasured")
			.attrs({ role: "progressbar", "aria-label": "Keeping on this device" })
			.children(h.div.class("progress-fill"));
	}

	const share = Math.min(1, done / of);

	return h.div
		.class("progress-track")
		.attrs({
			role: "progressbar",
			"aria-label": "Keeping on this device",
			"aria-valuenow": String(Math.round(share * 100)),
			"aria-valuemin": "0",
			"aria-valuemax": "100",
		})
		.children(
			h.div.class("progress-fill").style({ "--progress": String(share) })
		);
};

const copyingView = (h: H, isOnline: boolean, { done, of }: Copying) =>
	h.div.class("keep-progress").children(
		h.div
			.class("keep-progress-row tabular")
			.children(
				h.span.children(
					isOnline ? "Keeping on this device" : "Waiting for a connection"
				),
				(isOnline || of > 0) &&
					h.span.children(
						of > 0 ? `${sizeIn(done)} of ${sizeIn(of)}` : "Keeping…"
					)
			),
		trackView(h, done, of),
		keepNote(
			h,
			"Leave Prosody open until the download finishes. If interrupted, it carries on when you reconnect or come back."
		),
		h.button
			.attr("type", "button")
			.class("btn btn-ghost btn-sm keep-stop")
			.on("click", () => RoomMessage.ClickedStopCopy())
			.children("Stop")
	);

const keptView = (h: H, hub: HubShared, room: Room, kept: DeviceCopy) =>
	h.div.class("keep-kept").children(
		h.span
			.class("badge badge-ok")
			.children(keptIcon(h), h.span.children(`Kept · ${sizeIn(kept.bytes)}`)),
		h.button
			.attr("type", "button")
			.class("btn btn-danger-ghost btn-sm")
			.on("click", () =>
				RoomMessage.RequestedConfirm({
					action: ConfirmAction.RemoveCopy({
						work: room.work,
						title: titleIn(hub, room),
						bytes: kept.bytes,
					}),
				})
			)
			.children("Remove")
	);

const keepView = (h: H, hub: HubShared, room: Room) => {
	const keeping = keepingOf(hub, room);

	if (keeping.kept !== undefined) {
		return [
			keptView(h, hub, room, keeping.kept),
			hub.mayClearCopies && keepNote(h, MAY_CLEAR),
			...voiceKeepView(h, hub, room),
		];
	}

	if (Option.isSome(keeping.copying)) {
		return [copyingView(h, hub.isOnline, keeping.copying.value)];
	}

	if (keeping.isUnsynced) {
		return [keepNote(h, KEPT_ONCE_SYNCED)];
	}

	const retry = keeping.canKeep ? [keepButton(h, room)] : [];

	if (Option.isSome(keeping.problem)) {
		return [
			h.p
				.class("keep-note is-danger")
				.attr("role", "alert")
				.children(`Could not keep it: ${keeping.problem.value}`),
			...retry,
		];
	}

	if (keeping.isBusy) {
		return [keepNote(h, "Keeping another book on this device")];
	}

	return keeping.canKeep ? retry : [keepNote(h, "Not on this device")];
};

const realignView = (h: H, hub: HubShared, room: Room) => [
	h.p.children(
		"Aligning it again takes a minute or two for a book the press has heard before. You can read or listen meanwhile, but the text does not follow the audio until it is done."
	),
	h.button
		.attr("type", "button")
		.class("btn btn-danger-ghost btn-sm")
		.on("click", () =>
			RoomMessage.RequestedConfirm({
				action: ConfirmAction.Realign({
					work: room.work,
					title: titleIn(hub, room),
				}),
			})
		)
		.children("Align it again…"),
];

const copiedView = (h: H, hub: HubShared, room: Room) =>
	hub.isOnline &&
	isAdminIn(hub) &&
	Book.guards.Open(room.book) &&
	isAlone(hub, room.work) &&
	h.div.class("menu-section").children(
		h.details.class("sync-details").children(
			h.summary.children("Reading copy"),
			h.p.children(
				"Making it again replaces this reading copy with a new one. The book closes here until it is done."
			),
			h.button
				.attr("type", "button")
				.class("btn btn-danger-ghost btn-sm")
				.on("click", () =>
					RoomMessage.RequestedConfirm({
						action: ConfirmAction.Remake({
							work: room.work,
							title: titleIn(hub, room),
						}),
					})
				)
				.children("Make it again…")
		)
	);

type SyncStanding = "syncing" | "failed" | "synced";

const syncStandingOf = (hub: HubShared, room: Room): SyncStanding =>
	Option.match(
		Option.flatMap(hub.shelf, ({ syncs }) =>
			Option.fromUndefinedOr(syncs[room.work])
		),
		{
			onNone: () => (unsyncedIn(room) ? "failed" : "synced"),
			onSome: ({ state }) => state,
		}
	);

const SYNC_LABEL: Readonly<Record<SyncStanding, string>> = {
	syncing: "Syncing",
	failed: "Not synced",
	synced: "Synced",
};

const syncWordsOf = (standing: SyncStanding, room: Room): string => {
	if (standing === "syncing") {
		return "The press is aligning the audio with the text. You can read or listen meanwhile.";
	}

	if (standing === "failed") {
		return unsyncedIn(room)
			? "The press could not align the audio with the text. You can still read or listen."
			: "The press could not align this book again. You have the copy it made before.";
	}

	return unsyncedIn(room)
		? "The press has finished. Switch to read while you listen."
		: "";
};

const syncedView = (h: H, hub: HubShared, room: Room) => {
	if (
		!hub.isOnline ||
		!Book.guards.Open(room.book) ||
		isPersonalWork(room.work) ||
		isAlone(hub, room.work)
	) {
		return false;
	}

	const standing = syncStandingOf(hub, room);
	const words = syncWordsOf(standing, room);

	const note = Option.filter(
		Option.flatMap(hub.shelf, ({ syncs }) =>
			Option.fromUndefinedOr(syncs[room.work]?.note)
		),
		(text) =>
			text !== "" &&
			(standing === "synced" || (standing === "failed" && isAdminIn(hub)))
	);

	return h.div.class("menu-section").children(
		h.details.class("sync-details").children(
			h.summary.children(SYNC_LABEL[standing]),
			words !== "" && h.p.children(words),
			Option.getOrUndefined(Option.map(note, (text) => h.p.children(text))),
			offersSwitch(hub, room) &&
				h.button
					.attr("type", "button")
					.class("btn btn-primary btn-sm")
					.disabled(room.isSwitching)
					.on("click", () => RoomMessage.ClickedSwitchToSynced())
					.children("Switch to the synced book"),
			isAdminIn(hub) && standing !== "syncing" && realignView(h, hub, room)
		)
	);
};

const removeImportView = (h: H, hub: HubShared, room: Room) =>
	hub.isOnline &&
	isPersonalWork(room.work) &&
	h.div.class("menu-section").children(
		h.p.class("menu-label").children("Personal import"),
		h.button
			.attr("type", "button")
			.class("btn btn-danger-ghost btn-sm")
			.on("click", () =>
				RoomMessage.RequestedConfirm({
					action: ConfirmAction.RemoveImport({
						work: room.work,
						title: titleIn(hub, room),
					}),
				})
			)
			.children("Remove from shelf…")
	);

export const bookMenuView = (h: H, hub: HubShared, room: Room) =>
	h.div
		.key("menu")
		.id(panelId("menu"))
		.class("popover")
		.attrs({ role: "dialog", "aria-label": "Book menu" })
		.children(
			summaryView(h, hub, room),
			nightstandView(h, hub, room),
			h.div
				.class("menu-section")
				.children(
					h.p.class("menu-label").children("On this device"),
					keepView(h, hub, room)
				),
			Book.guards.Open(room.book) && originalMenuView(h, room.book.contents),
			speechMenuView(h, hub, room),
			syncedView(h, hub, room),
			copiedView(h, hub, room),
			removeImportView(h, hub, room)
		);
