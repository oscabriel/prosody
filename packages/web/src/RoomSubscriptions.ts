import { Clock, Duration, Effect, Option, Queue, Schema, Stream } from "effect";
import { Subscription } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";

import { isPaged } from "./Appearance.ts";
import type { Appearance } from "./Appearance.ts";
import type { Kind } from "./Copy.ts";
import type { RoomKey } from "./Model.ts";
import { leavingRoom } from "./Player.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { hasListeningPlace, kindIn } from "./Steps.ts";
import { isJumpingItself, isScrollingItself, isVisible } from "./Text.ts";

const SLEEP_TICK = Duration.seconds(20);

const HIDE_AFTER = 80;

const SHOW_AFTER = 12;

const NEAR_TOP = 40;

const YIELD_AFTER = 14;

const IME_KEY = "Process";

const CONTROLS =
	'button, a, summary, input, textarea, select, [role="button"], [contenteditable]';

const EDITABLE = new Set(["INPUT", "TEXTAREA", "SELECT"]);

interface Press {
	readonly key: string;
	readonly shift: boolean;
	readonly repeat: boolean;
	readonly roomKey: RoomKey;
}

const normalized = (key: string): string => {
	if (key === " ") {
		return key;
	}

	const lower = key.trim().toLowerCase();

	if (lower === "space") {
		return " ";
	}

	return lower === "plus" ? "+" : lower;
};

const press = (
	key: string,
	roomKey: RoomKey,
	options: { readonly shift?: boolean; readonly repeat?: boolean } = {}
): Press => ({
	key: normalized(key),
	shift: options.shift ?? false,
	repeat: options.repeat ?? false,
	roomKey,
});

const held = (key: string, roomKey: RoomKey): Press =>
	press(key, roomKey, { repeat: true });

const SHARED = [
	press("T", "T"),
	press("[", "BracketLeft"),
	press("]", "BracketRight"),
];

const HEARD = [
	press("ArrowLeft", "ArrowLeft"),
	press("ArrowRight", "ArrowRight"),
	press(",", "Comma"),
	press(".", "Period"),
];

const READ = [
	press("-", "Minus"),
	press("=", "Equal"),
	press("Plus", "Equal"),
	press("Plus", "Equal", { shift: true }),
	press("0", "Zero"),
];

const LEAFED = [
	held("ArrowLeft", "ArrowLeft"),
	held("ArrowRight", "ArrowRight"),
	held("PageUp", "PageUp"),
	held("PageDown", "PageDown"),
	press("G", "G"),
];

const SOUGHT = [press("/", "Slash")];

const PAGED = [held("PageUp", "PageUp"), held("PageDown", "PageDown")];

const TURNED = [
	held("ArrowLeft", "ArrowLeft"),
	held("ArrowRight", "ArrowRight"),
	...PAGED,
];

const BINDINGS: Readonly<Record<Kind, ReadonlyArray<Press>>> = {
	synced: [...SHARED, ...HEARD, ...READ, ...SOUGHT, press("F", "F")],
	text: [...SHARED, ...READ, ...SOUGHT],
	audio: [...SHARED, ...HEARD],
	pages: [...SHARED, ...LEAFED],
};

const PAGED_BINDINGS: Readonly<Record<Kind, ReadonlyArray<Press>>> = {
	...BINDINGS,
	synced: [...BINDINGS.synced, ...PAGED],
	text: [...BINDINGS.text, ...TURNED],
};

const kindOpen = (room: Room): Option.Option<Kind> =>
	Option.isNone(room.confirm) ? kindIn(room) : Option.none();

const isReadKind = (kind: Kind): boolean =>
	kind === "synced" || kind === "text";

const isSyncedKind = (kind: Kind): boolean => kind === "synced";

const isPagedRead = (room: Room, context: RoomContext): boolean =>
	isPaged(context.appearance) && Option.exists(kindOpen(room), isReadKind);

const hasDom = (): boolean =>
	"window" in globalThis && "document" in globalThis;

const inBrowser = <A>(stream: () => Stream.Stream<A>): Stream.Stream<A> =>
	Stream.suspend(() => (hasDom() ? stream() : Stream.empty));

interface Listening {
	readonly preventDefault?: boolean;
	readonly passive?: boolean;
}

