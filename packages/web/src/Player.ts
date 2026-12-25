import {
	Clock,
	Duration,
	Effect,
	Option,
	Queue,
	Schedule,
	Schema,
	Stream,
} from "effect";
import { Command, Component, Mount } from "effect/ui";

import { saveRate } from "./Appearance.ts";
import { afterPaint } from "./Dom.ts";
import { RoomMessage } from "./RoomContract.ts";
import { timeOn as timeOnTrack, trackOf, withinTrack } from "./Tracks.ts";

export const PLAYER = "prosody-player";

export const SKIP_BACK = 15;

export const SKIP_AHEAD = 30;

const METADATA_WAIT = Duration.seconds(15);

const TRACK_CHECKS = Schedule.max([
	Schedule.spaced("10 millis"),
	Schedule.recurs(200),
]);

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

type PlayerResult = RoomMessage | Component.Noop;

const player = (): HTMLAudioElement | undefined => {
	if (!("document" in globalThis)) {
		return undefined;
	}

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

const trackIn = (audio: HTMLAudioElement): number =>
	numberIn(audio.dataset.track, 0);

const timeOf = (audio: HTMLAudioElement): number =>
	timeOnTrack(trackIn(audio), audio.currentTime);

const knownTime = (audio: HTMLAudioElement): number => {
	const known =
		lastKnown.time > 0 ? lastKnown.time : numberIn(audio.dataset.resumeTime, 0);

	return trackOf(known) === trackIn(audio)
		? known
		: timeOnTrack(trackIn(audio), 0);
};

const knownRate = (audio: HTMLAudioElement): number =>
	lastKnown.rate > 0 ? lastKnown.rate : numberIn(audio.dataset.rate, 1);

const positionOf = (audio: HTMLAudioElement): number =>
	seeking.isPending || audio.readyState === HTMLMediaElement.HAVE_NOTHING
		? knownTime(audio)
		: timeOf(audio);

export const leavingRoom = (): RoomMessage => {
	const audio = player();
	const at = Date.now();

	return audio === undefined || seeking.isPending || audio.readyState === 0
		? RoomMessage.PageHidden({ at })
		: RoomMessage.PageHidden({ at, time: timeOf(audio) });
};

export const KeepLeaving = Command.make(
	"KeepLeaving",
	{},
	(): Effect.Effect<PlayerResult> => Effect.sync(leavingRoom)
);

const learnPosition = (audio: HTMLAudioElement): void => {
	if (
		!seeking.isPending &&
		audio.readyState > HTMLMediaElement.HAVE_NOTHING &&
		Number.isFinite(audio.currentTime)
	) {
		lastKnown.time = timeOf(audio);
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

		audio.currentTime = withinTrack(time);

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

const loadAndPlay = (
	audio: HTMLAudioElement,
	resumeTime: number,
	rate: number
): Effect.Effect<Option.Option<string>> =>
	Effect.gen(function* () {
		const isFetching =
			!isLost(audio) && audio.networkState === HTMLMediaElement.NETWORK_LOADING;

		seeking.token += 1;
		seeking.isPending = true;

		const { token } = seeking;

		if (!isFetching) {
			audio.load();
		}

		audio.currentTime = withinTrack(resumeTime);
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
			return yield* loadAndPlay(audio, rewound(knownTime(audio)), rate);
		}

		const resumeTime = knownTime(audio);

		if (
			!seeking.isPending &&
			audio.currentTime < 1 &&
			withinTrack(resumeTime) > 2
		) {
			audio.currentTime = withinTrack(resumeTime);
		}

		const back = rewound(timeOf(audio));

		if (!seeking.isPending && back < timeOf(audio)) {
			audio.currentTime = withinTrack(back);
			lastKnown.time = back;
		}

		rateOn(audio, rate);

		return yield* startPlaying(audio);
	});

const failedOr = (failure: Option.Option<string>): PlayerResult =>
	Option.match(failure, {
		onNone: (): PlayerResult => Component.noop,
		onSome: (reason): PlayerResult => RoomMessage.AudioFailed({ reason }),
	});

const sessionIs = (state: MediaSessionPlaybackState): Effect.Effect<void> =>
	Effect.sync(() => {
		navigator.mediaSession.playbackState = state;
	});

const showPosition = (audio: HTMLAudioElement): Effect.Effect<void> =>
	Effect.try({
		try: () => {
			if (trackIn(audio) > 0) {
				navigator.mediaSession.setPositionState();
			} else if (Number.isFinite(audio.duration) && audio.duration > 0) {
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

const takeControls = (
	audio: HTMLAudioElement,
	emit: (message: RoomMessage) => void
): Effect.Effect<void> =>
	Effect.sync(() => {
		const session = navigator.mediaSession;

		session.setActionHandler("play", () => {
			if (trackIn(audio) > 0 && audio.ended) {
				emit(RoomMessage.ClickedPlay());

				return;
			}

			Effect.runFork(
				resumeAudio(audio).pipe(
					Effect.tap((failure) =>
						Effect.sync(() => {
							if (Option.isSome(failure)) {
								emit(RoomMessage.AudioFailed({ reason: failure.value }));
							}
						})
					)
				)
			);
		});
		session.setActionHandler("pause", () => {
			audio.pause();

			if (trackIn(audio) > 0) {
				emit(RoomMessage.ClickedPause());
			}
		});
		session.setActionHandler("seekbackward", ({ seekOffset }) => {
			if (trackIn(audio) > 0) {
				emit(RoomMessage.ClickedSkip({ seconds: -(seekOffset ?? SKIP_BACK) }));

				return;
			}

			audio.currentTime = Math.max(
				0,
				audio.currentTime - (seekOffset ?? SKIP_BACK)
			);
		});
		session.setActionHandler("seekforward", ({ seekOffset }) => {
			if (trackIn(audio) > 0) {
				emit(RoomMessage.ClickedSkip({ seconds: seekOffset ?? SKIP_AHEAD }));

				return;
			}

			const ahead = audio.currentTime + (seekOffset ?? SKIP_AHEAD);

			audio.currentTime = Number.isFinite(audio.duration)
				? Math.min(audio.duration, ahead)
				: ahead;
		});
		session.setActionHandler("seekto", ({ seekTime }) => {
			if (
				trackIn(audio) === 0 &&
				seekTime !== undefined &&
				Number.isFinite(seekTime)
			) {
				audio.currentTime = seekTime;
			}
		});
		session.setActionHandler("previoustrack", () => {
			emit(RoomMessage.PressedMediaChapter({ by: -1 }));
		});
		session.setActionHandler("nexttrack", () => {
			emit(RoomMessage.PressedMediaChapter({ by: 1 }));
		});
	});

const dropControls: Effect.Effect<void> = Effect.sync(() => {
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

const controls = (audio: HTMLAudioElement): Stream.Stream<RoomMessage> =>
	Stream.callback<RoomMessage>((queue) =>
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

const heard = (audio: HTMLAudioElement): Stream.Stream<RoomMessage> => {
	const on = (type: keyof HTMLMediaElementEventMap) =>
		Stream.fromEventListener(audio, type);

	let started = false;

	const played = on("playing").pipe(
		Stream.filter(() => !started && !audio.paused),
		Stream.tap(() =>
			Effect.sync(() => {
				started = true;
				lastKnown.pausedAt = 0;
			})
		),
		Stream.tap(() => sessionIs("playing")),
		Stream.tap(() => showPosition(audio)),
		Stream.map(() => RoomMessage.Played({ at: Date.now() }))
	);

	const paused = on("pause").pipe(
		Stream.tap(() =>
			Effect.map(Clock.currentTimeMillis, (now) => {
				learnPosition(audio);
				started = false;
				lastKnown.pausedAt = audio.ended ? 0 : now;
			})
		),
		Stream.filter(() => trackIn(audio) === 0 || !audio.ended),
		Stream.tap(() => sessionIs("paused")),
		Stream.tap(() => showPosition(audio)),
		Stream.map(() =>
			RoomMessage.Paused({ time: positionOf(audio), at: Date.now() })
		)
	);

	const ticked = on("timeupdate").pipe(
		Stream.tap(() => showPosition(audio)),
		Stream.filter(
			() =>
				!seeking.isPending && audio.readyState > HTMLMediaElement.HAVE_NOTHING
		),
		Stream.tap(() =>
			Effect.sync(() => {
				learnPosition(audio);
			})
		),
		Stream.map(() =>
			RoomMessage.Ticked({ time: timeOf(audio), at: Date.now() })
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
			Stream.filter(() => audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)
		)
	).pipe(Stream.map(() => RoomMessage.AudioWaiting()));

	const ready = Stream.merge(on("playing"), on("canplay")).pipe(
		Stream.map(() => RoomMessage.AudioReady())
	);

	const failed = on("error").pipe(
		Stream.map(() => RoomMessage.AudioFailed({ reason: failureIn(audio) }))
	);

	const ended = on("ended").pipe(
		Stream.tap(() =>
			Effect.sync(() => {
				lastKnown.time = 0;
				lastKnown.pausedAt = 0;
			})
		),
		Stream.tap(() => (trackIn(audio) > 0 ? Effect.void : sessionIs("none"))),
		Stream.map(() => RoomMessage.AudioEnded())
	);

	const all: ReadonlyArray<Stream.Stream<RoomMessage>> = [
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

	return Stream.mergeAll(all, { concurrency: "unbounded" });
};

export const Listen = Mount.makeStream(
	"Listen",
	{},
	(audio: HTMLAudioElement): Stream.Stream<RoomMessage> =>
		audio instanceof HTMLAudioElement ? heard(audio) : Stream.empty
);

const RELEASE = Duration.millis(180);

const timeOn = (range: HTMLInputElement): Option.Option<number> => {
	const start = Number(range.dataset.start ?? "0");
	const within = Number(range.value);

	return Number.isFinite(start) && Number.isFinite(within)
		? Option.some(start + within)
		: Option.none();
};

export const Scrub = Mount.makeStream(
	"Scrub",
	{},
	(range: HTMLInputElement): Stream.Stream<RoomMessage> => {
		if (!(range instanceof HTMLInputElement)) {
			return Stream.empty;
		}

		const moved = Stream.fromEventListener(range, "input").pipe(
			Stream.flatMap(() =>
				Option.match(timeOn(range), {
					onNone: () => Stream.empty,
					onSome: (time) => Stream.succeed(RoomMessage.ScrubbedAudio({ time })),
				})
			)
		);

		const released = Stream.fromEventListener(range, "change").pipe(
			Stream.debounce(RELEASE),
			Stream.flatMap(() =>
				Option.match(timeOn(range), {
					onNone: () => Stream.empty,
					onSome: (time) =>
						Stream.succeed(
							RoomMessage.CommittedScrub({ time, at: Date.now() })
						),
				})
			)
		);

		return Stream.merge(moved, released);
	}
);

const done: Effect.Effect<PlayerResult> = Effect.succeed(Component.noop);

export const Play = Command.make("Play", {}, (): Effect.Effect<PlayerResult> =>
	Effect.suspend(() => {
		const audio = player();

		return audio === undefined
			? done
			: Effect.map(resumeAudio(audio), failedOr);
	})
);

export const Pause = Command.make(
	"Pause",
	{},
	(): Effect.Effect<PlayerResult> =>
		Effect.sync(() => {
			player()?.pause();
		}).pipe(Effect.andThen(done))
);

export const LeaveAudio = Command.make(
	"LeaveAudio",
	{ args: { time: Schema.Finite } },
	({ time }): Effect.Effect<PlayerResult> =>
		Effect.map(Clock.currentTimeMillis, (at) => {
			const audio = player();

			const heardTo =
				audio === undefined || seeking.isPending || audio.currentTime <= 0
					? time
					: audio.currentTime;

			audio?.pause();

			return RoomMessage.LeftAudio({ time: heardTo, at });
		})
);

const playerOnPage: Effect.Effect<Option.Option<HTMLAudioElement>> =
	Effect.suspend(() => {
		const audio = player();

		return audio === undefined
			? afterPaint.pipe(Effect.map(() => Option.fromUndefinedOr(player())))
			: Effect.succeedSome(audio);
	});

class TrackAway extends Schema.TaggedError<TrackAway>()("TrackAway", {}) {}

const playerOnTrack = (
	time: number
): Effect.Effect<Option.Option<HTMLAudioElement>> =>
	playerOnPage.pipe(
		Effect.filterOrFail(
			Option.exists((audio) => trackIn(audio) === trackOf(time)),
			() => new TrackAway()
		),
		Effect.retry({ schedule: TRACK_CHECKS }),
		Effect.catchTag("TrackAway", () => Effect.succeedNone)
	);

const seekOn = (
	audio: HTMLAudioElement,
	time: number,
	play: boolean
): Effect.Effect<PlayerResult> =>
	Effect.gen(function* () {
		lastKnown.time = time;
		lastKnown.pausedAt = 0;

		if (
			play &&
			(isLost(audio) || audio.readyState === HTMLMediaElement.HAVE_NOTHING)
		) {
			return failedOr(yield* loadAndPlay(audio, time, knownRate(audio)));
		}

		const outcome = yield* seekTo(audio, time, seekToken(audio));

		if (!play || outcome === "superseded") {
			return Component.noop;
		}

		if (outcome === "unready") {
			return RoomMessage.AudioFailed({ reason: NOT_LOADED });
		}

		rateOn(audio, knownRate(audio));

		return failedOr(yield* startPlaying(audio));
	});

export const Seek = Command.make(
	"Seek",
	{ args: { time: Schema.Finite, play: Schema.Boolean } },
	({ time, play }): Effect.Effect<PlayerResult> =>
		Effect.flatMap(playerOnTrack(time), (found) =>
			Option.match(found, {
				onNone: () => done,
				onSome: (audio) => seekOn(audio, time, play),
			})
		)
);

export const Reseek = Command.make(
	"Reseek",
	{ args: { time: Schema.Finite } },
	({ time }): Effect.Effect<PlayerResult> =>
		afterPaint.pipe(
			Effect.flatMap(() =>
				Option.match(Option.fromUndefinedOr(player()), {
					onNone: () => done,
					onSome: (audio) => seekOn(audio, time, false),
				})
			)
		)
);

export const SyncPlayer = Command.make(
	"SyncPlayer",
	{ args: { isPlaying: Schema.Boolean, time: Schema.Finite } },
	({ isPlaying, time }): Effect.Effect<PlayerResult> =>
		Effect.gen(function* () {
			const audio = player();

			if (audio === undefined) {
				return Component.noop;
			}

			if (
				!seeking.isPending &&
				audio.currentTime < 1 &&
				trackOf(time) === trackIn(audio) &&
				withinTrack(time) > 2
			) {
				audio.currentTime = withinTrack(time);
			}

			yield* sessionIs(audio.paused ? "paused" : "playing");
			yield* showPosition(audio);

			const at = yield* Clock.currentTimeMillis;

			if (isPlaying && audio.paused) {
				return RoomMessage.Paused({ time: positionOf(audio), at });
			}

			return !isPlaying &&
				!audio.paused &&
				audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
				? RoomMessage.Played({ at })
				: Component.noop;
		})
);

export const SetRate = Command.make(
	"SetRate",
	{ args: { rate: Schema.Finite } },
	({ rate }): Effect.Effect<PlayerResult> =>
		Effect.sync(() => {
			const audio = player();

			if (audio === undefined) {
				lastKnown.rate = rate;
			} else {
				rateOn(audio, rate);
			}
		}).pipe(Effect.andThen(done))
);

export const SaveRate = Command.make(
	"SaveRate",
	{ args: { rate: Schema.Finite } },
	({ rate }): Effect.Effect<PlayerResult> =>
		saveRate(rate).pipe(Effect.andThen(done))
);
