import { Clock, Duration, Effect, Option, Queue, Schema, Stream } from "effect";
import { Command, Dom, Mount, Render } from "foldkit";

import { saveRate } from "./Appearance.ts";
import { Message } from "./Model.ts";

export const PLAYER = "prosody-player";

export const SKIP_BACK = 15;

export const SKIP_AHEAD = 30;

const METADATA_WAIT = Duration.seconds(15);

const NOT_PLAYED = "The audio could not play";

const NOT_LOADED = "The audio could not be loaded";

class PlayRefused extends Schema.TaggedError<PlayRefused>()("PlayRefused", {
	reason: Schema.String,
}) {}

class AudioUnready extends Schema.TaggedError<AudioUnready>()(
	"AudioUnready",
	{}
) {}

class PositionRefused extends Schema.TaggedError<PositionRefused>()(
	"PositionRefused",
	{}
) {}

const RESUME_AFTER = 30_000;

const REWIND = 3;

const seeking = { token: 0, isPending: false };

const lastKnown = { time: 0, rate: 0, pausedAt: 0 };

const forget = (): void => {
	lastKnown.time = 0;
	lastKnown.rate = 0;
	lastKnown.pausedAt = 0;
};

export const rewindOf = (
	time: number,
	floor: number,
	pausedAt: number,
	now: number
): number =>
	pausedAt > 0 && now - pausedAt >= RESUME_AFTER
		? Math.max(Math.min(floor, time), time - REWIND)
		: time;

export const isSeekPending = (): boolean => seeking.isPending;

const player = (): HTMLAudioElement | undefined => {
	const element = document.querySelector(`#${PLAYER}`);

	return element instanceof HTMLAudioElement ? element : undefined;
};

const numberIn = (value: string | undefined, fallback: number): number => {
	const parsed = Number(value ?? "");

	return value !== undefined && value !== "" && Number.isFinite(parsed)
		? parsed
		: fallback;
};

const startPlaying = (
	audio: HTMLAudioElement
): Effect.Effect<Option.Option<string>> =>
	Effect.tryPromise({
		try: async () => {
			await audio.play();
		},
		catch: (error) =>
			new PlayRefused({
				reason:
					error instanceof DOMException && error.name === "AbortError"
						? ""
						: NOT_PLAYED,
			}),
	}).pipe(
		Effect.as(Option.none<string>()),
		Effect.catchTag("PlayRefused", ({ reason }) =>
			Effect.succeed(reason === "" ? Option.none() : Option.some(reason))
		)
	);

const rateOn = (audio: HTMLAudioElement, rate: number): void => {
	if (rate > 0) {
		lastKnown.rate = rate;
		audio.defaultPlaybackRate = rate;
		audio.playbackRate = rate;
	}
};

const knownTime = (audio: HTMLAudioElement): number =>
	lastKnown.time > 0 ? lastKnown.time : numberIn(audio.dataset.resumeTime, 0);

const knownRate = (audio: HTMLAudioElement): number =>
	lastKnown.rate > 0 ? lastKnown.rate : numberIn(audio.dataset.rate, 1);

const learnPosition = (audio: HTMLAudioElement): void => {
	if (
		!seeking.isPending &&
		audio.readyState > HTMLMediaElement.HAVE_NOTHING &&
		Number.isFinite(audio.currentTime)
	) {
		lastKnown.time = audio.currentTime;
	}
};

const learnRate = (audio: HTMLAudioElement): void => {
	if (audio.playbackRate > 0) {
		lastKnown.rate = audio.playbackRate;
	}
};