const listen = <A>(
	target: EventTarget,
	type: string,
	choose: (event: Event) => Option.Option<A>,
	options: Listening = {}
): Stream.Stream<A> =>
	Stream.callback<A>((queue) => {
		const listening = { passive: options.passive ?? false };

		const listener = (event: Event): void => {
			const picked = choose(event);

			if (Option.isSome(picked)) {
				if (options.preventDefault === true) {
					event.preventDefault();
				}

				Queue.offerUnsafe(queue, picked.value);
			}
		};

		return Effect.acquireRelease(
			Effect.sync(() => {
				target.addEventListener(type, listener, listening);
			}),
			() =>
				Effect.sync(() => {
					target.removeEventListener(type, listener);
				})
		);
	});

const keyOf = (event: Event): Option.Option<KeyboardEvent> =>
	event instanceof KeyboardEvent ? Option.some(event) : Option.none();

const isComposing = (event: KeyboardEvent): boolean =>
	event.isComposing || event.key === IME_KEY;

const isEditable = (target: EventTarget): boolean =>
	target instanceof HTMLElement &&
	(EDITABLE.has(target.tagName) || target.isContentEditable);

const isTyping = (event: KeyboardEvent): boolean =>
	event.composedPath().some(isEditable);

const matches = (binding: Press, event: KeyboardEvent): boolean =>
	binding.key === normalized(event.key) &&
	!event.altKey &&
	!event.ctrlKey &&
	!event.metaKey &&
	binding.shift === event.shiftKey &&
	(!event.repeat || binding.repeat);

const bound = (
	bindings: ReadonlyArray<Press>,
	event: KeyboardEvent
): Option.Option<RoomMessage> =>
	event.defaultPrevented || isComposing(event) || isTyping(event)
		? Option.none()
		: Option.map(
				Option.fromUndefinedOr(
					bindings.find((binding) => matches(binding, event))
				),
				({ roomKey }) => RoomMessage.PressedRoomKey({ key: roomKey })
			);

const keyBindings = (
	bindings: ReadonlyArray<Press>
): Stream.Stream<RoomMessage> =>
	inBrowser(() =>
		listen(
			document,
			"keydown",
			(event) => Option.flatMap(keyOf(event), (key) => bound(bindings, key)),
			{ preventDefault: true }
		)
	);

const isOnControl = (target: EventTarget | null): boolean =>
	target instanceof Element && target.closest(CONTROLS) !== null;

const isPlain = (event: KeyboardEvent): boolean =>
	!(
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey ||
		event.isComposing
	);

const spaces: Stream.Stream<RoomMessage> = inBrowser(() =>
	listen(
		window,
		"keydown",
		(event) =>
			Option.flatMap(keyOf(event), (key) =>
				key.key === " " &&
				!key.defaultPrevented &&
				isPlain(key) &&
				!key.repeat &&
				!isOnControl(key.target)
					? Option.some(RoomMessage.PressedRoomKey({ key: "Space" }))
					: Option.none()
			),
		{ preventDefault: true }
	)
);

const escapes: Stream.Stream<RoomMessage> = inBrowser(() =>
	listen(
		window,
		"keydown",
		(event) =>
			Option.flatMap(keyOf(event), (key) =>
				key.key === "Escape" && !key.isComposing && !key.defaultPrevented
					? Option.some(RoomMessage.PressedRoomKey({ key: "Escape" }))
					: Option.none()
			),
		{ preventDefault: true }
	)
);

export interface Travel {
	readonly from: number;
	readonly last: number;
}

export const travelled = (travel: Travel, y: number): Travel => {
	const wasGoingDown = travel.last >= travel.from;
	const isGoingDown = y >= travel.last;

	return wasGoingDown === isGoingDown
		? { from: travel.from, last: y }
		: { from: travel.last, last: y };
};

export const chromeAfter = (
	travel: Travel,
	y: number,
	hidden: boolean
): boolean => {
	if (y <= NEAR_TOP) {
		return false;
	}

	const moved = y - travel.from;

	if (moved > HIDE_AFTER) {
		return true;
	}

	return moved < -SHOW_AFTER ? false : hidden;
};

const chromeScrolls = (hidden: boolean): Stream.Stream<RoomMessage> =>
	inBrowser(() => {
		const start = window.scrollY;
		const state = { travel: { from: start, last: start } };

		return listen(
			window,
			"scroll",
			() => {
				const y = window.scrollY;

				if (isJumpingItself()) {
					state.travel = { from: y, last: y };

					return Option.none();
				}

				state.travel = travelled(state.travel, y);

				const next = chromeAfter(state.travel, y, hidden);

				return next === hidden
					? Option.none()
					: Option.some(RoomMessage.SetChromeHidden({ hidden: next }));
			},
			{ passive: true }
		);
	});

const BY_HAND = 250;

