import type { Html } from "@effect/ui/html";
import { OBLIGATION } from "@prosody/domain/Acquisition/ReleasePayload.command";
import type { GrabbedRelease } from "@prosody/domain/Acquisition/Wanted.view";
import { WorkId } from "@prosody/domain/Library/Work.id";

import { DeskPageMessage } from "./DeskUpdate.ts";
import { ConfirmAction } from "./Model.ts";
import { dayOf } from "./Nightstand.ts";
import { sizeIn } from "./OnDevice.ts";
import { roomHref } from "./Route.ts";
import { badgeView, emptyStateView } from "./Ui.ts";

type H = Html.H<DeskPageMessage>;

const DAY = 24 * 60 * 60 * 1000;

type Grabs = Readonly<Record<string, GrabbedRelease>>;

type Entry = readonly [string, GrabbedRelease];

export const isReleasable = (grabbed: GrabbedRelease): boolean =>
	grabbed.state === "arrived" && grabbed.seeded >= OBLIGATION.hours;

const isSettled = (grabbed: GrabbedRelease): boolean =>
	grabbed.shelf !== null && grabbed.seeded < OBLIGATION.hours;

export interface GrabGroups {
	readonly active: ReadonlyArray<Entry>;
	readonly shelved: ReadonlyArray<Entry>;
}

export const groupsOf = (grabs: Grabs): GrabGroups => {
	const entries = Object.entries(grabs).toReversed();

	return {
		active: entries.filter(([, grabbed]) => !isSettled(grabbed)),
		shelved: entries.filter(([, grabbed]) => isSettled(grabbed)),
	};
};

export const activityOf = (grabs: Grabs): string => {
	const all = Object.values(grabs);

	const counts = [
		[all.filter(({ state }) => state === "downloading").length, "downloading"],
		[all.filter(({ state }) => state === "stalled").length, "stalled"],
		[all.filter(isReleasable).length, "ready to release"],
	] as const;

	return counts
		.flatMap(([count, label]) => (count > 0 ? [`${count} ${label}`] : []))
		.join(" · ");
};

export const seedingOf = (seeded: number, arrived: number): string =>
	seeded >= OBLIGATION.hours
		? `Seeded ${OBLIGATION.hours} of ${OBLIGATION.hours} hours. Check your tracker before releasing it.`
		: `Seeded ${seeded} of ${OBLIGATION.hours} hours, owed by ${dayOf(arrived + OBLIGATION.days * DAY)}.`;

export const kindOf = (kind: "text" | "audio"): string =>
	kind === "audio" ? "Audiobook" : "Ebook";

const stateView = (h: H, grabbed: GrabbedRelease) => {
	if (grabbed.state === "downloading") {
		return badgeView(h, `${grabbed.percent}%`, "ink", false);
	}

	if (grabbed.state === "stalled") {
		return badgeView(h, "Stalled", "warn", false);
	}

	if (grabbed.shelf !== null) {
		return badgeView(h, "On the shelf", "ok", false);
	}

	return grabbed.note === ""
		? badgeView(h, "Shelving…", "neutral", true)
		: badgeView(h, "Not shelved", "danger", false);
};

const progressView = (h: H, grabbed: GrabbedRelease) =>
	grabbed.state === "downloading" &&
	h.div.class("grab-progress").children(
		h.div
			.class("progress-track")
			.attrs({
				role: "progressbar",
				"aria-label": "Download progress",
				"aria-valuenow": String(grabbed.percent),
				"aria-valuemin": "0",
				"aria-valuemax": "100",
			})
			.children(
				h.div.class("progress-fill").style({
					"--progress": String(
						Math.min(100, Math.max(0, grabbed.percent)) / 100
					),
				})
			)
	);

const problemView = (h: H, grabbed: GrabbedRelease) =>
	grabbed.note !== "" &&
	h.p.class("desk-meta is-danger").children(grabbed.note);

const seedingView = (h: H, grabbed: GrabbedRelease) =>
	grabbed.arrived !== null &&
	h.p.class("desk-meta").children(seedingOf(grabbed.seeded, grabbed.arrived));

const shelfView = (h: H, grabbed: GrabbedRelease) =>
	grabbed.shelf !== null &&
	h.p.class("desk-meta").children(
		"On the shelf at ",
		h.a
			.class("desk-link")
			.attr("href", roomHref(WorkId.make(grabbed.shelf.work)))
			.children(grabbed.shelf.shelfmark)
	);

const movesView = (
	h: H,
	grab: string,
	grabbed: GrabbedRelease,
	isOnline: boolean
) => {
	if (grabbed.state !== "arrived") {
		return h.div.class("desk-actions").children(
			h.button
				.attr("type", "button")
				.class("btn btn-secondary btn-sm")
				.disabled(!isOnline)
				.on("click", DeskPageMessage.ClickedGrabMove({ grab, move: "resume" }))
				.children("Resume"),
			h.button
				.attr("type", "button")
				.class("btn btn-danger-ghost btn-sm")
				.disabled(!isOnline)
				.on(
					"click",
					DeskPageMessage.RequestedConfirm({
						action: ConfirmAction.Abandon({ grab, title: grabbed.title }),
					})
				)
				.children("Abandon")
		);
	}

	return (
		isReleasable(grabbed) &&
		h.div.class("desk-actions").children(
			h.button
				.attr("type", "button")
				.class("btn btn-secondary btn-sm")
				.disabled(!isOnline)
				.on(
					"click",
					DeskPageMessage.RequestedConfirm({
						action: ConfirmAction.Release({ grab, title: grabbed.title }),
					})
				)
				.children("Release")
		)
	);
};

const grabView = (h: H, [grab, grabbed]: Entry, isOnline: boolean) =>
	h.li
		.key(grab)
		.class("desk-item")
		.children(
			h.div
				.class("desk-item-head")
				.children(
					h.h3
						.class("desk-item-title is-grab")
						.attr("dir", "auto")
						.children(grabbed.title),
					stateView(h, grabbed)
				),
			h.p
				.class("desk-meta")
				.attr("dir", "auto")
				.children(
					h.span
						.class("badge desk-kind")
						.children(kindOf(grabbed.release.kind)),
					`${sizeIn(grabbed.release.bytes)} · ${grabbed.release.title}`
				),
			progressView(h, grabbed),
			problemView(h, grabbed),
			seedingView(h, grabbed),
			shelfView(h, grabbed),
			movesView(h, grab, grabbed, isOnline)
		);

const groupView = (
	h: H,
	id: string,
	title: string,
	entries: ReadonlyArray<Entry>,
	isOnline: boolean
) =>
	entries.length > 0 &&
	h.section
		.class("grab-group")
		.attr("aria-labelledby", id)
		.children(
			h.h2.class("section-title").id(id).children(title),
			h.ol
				.class("desk-list")
				.children(entries.map((entry) => grabView(h, entry, isOnline)))
		);

export const grabsView = (h: H, grabs: Grabs, isOnline: boolean) => {
	const { active, shelved } = groupsOf(grabs);

	if (active.length === 0 && shelved.length === 0) {
		return [
			emptyStateView(h, {
				level: 2,
				title: "No grabs yet",
				body: "When you grab an offer from your wants, its download and shelving progress appears here.",
				action: [],
			}),
		];
	}

	return [
		groupView(h, "grabs-active", "Active & needing action", active, isOnline),
		groupView(h, "grabs-shelved", "On the shelf", shelved, isOnline),
	];
};
