import type { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { Array, Clock, Effect, Layer, Option, Order } from "effect";

import { GrabTorrents } from "../src/GrabTorrents.ts";

interface Remembered {
	readonly grab: GrabId;
	readonly hash: string;
	readonly createdAt: number;
}

const oldestFirst = Order.combine(
	Order.mapInput(Order.Number, ({ createdAt }: Remembered) => createdAt),
	Order.mapInput(Order.String, ({ grab }: Remembered) => grab)
);

export const makeFakeGrabTorrents = (): GrabTorrents["Service"] => {
	const rows = new Map<string, Remembered>();

	return GrabTorrents.of({
		remember: (grab, hash) =>
			Effect.map(Clock.currentTimeMillis, (createdAt) => {
				rows.set(grab, { grab, hash: hash.toLowerCase(), createdAt });
			}),
		hashOf: (grab) =>
			Effect.sync(() =>
				Option.map(Option.fromUndefinedOr(rows.get(grab)), ({ hash }) => hash)
			),
		all: Effect.sync(() => {
			const byHash = new Map<string, Array<GrabId>>();

			for (const { hash, grab } of Array.sort(rows.values(), oldestFirst)) {
				const list = byHash.get(hash);

				if (list === undefined) {
					byHash.set(hash, [grab]);
				} else {
					list.push(grab);
				}
			}

			return byHash;
		}),
		forget: (grab) =>
			Effect.sync(() => {
				rows.delete(grab);
			}),
	});
};

export const FakeGrabTorrents = Layer.sync(GrabTorrents, makeFakeGrabTorrents);