const handled = (type: "wheel" | "touchmove"): Stream.Stream<number> =>
	listen(window, type, () => Option.some(performance.now()), {
		passive: true,
	});

const activeSpan = (): Element | undefined => {
	const article = document.querySelector("article[data-sentence]");

	const id =
		article instanceof HTMLElement ? (article.dataset.sentence ?? "") : "";

	const span =
		article === null || id === ""
			? null
			: article.querySelector(`#${CSS.escape(id)}`);

	return span ?? undefined;
};

const isActiveAway = (): boolean => {
	const span = activeSpan();

	return span === undefined || !isVisible(span);
};

const isActiveInView = (): boolean => {
	const span = activeSpan();

	return span !== undefined && isVisible(span);
};

const yields: Stream.Stream<RoomMessage> = inBrowser(() => {
	const state = { from: window.scrollY, touched: 0 };

	const hands = Stream.merge(handled("wheel"), handled("touchmove")).pipe(
		Stream.flatMap((at) => {
			state.touched = at;

			return Stream.empty;
		})
	);

	const scrolls = listen(
		window,
		"scroll",
		() => {
			const y = window.scrollY;
			const isByHand = performance.now() - state.touched < BY_HAND;

			if (isScrollingItself() && !isByHand) {
				state.from = y;

				return Option.none();
			}

			return Math.abs(y - state.from) > YIELD_AFTER && isActiveAway()
				? Option.some(RoomMessage.YieldedFollow())
				: Option.none();
		},
		{ passive: true }
	);

	return Stream.merge(hands, scrolls);
});

const RESUME_AFTER = Duration.millis(150);

const isAboutText = ({ type, addedNodes }: MutationRecord): boolean =>
	type === "attributes" ||
	[...addedNodes].some(
		(node) =>
			node instanceof Element &&
			(node.matches("article") || node.querySelector("article") !== null)
	);

const sentenceChanges: Stream.Stream<boolean> = Stream.callback<boolean>(
	(queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const observer = new MutationObserver((records) => {
					if (records.some(isAboutText)) {
						Queue.offerUnsafe(queue, true);
					}
				});

				observer.observe(document.body, {
					subtree: true,
					childList: true,
					attributes: true,
					attributeFilter: ["data-sentence"],
				});

				return observer;
			}),
			(observer) =>
				Effect.sync(() => {
					observer.disconnect();
				})
		)
);

const resumes: Stream.Stream<RoomMessage> = inBrowser(() =>
	Stream.merge(
		Stream.fromEventListener(window, "scroll", { passive: true }).pipe(
			Stream.as(true)
		),
		sentenceChanges
	)
).pipe(
	Stream.debounce(RESUME_AFTER),
	Stream.filter(() => !isScrollingItself() && isActiveInView()),
	Stream.as(RoomMessage.ResumedFollow())
);

export const WENT_BACK = "prosody:went-back";

const tellWentBack = (): void => {
	document.dispatchEvent(new CustomEvent(WENT_BACK));
};

export const goingBack = Effect.acquireRelease(
	Effect.sync(() => {
		window.addEventListener("popstate", tellWentBack, { capture: true });
	}),
	() =>
		Effect.sync(() => {
			window.removeEventListener("popstate", tellWentBack, { capture: true });
		})
);

const lifecycle: Stream.Stream<RoomMessage> = inBrowser(() => {
	const state = { wasHidden: false };

	const hid = (): Option.Option<RoomMessage> => {
		if (state.wasHidden) {
			return Option.none();
		}

		state.wasHidden = true;

		return Option.some(leavingRoom());
	};

	const showed = (): Option.Option<RoomMessage> => {
		state.wasHidden = false;

		return Option.some(RoomMessage.PageVisible({ at: Date.now() }));
	};

	const seen = listen(document, "visibilitychange", () =>
		document.visibilityState === "hidden" ? hid() : showed()
	);

	const left = listen(window, "pagehide", hid);

	const back = listen(window, "pageshow", showed);

	return Stream.merge(seen, Stream.merge(left, back));
});

class WakeLockRefused extends Schema.TaggedError<WakeLockRefused>()(
	"WakeLockRefused",
	{}
) {}

interface Held {
	lock: WakeLockSentinel | undefined;
	released: boolean;
}

const requestLock = (lock: Held): Effect.Effect<void> =>
	Effect.tryPromise({
		try: async () => {
			if (lock.released || document.visibilityState !== "visible") {
				return;
			}

			const sentinel = await navigator.wakeLock.request("screen");

			if (lock.released) {
				await sentinel.release();
			} else {
				lock.lock = sentinel;
			}
		},
		catch: () => new WakeLockRefused(),
	}).pipe(Effect.ignore);