const metadataOf = (audio: HTMLAudioElement): Effect.Effect<boolean> =>
	audio.readyState >= HTMLMediaElement.HAVE_METADATA
		? Effect.succeed(true)
		: Effect.callback<undefined, AudioUnready>((resume) => {
				const listening = new AbortController();
				const options = { signal: listening.signal };

				audio.addEventListener(
					"loadedmetadata",
					() => {
						listening.abort();
						resume(Effect.undefined);
					},
					options
				);
				audio.addEventListener(
					"error",
					() => {
						listening.abort();
						resume(Effect.fail(new AudioUnready()));
					},
					options
				);

				return Effect.sync(() => {
					listening.abort();
				});
			}).pipe(
				Effect.timeoutOrElse({
					duration: METADATA_WAIT,
					orElse: () => Effect.fail(new AudioUnready()),
				}),
				Effect.as(true),
				Effect.catchTag("AudioUnready", () => Effect.succeed(false))
			);

type Sought = "sought" | "superseded" | "unready";

const seekTo = (
	audio: HTMLAudioElement,
	time: number,
	token: number
): Effect.Effect<Sought> =>
	Effect.map(metadataOf(audio), (isReady): Sought => {
		if (seeking.token !== token) {
			return "superseded";
		}

		seeking.isPending = false;

		if (!isReady) {
			return "unready";
		}

		audio.currentTime = time;

		return "sought";
	});

const seekToken = (audio: HTMLAudioElement): number => {
	seeking.token += 1;
	seeking.isPending = audio.readyState === HTMLMediaElement.HAVE_NOTHING;

	return seeking.token;
};

const isLost = (audio: HTMLAudioElement): boolean =>
	audio.error !== null ||
	audio.networkState === HTMLMediaElement.NETWORK_EMPTY ||
	(audio.readyState === HTMLMediaElement.HAVE_NOTHING &&
		audio.networkState !== HTMLMediaElement.NETWORK_LOADING &&
		!seeking.isPending);

const reloadAndPlay = (
	audio: HTMLAudioElement,
	resumeTime: number,
	rate: number
): Effect.Effect<Option.Option<string>> =>
	Effect.gen(function* () {
		seeking.token += 1;
		seeking.isPending = true;

		const { token } = seeking;

		audio.load();
		audio.currentTime = resumeTime;
		rateOn(audio, rate);

		lastKnown.time = resumeTime;

		const [failure, outcome] = yield* Effect.all(
			[startPlaying(audio), seekTo(audio, resumeTime, token)],
			{ concurrency: 2 }
		);

		return Option.isNone(failure) && outcome === "unready"
			? Option.some(NOT_LOADED)
			: failure;
	});

export const resumeAudio = (
	audio: HTMLAudioElement
): Effect.Effect<Option.Option<string>> =>
	Effect.gen(function* () {
		const now = yield* Clock.currentTimeMillis;
		const floor = numberIn(audio.dataset.floor, 0);
		const rate = knownRate(audio);

		const rewound = (time: number): number =>
			rewindOf(time, floor, lastKnown.pausedAt, now);

		if (isLost(audio)) {
			return yield* reloadAndPlay(audio, rewound(knownTime(audio)), rate);
		}

		const resumeTime = knownTime(audio);

		if (!seeking.isPending && audio.currentTime < 1 && resumeTime > 2) {
			audio.currentTime = resumeTime;
		}

		const back = rewound(audio.currentTime);

		if (!seeking.isPending && back < audio.currentTime) {
			audio.currentTime = back;
			lastKnown.time = back;
		}

		rateOn(audio, rate);

		return yield* startPlaying(audio);
	});

const failedOr = (failure: Option.Option<string>) =>
	Option.match(failure, {
		onNone: () => Message.CompletedPlayer(),
		onSome: (reason) => Message.AudioFailed({ reason }),
	});

const sessionIs = (state: MediaSessionPlaybackState) =>
	Effect.sync(() => {
		navigator.mediaSession.playbackState = state;
	});

