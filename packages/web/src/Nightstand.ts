import { Command } from "@effect/ui";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Standing } from "@prosody/domain/Reading/Nightstand.view";
import { readingOf } from "@prosody/domain/Reading/Reading.id";
import { Clock, Effect, Match, Option } from "effect";

import { HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { Move } from "./Model.ts";
import { RoomMessage } from "./RoomContract.ts";
import { userIn } from "./Ui.ts";

export const Stamp = Command.make(
	"Stamp",
	{ args: { work: WorkId, move: Move } },
	({ work, move }) =>
		Effect.map(Clock.currentTimeMillis, (at) =>
			RoomMessage.Stamped({ work, move, at })
		)
);

export const moveRequestsOf = (
	hub: HubShared,
	work: WorkId,
	move: Move,
	at: number
): ReadonlyArray<HubRequest> =>
	Option.match(userIn(hub), {
		onNone: () => [],
		onSome: (user) => {
			const args = { target: readingOf(user.id, work), at };

			return [
				Match.value(move).pipe(
					Match.when("open", () => HubRequest.RequestedOpenBook(args)),
					Match.when("finish", () => HubRequest.RequestedFinishBook(args)),
					Match.when("setAside", () => HubRequest.RequestedSetAside(args)),
					Match.exhaustive
				),
			];
		},
	});

export const standingOf = (
	hub: HubShared,
	work: string
): Option.Option<Standing> =>
	Option.flatMap(hub.nightstand, ({ works }) =>
		Option.fromUndefinedOr(works[work])
	);

export const dayOf = (at: number): string =>
	new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

const shortDayOf = (at: number): string =>
	new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export const lastReadOf = (device: string, at: number): string =>
	device === "" ? shortDayOf(at) : `${device} · ${shortDayOf(at)}`;