const releaseLock = (lock: Held): Effect.Effect<void> =>
	Effect.tryPromise({
		try: async () => {
			const sentinel = lock.lock;

			lock.released = true;
			lock.lock = undefined;
			await sentinel?.release();
		},
		catch: () => new WakeLockRefused(),
	}).pipe(Effect.ignore);

const wakeLock: Stream.Stream<RoomMessage> = inBrowser(() =>
	Stream.unwrap(
		Effect.acquireRelease(
			Effect.sync((): Held => ({ lock: undefined, released: false })).pipe(
				Effect.tap(requestLock)
			),
			releaseLock
		).pipe(
			Effect.map((lock) =>
				Stream.fromEventListener(document, "visibilitychange").pipe(
					Stream.filter(
						() =>
							document.visibilityState === "visible" &&
							(lock.lock === undefined || lock.lock.released)
					),
					Stream.mapEffect(() => requestLock(lock)),
					Stream.drain
				)
			)
		)
	)
);

const sleepClock: Stream.Stream<RoomMessage> = Stream.tick(SLEEP_TICK).pipe(
	Stream.mapEffect(() => Clock.currentTimeMillis),
	Stream.map((now) => RoomMessage.SleepTimerTicked({ now }))
);

const sleepEnd = (endsAt: number): Stream.Stream<RoomMessage> =>
	Stream.fromEffect(
		Clock.currentTimeMillis.pipe(
			Effect.flatMap((now) =>
				Effect.sleep(Duration.millis(Math.max(0, endsAt - now)))
			),
			Effect.as(RoomMessage.SleepTimerFired())
		)
	);

const sleeping = (endsAt: number | null): Stream.Stream<RoomMessage> =>
	endsAt === null ? sleepClock : Stream.merge(sleepClock, sleepEnd(endsAt));

export interface RoomContext {
	readonly appearance: Appearance;
}

export type RoomSubscription = Subscription.Subscription<RoomMessage>;

const roomKeys = (room: Room, context: RoomContext): RoomSubscription | false =>
	Option.match(kindOpen(room), {
		onNone: () => false,
		onSome: (kind) =>
			Subscription.make(
				"roomKeys",
				[kind, isPagedRead(room, context)],
				([open, paged]) =>
					keyBindings((paged ? PAGED_BINDINGS : BINDINGS)[open])
			),
	});

const isAligned = (room: Room): boolean =>
	Option.exists(
		kindOpen(room),
		(kind) => kind === "synced" || kind === "audio"
	);

const isArmed = (room: Room): boolean =>
	Option.isNone(room.confirm) &&
	(room.chromeHidden || Option.isSome(room.openPanel));

const isRead = (room: Room, context: RoomContext): boolean =>
	!isPagedRead(room, context) &&
	Option.isNone(room.openPanel) &&
	Option.exists(kindIn(room), isReadKind);

const isFollowed = (room: Room, context: RoomContext): boolean =>
	!isPagedRead(room, context) && room.isFollowing && hasListeningPlace(room);

const isAway = (room: Room, context: RoomContext): boolean =>
	!isPagedRead(room, context) &&
	!room.isFollowing &&
	Option.isNone(room.openPanel) &&
	hasListeningPlace(room);

const isAwake = (room: Room): boolean =>
	room.isPlaying && Option.exists(kindIn(room), isSyncedKind);

export const roomSubscriptions = (
	room: Room,
	context: RoomContext
): ReadonlyArray<RoomSubscription | false> => [
	roomKeys(room, context),
	isAligned(room) && Subscription.make("roomSpace", spaces),
	isArmed(room) && Subscription.make("roomEscape", escapes),
	isRead(room, context) &&
		Subscription.make("roomChrome", room.chromeHidden, chromeScrolls),
	isFollowed(room, context) && Subscription.make("roomYield", yields),
	isAway(room, context) && Subscription.make("roomResume", resumes),
	Option.isSome(kindIn(room)) && Subscription.make("roomLifecycle", lifecycle),
	isAwake(room) && Subscription.make("roomWakeLock", wakeLock),
	Option.isSome(room.sleepMinutes) &&
		Subscription.make(
			"roomSleep",
			Option.getOrNull(room.sleepEndsAt),
			sleeping
		),
	Option.isSome(kindIn(room)) &&
		HtmlSubscription.onCustomEvent(WENT_BACK, leavingRoom),
];