const showPosition = (audio: HTMLAudioElement) =>
	Effect.try({
		try: () => {
			if (Number.isFinite(audio.duration) && audio.duration > 0) {
				navigator.mediaSession.setPositionState({
					duration: audio.duration,
					playbackRate: audio.playbackRate > 0 ? audio.playbackRate : 1,
					position: Math.max(0, Math.min(audio.currentTime, audio.duration)),
				});
			}
		},
		catch: () => new PositionRefused(),
	}).pipe(Effect.ignore);

const ACTIONS: ReadonlyArray<MediaSessionAction> = [
	"play",
	"pause",
	"seekbackward",
	"seekforward",
	"seekto",
	"previoustrack",
	"nexttrack",
];

type Controlled =
	| typeof Message.AudioFailed.Type
	| typeof Message.PressedMediaChapter.Type;

const takeControls = (
	audio: HTMLAudioElement,
	emit: (message: Controlled) => void
) =>
	Effect.sync(() => {
		const session = navigator.mediaSession;

		session.setActionHandler("play", () => {
			Effect.runFork(
				resumeAudio(audio).pipe(
					Effect.tap((failure) =>
						Effect.sync(() => {
							if (Option.isSome(failure)) {
								emit(Message.AudioFailed({ reason: failure.value }));
							}
						})
					)
				)
			);
		});
		session.setActionHandler("pause", () => {
			audio.pause();
		});
		session.setActionHandler("seekbackward", ({ seekOffset }) => {
			audio.currentTime = Math.max(
				0,
				audio.currentTime - (seekOffset ?? SKIP_BACK)
			);
		});
		session.setActionHandler("seekforward", ({ seekOffset }) => {
			const ahead = audio.currentTime + (seekOffset ?? SKIP_AHEAD);

			audio.currentTime = Number.isFinite(audio.duration)
				? Math.min(audio.duration, ahead)
				: ahead;
		});
		session.setActionHandler("seekto", ({ seekTime }) => {
			if (seekTime !== undefined && Number.isFinite(seekTime)) {
				audio.currentTime = seekTime;
			}
		});
		session.setActionHandler("previoustrack", () => {
			emit(Message.PressedMediaChapter({ by: -1 }));
		});
		session.setActionHandler("nexttrack", () => {
			emit(Message.PressedMediaChapter({ by: 1 }));
		});
	});

const dropControls = Effect.sync(() => {
	const session = navigator.mediaSession;

	for (const action of ACTIONS) {
		session.setActionHandler(action, null);
	}

	session.metadata = null;
	session.playbackState = "none";
	seeking.token += 1;
	seeking.isPending = false;
	forget();
});

const controls = (audio: HTMLAudioElement): Stream.Stream<Controlled> =>
	Stream.callback<Controlled>((queue) =>
		Effect.acquireRelease(
			takeControls(audio, (message) => {
				Queue.offerUnsafe(queue, message);
			}),
			() => dropControls
		)
	);

const failureIn = (audio: HTMLAudioElement): string => {
	const message = audio.error?.message ?? "";

	return message === "" ? NOT_LOADED : message;
};

type Heard =
	| Controlled
	| typeof Message.Played.Type
	| typeof Message.Paused.Type
	| typeof Message.Ticked.Type
	| typeof Message.AudioWaiting.Type
	| typeof Message.AudioReady.Type
	| typeof Message.AudioEnded.Type;

