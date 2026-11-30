import { Effect, Option, Schema } from "effect";
import { Command } from "foldkit";
import type { Update } from "foldkit";

import { copyUrl } from "./Copy.ts";
import { Book, Message } from "./Model.ts";
import type { Model } from "./Model.ts";
import { chapterOf, entryOf, titleOf } from "./Steps.ts";

const ICON = "/icon-512.png";

export const NowPlaying = Schema.Struct({
	title: Schema.String,
	author: Schema.String,
	chapter: Schema.String,
	artwork: Schema.String,
});

export type NowPlaying = typeof NowPlaying.Type;

const isSame = Schema.toEquivalence(Schema.Option(NowPlaying));

const nowPlaying = (model: Model): Option.Option<NowPlaying> =>
	Option.flatMap(model.room, (room) =>
		Book.match(room.book, {
			Open: ({ contents }) => {
				if (contents.audio === null) {
					return Option.none();
				}

				const entry = Option.getOrUndefined(entryOf(model, room.work));

				return Option.some({
					title: entry?.title ?? "",
					author: entry?.author ?? "",
					chapter: titleOf(contents, chapterOf(room, contents)),
					artwork:
						contents.cover === null ? ICON : copyUrl(room.work, contents.cover),
				});
			},
			Opening: () => Option.none(),
			Unmade: () => Option.none(),
			Failed: () => Option.none(),
		})
	);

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

export const Announce = Command.define("Announce", {
	args: NowPlaying.fields,
	messages: [Message.CompletedPlayer],
	execute: ({ title, author, chapter, artwork }) =>
		Effect.sync(() => {
			navigator.mediaSession.metadata = new MediaMetadata({
				title,
				artist: author,
				album: chapter,
				artwork: [artworkOf(artwork, location.origin)],
			});
		}).pipe(Effect.as(Message.CompletedPlayer())),
});

export const announceNow = (
	model: Model
): ReadonlyArray<ReturnType<typeof Announce>> =>
	Option.match(nowPlaying(model), {
		onNone: () => [],
		onSome: (now) => [Announce(now)],
	});

export const announced = <R>(
	before: Model,
	result: Update.Return<Model, Message, R>
): Update.Return<Model, Message, R> => {
	const now = nowPlaying(result.model);

	const commands = result.commands ?? [];

	if (
		Option.isNone(now) ||
		isSame(now, nowPlaying(before)) ||
		commands.some((command) => command.name === "Announce")
	) {
		return result;
	}

	return { ...result, commands: [...commands, Announce(now.value)] };
};
