import { Cause, Effect, Option, Queue, Schema, Stream } from "effect";
import { Command, Component, Mount } from "effect/ui";

import { SiteMessage } from "./Model.ts";
import { LENGTH, sentenceAt } from "./Passage.ts";

export const PLAYER = "passage-player";

export const PROGRESS_FILL = "passage-progress-fill";

const player = (): HTMLAudioElement | undefined => {
	const element = document.querySelector(`#${PLAYER}`);

	return element instanceof HTMLAudioElement ? element : undefined;
};

const paintProgress = (time: number): void => {
	const fill = document.querySelector(`#${PROGRESS_FILL}`);

	if (fill instanceof HTMLElement) {
		const ratio = Math.min(1, Math.max(0, time / LENGTH));

		fill.style.transform = `scaleX(${String(ratio)})`;
	}
};

const isAbort = (cause: unknown): boolean =>
	cause instanceof DOMException && cause.name === "AbortError";

const waitForMetadata = (audio: HTMLAudioElement) =>
	audio.readyState >= 1
		? Effect.succeed(true)
		: Effect.callback<boolean, Cause.UnknownError>((resume) => {
				const onReady = () => {
					cleanup();
					resume(Effect.succeed(true));
				};

				const onError = () => {
					cleanup();
					resume(Effect.fail(new Cause.UnknownError("Audio failed to load")));
				};

				const cleanup = () => {
					audio.removeEventListener("loadedmetadata", onReady);
					audio.removeEventListener("canplay", onReady);
					audio.removeEventListener("error", onError);
				};

				audio.addEventListener("loadedmetadata", onReady, { once: true });
				audio.addEventListener("canplay", onReady, { once: true });
				audio.addEventListener("error", onError, { once: true });
				audio.load();

				return Effect.sync(cleanup);
			}).pipe(Effect.orElseSucceed(() => false));

const startPlaying = (audio: HTMLAudioElement | undefined) =>
	audio === undefined
		? Effect.succeed(Component.noop)
		: Effect.tryPromise({
				try: async () => {
					await audio.play();
				},
				catch: (cause) => new Cause.UnknownError(cause),
			}).pipe(
				Effect.match({
					onFailure: (failure): SiteMessage | typeof Component.noop =>
						isAbort(failure.cause) ? Component.noop : SiteMessage.Failed(),
					onSuccess: (): SiteMessage | typeof Component.noop => Component.noop,
				})
			);

const framesFor = (audio: HTMLAudioElement): Stream.Stream<SiteMessage> =>
	Stream.callback<SiteMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				let frame = 0;
				let lastSecond = -1;
				let lastSentence: number | null = null;

				const step = () => {
					if (!audio.paused && !audio.ended) {
						const time = audio.currentTime;

						paintProgress(time);

						const whole = Math.floor(time);
						const spoken = sentenceAt(time);

						if (whole !== lastSecond || spoken !== lastSentence) {
							lastSecond = whole;
							lastSentence = spoken;
							Queue.offerUnsafe(queue, SiteMessage.Ticked({ time }));
						}

						frame = window.requestAnimationFrame(step);
					} else {
						frame = 0;
					}
				};

				const start = () => {
					if (frame === 0) {
						frame = window.requestAnimationFrame(step);
					}
				};

				const stop = () => {
					if (frame !== 0) {
						window.cancelAnimationFrame(frame);
						frame = 0;
					}
				};

				audio.addEventListener("play", start);
				audio.addEventListener("playing", start);
				audio.addEventListener("pause", stop);
				audio.addEventListener("ended", stop);

				if (!audio.paused && !audio.ended) {
					start();
				}

				return () => {
					stop();
					audio.removeEventListener("play", start);
					audio.removeEventListener("playing", start);
					audio.removeEventListener("pause", stop);
					audio.removeEventListener("ended", stop);
				};
			}),
			(cleanup) => Effect.sync(cleanup)
		)
	);