export const Listen = Mount.defineStream("Listen", {
	messages: [
		Message.Played,
		Message.Paused,
		Message.Ticked,
		Message.AudioWaiting,
		Message.AudioReady,
		Message.AudioFailed,
		Message.AudioEnded,
		Message.PressedMediaChapter,
	],
	execute: ({ element }) => {
		if (!(element instanceof HTMLAudioElement)) {
			return Stream.empty;
		}

		const audio = element;

		const on = (type: keyof HTMLMediaElementEventMap) =>
			Stream.fromEventListener(audio, type);

		const played = on("play").pipe(
			Stream.tap(() =>
				Effect.sync(() => {
					lastKnown.pausedAt = 0;
				})
			),
			Stream.tap(() => sessionIs("playing")),
			Stream.tap(() => showPosition(audio)),
			Stream.map(() => Message.Played({ at: Date.now() }))
		);

		const paused = on("pause").pipe(
			Stream.tap(() =>
				Effect.map(Clock.currentTimeMillis, (now) => {
					learnPosition(audio);
					lastKnown.pausedAt = audio.ended ? 0 : now;
				})
			),
			Stream.tap(() => sessionIs("paused")),
			Stream.tap(() => showPosition(audio)),
			Stream.map(() =>
				Message.Paused({ time: audio.currentTime, at: Date.now() })
			)
		);

		const ticked = on("timeupdate").pipe(
			Stream.tap(() => showPosition(audio)),
			Stream.filter(() => !seeking.isPending),
			Stream.tap(() =>
				Effect.sync(() => {
					learnPosition(audio);
				})
			),
			Stream.map(() =>
				Message.Ticked({ time: audio.currentTime, at: Date.now() })
			)
		);

		const sought = on("seeked").pipe(
			Stream.tap(() =>
				Effect.sync(() => {
					learnPosition(audio);
					lastKnown.pausedAt = 0;
				})
			)
		);

		const rated = on("ratechange").pipe(
			Stream.tap(() =>
				Effect.sync(() => {
					learnRate(audio);
				})
			)
		);

		const positioned = Stream.mergeAll([on("loadedmetadata"), sought, rated], {
			concurrency: "unbounded",
		}).pipe(
			Stream.tap(() => showPosition(audio)),
			Stream.drain
		);

		const waiting = Stream.merge(
			on("waiting"),
			on("stalled").pipe(
				Stream.filter(
					() => audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
				)
			)
		).pipe(Stream.map(() => Message.AudioWaiting()));

		const ready = Stream.merge(on("playing"), on("canplay")).pipe(
			Stream.map(() => Message.AudioReady())
		);

		const failed = on("error").pipe(
			Stream.map(() => Message.AudioFailed({ reason: failureIn(audio) }))
		);

		const ended = on("ended").pipe(
			Stream.tap(() =>
				Effect.sync(() => {
					lastKnown.time = 0;
					lastKnown.pausedAt = 0;
				})
			),
			Stream.tap(() => sessionIs("none")),
			Stream.map(() => Message.AudioEnded())
		);

		const heard: ReadonlyArray<Stream.Stream<Heard>> = [
			controls(audio),
			played,
			paused,
			ticked,
			positioned,
			waiting,
			ready,
			failed,
			ended,
		];

		return Stream.mergeAll(heard, { concurrency: "unbounded" });
	},
});

export const Play = Command.define("Play", {
	messages: [Message.CompletedPlayer, Message.AudioFailed],
	execute: Effect.suspend(() => {
		const audio = player();

		return audio === undefined
			? Effect.succeed(Message.CompletedPlayer())
			: Effect.map(resumeAudio(audio), failedOr);
	}),
});

export const Pause = Command.define("Pause", {
	messages: [Message.CompletedPlayer],
	execute: Effect.sync(() => player()?.pause()).pipe(
		Effect.as(Message.CompletedPlayer())
	),
});

const playerOnPage = Effect.suspend(() => {
	const audio = player();

	return audio === undefined
		? Render.afterCommit.pipe(
				Effect.map(() => Option.fromUndefinedOr(player()))
			)
		: Effect.succeedSome(audio);
});

const seekOn = (audio: HTMLAudioElement, time: number, play: boolean) =>
	Effect.gen(function* () {
		lastKnown.time = time;
		lastKnown.pausedAt = 0;

		if (play && isLost(audio)) {
			return failedOr(yield* reloadAndPlay(audio, time, knownRate(audio)));
		}

		const outcome = yield* seekTo(audio, time, seekToken(audio));

		if (!play || outcome === "superseded") {
			return Message.CompletedPlayer();
		}

		if (outcome === "unready") {
			return Message.AudioFailed({ reason: NOT_LOADED });
		}

		rateOn(audio, knownRate(audio));

		return failedOr(yield* startPlaying(audio));
	});

