import { Effect, Option, Schema } from "effect";
import { Command, Component } from "effect/ui";

import { activeKindIn, copyUrl } from "./Copy.ts";
import type { HubShared } from "./HubContract.ts";
import { Book } from "./Model.ts";
import type { Room } from "./RoomContract.ts";
import { chapterOf, entryOf, isCommand, titleOf } from "./Steps.ts";
import type { RoomCommand, Step } from "./Steps.ts";

const ICON = "/icon-512.png";

export const NowPlaying = Schema.Struct({
	title: Schema.String,
	author: Schema.String,
	chapter: Schema.String,
	artwork: Schema.String,
});

export type NowPlaying = typeof NowPlaying.Type;

const isSame = Schema.toEquivalence(Schema.Option(NowPlaying));

export const nowPlaying = (
	hub: HubShared,
	room: Room
): Option.Option<NowPlaying> =>
	Book.match(room.book, {
		Open: ({ contents }): Option.Option<NowPlaying> => {
			const kind = activeKindIn(room, contents);

			if (contents.audio === null || kind === "text") {
				return Option.none();
			}

			const entry = Option.getOrUndefined(entryOf(hub, room.work));

			return Option.some({
				title: entry?.title ?? "",
				author: entry?.author ?? "",
				chapter: titleOf(contents, chapterOf(room, contents), kind),
				artwork:
					contents.cover === null ? ICON : copyUrl(room.work, contents.cover),
			});
		},
		Opening: () => Option.none(),
		Unmade: () => Option.none(),
		Failed: () => Option.none(),
	});

const typeOf = (path: string): string | undefined => {
	const lower = path.toLowerCase().split("?")[0] ?? "";

	if (lower.endsWith(".png")) {
		return "image/png";
	}

	if (lower.endsWith(".webp")) {
		return "image/webp";
	}

	return lower.endsWith(".jpg") || lower.endsWith(".jpeg")
		? "image/jpeg"
		: undefined;
};

export const artworkOf = (artwork: string, origin: string): MediaImage => {
	const src = new URL(artwork, origin).href;
	const type = typeOf(artwork);

	if (artwork === ICON) {
		return { src, sizes: "512x512", type: "image/png" };
	}

	return type === undefined ? { src } : { src, type };
};

const hasMediaSession = (): boolean =>
	"navigator" in globalThis &&
	"mediaSession" in navigator &&
	"MediaMetadata" in globalThis &&
	"location" in globalThis;

export const Announce = Command.make(
	"Announce",
	{ args: NowPlaying.fields },
	({ title, author, chapter, artwork }) =>
		Effect.sync(() => {
			if (!hasMediaSession()) {
				return;
			}

			navigator.mediaSession.metadata = new MediaMetadata({
				title,
				artist: author,
				album: chapter,
				artwork: [artworkOf(artwork, location.origin)],
			});
		}).pipe(Effect.ignore, Effect.as(Component.noop))
);

export const announceNow = (
	hub: HubShared,
	room: Room
): ReadonlyArray<RoomCommand> =>
	Option.match(nowPlaying(hub, room), {
		onNone: () => [],
		onSome: (now) => [Announce.make(now)],
	});

const isAnnounce = (order: Step[1][number]): boolean =>
	isCommand(order) && order.name === "Announce";

export const announced = (
	was: Option.Option<NowPlaying>,
	hub: HubShared,
	step: Step
): Step => {
	const [room, orders] = step;
	const now = nowPlaying(hub, room);

	if (Option.isNone(now) || isSame(now, was) || orders.some(isAnnounce)) {
		return step;
	}

	return [room, [...orders, Announce.make(now.value)]];
};
