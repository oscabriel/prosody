import { Command } from "@effect/ui";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Match, Option } from "effect";

import { DeskPageDef, withProblem } from "./DeskUpdate.ts";
import { HubKey } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import type { GrabMove } from "./Model.ts";
import {
	AbandonGrab,
	GrabRelease,
	ReleasePayload,
	ResumeGrab,
} from "./Prosody.ts";
import {
	clearProblem,
	OFFLINE_PROBLEM,
	toastOf,
	toOutcome,
	wantTitleOf,
} from "./Wants.ts";

const grabTitleOf = (wanted: HubShared["wanted"], grab: string): string =>
	Option.match(wanted, {
		onNone: () => "the grab",
		onSome: ({ grabs }) => grabs[grab]?.title ?? "the grab",
	});

export const clickedGrab = DeskPageDef.update(
	"ClickedGrab",
	($, { work, release }) =>
		$.reads.hub.isOnline
			? $.set(clearProblem($.model))
					.run(
						GrabRelease.make({
							target: WorkId.make(work),
							input: { release },
						}).pipe(Command.map(toOutcome))
					)
					.send(
						HubKey,
						toastOf(`Grabbed ${wantTitleOf($.reads.hub.wanted, work)}`)
					)
			: withProblem($.model, OFFLINE_PROBLEM)
);

const commandOf = (grab: string, move: GrabMove) => {
	const args = { target: GrabId.make(grab), input: {} };

	return Match.value(move).pipe(
		Match.when("resume", () =>
			ResumeGrab.make(args).pipe(Command.map(toOutcome))
		),
		Match.when("abandon", () =>
			AbandonGrab.make(args).pipe(Command.map(toOutcome))
		),
		Match.when("release", () =>
			ReleasePayload.make(args).pipe(Command.map(toOutcome))
		),
		Match.exhaustive
	);
};

const TOAST: Readonly<Record<GrabMove, (title: string) => string>> = {
	resume: (title) => `Resumed ${title}`,
	abandon: () => "Abandoned grab",
	release: () => "Released payload",
};

export const movingGrab = (grab: string, move: GrabMove) =>
	DeskPageDef.update(($) =>
		$.reads.hub.isOnline
			? $.set(clearProblem($.model))
					.run(commandOf(grab, move))
					.send(
						HubKey,
						toastOf(TOAST[move](grabTitleOf($.reads.hub.wanted, grab)))
					)
			: withProblem($.model, OFFLINE_PROBLEM)
	);

export const clickedGrabMove = DeskPageDef.update(
	"ClickedGrabMove",
	($, { grab, move }) => $.combine(movingGrab(grab, move))
);