export const Seek = Command.define("Seek", {
	args: { time: Schema.Finite, play: Schema.Boolean },
	messages: [Message.CompletedPlayer, Message.AudioFailed],
	execute: ({ time, play }) =>
		Effect.flatMap(playerOnPage, (found) =>
			Option.match(found, {
				onNone: () => Effect.succeed(Message.CompletedPlayer()),
				onSome: (audio) => seekOn(audio, time, play),
			})
		),
});

export const Reseek = Command.define("Reseek", {
	args: { time: Schema.Finite },
	messages: [Message.CompletedPlayer, Message.AudioFailed],
	execute: ({ time }) =>
		Render.afterCommit.pipe(
			Effect.flatMap(() =>
				Option.match(Option.fromUndefinedOr(player()), {
					onNone: () => Effect.succeed(Message.CompletedPlayer()),
					onSome: (audio) => seekOn(audio, time, false),
				})
			)
		),
});

export const SyncPlayer = Command.define("SyncPlayer", {
	args: { isPlaying: Schema.Boolean, time: Schema.Finite },
	messages: [Message.Played, Message.Paused, Message.CompletedPlayer],
	execute: ({ isPlaying, time }) =>
		Effect.gen(function* () {
			const audio = player();

			if (audio === undefined) {
				return Message.CompletedPlayer();
			}

			if (!seeking.isPending && audio.currentTime < 1 && time > 2) {
				audio.currentTime = time;
			}

			yield* sessionIs(audio.paused ? "paused" : "playing");
			yield* showPosition(audio);

			const at = yield* Clock.currentTimeMillis;

			if (isPlaying && audio.paused) {
				return Message.Paused({ time: audio.currentTime, at });
			}

			return !isPlaying && !audio.paused
				? Message.Played({ at })
				: Message.CompletedPlayer();
		}),
});

export const SetRate = Command.define("SetRate", {
	args: { rate: Schema.Finite },
	messages: [Message.CompletedPlayer],
	execute: ({ rate }) =>
		Effect.sync(() => {
			const audio = player();

			if (audio === undefined) {
				lastKnown.rate = rate;
			} else {
				rateOn(audio, rate);
			}
		}).pipe(Effect.as(Message.CompletedPlayer())),
});

export const SaveRate = Command.define("SaveRate", {
	args: { rate: Schema.Finite },
	messages: [Message.CompletedPlayer],
	execute: ({ rate }) =>
		saveRate(rate).pipe(Effect.as(Message.CompletedPlayer())),
});

const RELEASE = Duration.millis(180);

const timeOn = (range: Element): number | undefined => {
	if (!(range instanceof HTMLInputElement)) {
		return undefined;
	}

	const start = Number(range.dataset.start ?? "0");
	const within = Number(range.value);

	return Number.isFinite(start) && Number.isFinite(within)
		? start + within
		: undefined;
};

export const Scrub = Mount.defineStream("Scrub", {
	messages: [Message.ScrubbedAudio, Message.CommittedScrub],
	execute: ({ element }) => {
		const moved = Dom.streamFromEventFilterMap({
			target: element,
			type: "input",
			filterMapEvent: () =>
				Option.map(Option.fromUndefinedOr(timeOn(element)), (time) =>
					Message.ScrubbedAudio({ time })
				),
		});

		const released = Stream.fromEventListener(element, "change").pipe(
			Stream.debounce(RELEASE),
			Stream.flatMap(() =>
				Option.match(Option.fromUndefinedOr(timeOn(element)), {
					onNone: () => Stream.empty,
					onSome: (time) =>
						Stream.succeed(Message.CommittedScrub({ time, at: Date.now() })),
				})
			)
		);

		return Stream.merge(moved, released);
	},
});
