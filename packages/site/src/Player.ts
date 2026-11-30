import { Command, Component, Mount } from "@effect/ui";
import { Cause, Effect, Schema, Stream } from "effect";

import { SiteMessage } from "./Model.ts";

export const PLAYER = "passage-player";

const player = (): HTMLAudioElement | undefined => {
	const element = document.querySelector(`#${PLAYER}`);

	return element instanceof HTMLAudioElement ? element : undefined;
};

const startPlaying = (audio: HTMLAudioElement | undefined) =>
	audio === undefined
		? Effect.void
		: Effect.tryPromise({
				try: async () => {
					await audio.play();
				},
				catch: (cause) => new Cause.UnknownError(cause),
			}).pipe(Effect.ignore);

export const Listen = Mount.makeStream(
	"Listen",
	{},
	(audio: HTMLAudioElement) => {
		const played = Stream.fromEventListener(audio, "play").pipe(
			Stream.map(() => SiteMessage.Played())
		);

		const paused = Stream.fromEventListener(audio, "pause").pipe(
			Stream.map(() => SiteMessage.Paused())
		);

		const ticked = Stream.fromEventListener(audio, "timeupdate").pipe(
			Stream.map(() => SiteMessage.Ticked({ time: audio.currentTime }))
		);

		return Stream.merge(played, Stream.merge(paused, ticked));
	}
);

export const Play = Command.make("Play", {}, () =>
	Effect.suspend(() => startPlaying(player())).pipe(Effect.as(Component.noop))
);

export const Pause = Command.make("Pause", {}, () =>
	Effect.sync(() => player()?.pause()).pipe(Effect.as(Component.noop))
);

export const PlayFrom = Command.make(
	"PlayFrom",
	{ args: { time: Schema.Finite } },
	({ time }) =>
		Effect.gen(function* () {
			const audio = player();

			if (audio !== undefined) {
				audio.currentTime = time;
			}

			yield* startPlaying(audio);

			return Component.noop;
		})
);