export const Listen = Mount.makeStream(
	"Listen",
	{},
	(audio: HTMLAudioElement): Stream.Stream<SiteMessage> => {
		if (!(audio instanceof HTMLAudioElement)) {
			return Stream.empty;
		}

		const played = Stream.fromEventListener(audio, "playing").pipe(
			Stream.map(() => SiteMessage.Played())
		);

		const buffering = Stream.fromEventListener(audio, "waiting").pipe(
			Stream.map(() => SiteMessage.Buffering())
		);

		const paused = Stream.fromEventListener(audio, "pause").pipe(
			Stream.flatMap(() =>
				audio.ended ? Stream.empty : Stream.succeed(SiteMessage.Paused())
			)
		);

		const ended = Stream.fromEventListener(audio, "ended").pipe(
			Stream.tap(() =>
				Effect.sync(() => {
					paintProgress(LENGTH);
				})
			),
			Stream.map(() => SiteMessage.Ended())
		);

		const failed = Stream.fromEventListener(audio, "error").pipe(
			Stream.map(() => SiteMessage.Failed())
		);

		const ticked = Stream.fromEventListener(audio, "timeupdate").pipe(
			Stream.tap(() =>
				Effect.sync(() => {
					paintProgress(audio.currentTime);
				})
			),
			Stream.map(() => SiteMessage.Ticked({ time: audio.currentTime }))
		);

		return Stream.mergeAll(
			[played, buffering, paused, ended, failed, ticked, framesFor(audio)],
			{ concurrency: "unbounded" }
		);
	}
);

const parsedTime = (range: HTMLInputElement): Option.Option<number> => {
	const value = Number(range.value);

	return Number.isFinite(value)
		? Option.some(Math.min(LENGTH, Math.max(0, value)))
		: Option.none();
};

export const Scrub = Mount.makeStream(
	"Scrub",
	{},
	(range: HTMLInputElement): Stream.Stream<SiteMessage> => {
		if (!(range instanceof HTMLInputElement)) {
			return Stream.empty;
		}

		return Stream.fromEventListener(range, "input").pipe(
			Stream.flatMap(() =>
				Option.match(parsedTime(range), {
					onNone: () => Stream.empty,
					onSome: (time) => {
						paintProgress(time);

						return Stream.succeed(SiteMessage.Scrubbed({ time }));
					},
				})
			)
		);
	}
);

export const RoomKeys = Mount.makeStream(
	"RoomKeys",
	{},
	(element: HTMLElement): Stream.Stream<SiteMessage> =>
		Stream.fromEventListener(element, "keydown").pipe(
			Stream.flatMap((event): Stream.Stream<SiteMessage> => {
				if (
					!(event instanceof KeyboardEvent) ||
					event.target instanceof HTMLInputElement ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey
				) {
					return Stream.empty;
				}

				if (
					(event.key === "Enter" || event.key === " ") &&
					event.target instanceof HTMLElement &&
					event.target.dataset.index !== undefined
				) {
					const index = Number(event.target.dataset.index);

					if (Number.isInteger(index)) {
						event.preventDefault();

						return Stream.succeed(SiteMessage.ClickedSentence({ index }));
					}
				}

				if (event.key === "ArrowLeft") {
					event.preventDefault();

					return Stream.succeed(SiteMessage.SteppedSentence({ delta: -1 }));
				}

				if (event.key === "ArrowRight") {
					event.preventDefault();

					return Stream.succeed(SiteMessage.SteppedSentence({ delta: 1 }));
				}

				return Stream.empty;
			})
		)
);

export const Play = Command.make("Play", {}, () =>
	Effect.gen(function* () {
		const audio = player();

		if (audio !== undefined && audio.ended) {
			audio.currentTime = 0;
			paintProgress(0);
		}

		return yield* startPlaying(audio);
	})
);

export const Pause = Command.make("Pause", {}, () =>
	Effect.sync(() => player()?.pause()).pipe(Effect.as(Component.noop))
);

export const Seek = Command.make(
	"Seek",
	{ args: { time: Schema.Finite } },
	({ time }) =>
		Effect.gen(function* () {
			const audio = player();

			paintProgress(time);

			if (audio === undefined) {
				return Component.noop;
			}

			const ready = yield* waitForMetadata(audio);

			if (!ready) {
				return SiteMessage.Failed();
			}

			audio.currentTime = time;

			return Component.noop;
		})
);

export const PlayFrom = Command.make(
	"PlayFrom",
	{ args: { time: Schema.Finite } },
	({ time }) =>
		Effect.gen(function* () {
			const audio = player();

			paintProgress(time);

			if (audio === undefined) {
				return Component.noop;
			}

			const ready = yield* waitForMetadata(audio);

			if (!ready) {
				return SiteMessage.Failed();
			}

			audio.currentTime = time;

			return yield* startPlaying(audio);
		})
);
