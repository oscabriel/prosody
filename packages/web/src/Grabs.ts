import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Match, Option } from "effect";
import { Command } from "effect/ui";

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
	missingNoteOf,
	missingOf,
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

const wantMissingOf = (wanted: HubShared["wanted"], work: string) =>
	Option.flatMap(wanted, ({ wants }) =>
		Option.flatMap(Option.fromUndefinedOr(wants[work]), missingOf)
	);

export const clickedGrab = DeskPageDef.update(
	"ClickedGrab",
	($, { work, release }) => {
		if (!$.reads.hub.isOnline) {
			return withProblem($.model, OFFLINE_PROBLEM);
		}

		return Option.match(wantMissingOf($.reads.hub.wanted, work), {
			onSome: (missing) => withProblem($.model, missingNoteOf(missing)),
			onNone: () =>
				$.set(clearProblem($.model))
					.run(
						GrabRelease.make({
							input: { work: WorkId.make(work), release },
						}).pipe(Command.map(toOutcome))
					)
					.send(
						HubKey,
						toastOf(`Grabbed ${wantTitleOf($.reads.hub.wanted, work)}`)
					),
		});
	}
);

const commandOf = (grab: string, move: GrabMove) => {
	const args = { input: { grab: GrabId.make(grab) } };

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
