import * as Domain from "@alchemy.run/domain";
import { Effect, Schema } from "effect";

import { ReaderId } from "../Reader.id.ts";
import { asReader, Forbidden, Session } from "../Session.middleware.ts";
import { Reading } from "./Reading.aggregate.ts";
import { readerOf, workOf } from "./Reading.id.ts";
import type { ReadingId } from "./Reading.id.ts";
import { Moment, Stage } from "./Stage.ts";

export const Standing = Schema.Struct({
	stage: Stage,
	...Moment.fields,
	progress: Schema.NullOr(Schema.Finite).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	),
});

export type Standing = typeof Standing.Type;

const to = (
	stage: Stage,
	{ at, device }: Moment,
	progress: number | null
): Standing => ({
	stage,
	at,
	device,
	progress,
});

const within = (progress: number | null): number | null =>
	progress === null ? null : Math.min(1, Math.max(0, progress));

const Stand = Schema.Struct({ works: Schema.Record(Schema.String, Standing) });

const withoutWork = (
	works: Readonly<Record<string, Standing>>,
	work: string
): Record<string, Standing> =>
	Object.fromEntries(Object.entries(works).filter(([key]) => key !== work));

const moved = (
	stand: typeof Stand.Type,
	reading: ReadingId,
	stage: Stage,
	moment: Moment
): typeof Stand.Type => {
	const work = workOf(reading);

	return {
		works: {
			...stand.works,
			[work]: to(stage, moment, stand.works[work]?.progress ?? null),
		},
	};
};

export class Nightstand extends Domain.View("Nightstand", {
	from: [Reading],
	key: ReaderId,
	middleware: [Session],
	rejects: [Forbidden],
	keyOf: { Reading: ({ source }) => readerOf(source.id) },
	state: Stand,
	initial: { works: {} },
	evolve: {
		PlaceKept: (stand, e, { source }) => {
			const work = workOf(source.id);

			const standing = stand.works[work];

			return standing?.stage === "reading"
				? {
						works: {
							...stand.works,
							[work]: to("reading", e, within(e.progress) ?? standing.progress),
						},
					}
				: stand;
		},
		BookOpened: (stand, e, { source }) => moved(stand, source.id, "reading", e),
		BookFinished: (stand, e, { source }) =>
			moved(stand, source.id, "finished", e),
		BookSetAside: (stand, e, { source }) =>
			moved(stand, source.id, "setAside", e),
		ReadingCleared: (stand, _e, { source }) => ({
			works: withoutWork(stand.works, workOf(source.id)),
		}),
	},
}) {}

export const judgeNightstand = Effect.fn(function* (
	request: Domain.Read.Request<ReaderId>
) {
	yield* asReader(request.key);
});

export const NightstandLive = Nightstand.toLayer(
	Effect.succeed(judgeNightstand)
);
