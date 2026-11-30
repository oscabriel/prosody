import { Clock, Duration, Effect, Option, Queue, Schema, Stream } from "effect";
import { Dom, Subscription } from "foldkit";

import { isPaged } from "./Appearance.ts";
import type { Kind } from "./Copy.ts";
import { Message } from "./Model.ts";
import type { Model, RoomKey } from "./Model.ts";
import type { Reader } from "./Prosody.ts";
import { kindIn } from "./Steps.ts";
import { isJumpingItself, isScrollingItself, isVisible } from "./Text.ts";

const KindName = Schema.Literals(["synced", "text", "audio", "pages"]);

const SLEEP_TICK = Duration.seconds(20);

const HIDE_AFTER = 80;

const SHOW_AFTER = 12;

const NEAR_TOP = 40;

const YIELD_AFTER = 14;

const CONTROLS =
	'button, a, summary, input, textarea, select, [role="button"], [contenteditable]';

const press = (
	keys: string,
	key: RoomKey,
	whenRepeated: "Allow" | "Ignore" = "Ignore"
): Dom.KeyBinding<Message> => ({
	keys,
	whenRepeated,
	mapEvent: () => Message.PressedRoomKey({ key }),
});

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
	press("Shift+Plus", "Equal"),
	press("0", "Zero"),
];

const LEAFED = [
	press("ArrowLeft", "ArrowLeft", "Allow"),
	press("ArrowRight", "ArrowRight", "Allow"),
	press("PageUp", "PageUp", "Allow"),
	press("PageDown", "PageDown", "Allow"),
	press("G", "G"),
];

const SOUGHT = [press("/", "Slash")];

const PAGED = [
	press("PageUp", "PageUp", "Allow"),
	press("PageDown", "PageDown", "Allow"),
];

const TURNED = [
	press("ArrowLeft", "ArrowLeft", "Allow"),
	press("ArrowRight", "ArrowRight", "Allow"),
	...PAGED,
];

const BINDINGS: Readonly<Record<Kind, ReadonlyArray<Dom.KeyBinding<Message>>>> =
	{
		synced: [...SHARED, ...HEARD, ...READ, ...SOUGHT, press("F", "F")],
		text: [...SHARED, ...READ, ...SOUGHT],
		audio: [...SHARED, ...HEARD],
		pages: [...SHARED, ...LEAFED],
	};

const PAGED_BINDINGS: Readonly<
	Record<Kind, ReadonlyArray<Dom.KeyBinding<Message>>>
> = {
	...BINDINGS,
	synced: [...BINDINGS.synced, ...PAGED],
	text: [...BINDINGS.text, ...TURNED],
};

const kindOpen = (model: Model): Option.Option<Kind> =>
	Option.flatMap(
		Option.filter(model.room, () => Option.isNone(model.confirm)),
		kindIn
	);

const isReadKind = (kind: Kind): boolean =>
	kind === "synced" || kind === "text";

const isPagedRead = (model: Model): boolean =>
	isPaged(model.appearance) && Option.exists(kindOpen(model), isReadKind);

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

const spaces = Dom.streamFromEventFilterMapPreventDefault({
	target: () => window,
	type: "keydown",
	filterMapEvent: (event) =>
		event.key === " " &&
		!event.defaultPrevented &&
		isPlain(event) &&
		!event.repeat &&
		!isOnControl(event.target)
			? Option.some(Message.PressedRoomKey({ key: "Space" }))
			: Option.none(),
});

const escapes = Dom.streamFromEventFilterMapPreventDefault({
	target: () => window,
	type: "keydown",
	filterMapEvent: (event) =>
		event.key === "Escape" && !event.isComposing && !event.defaultPrevented
			? Option.some(Message.PressedRoomKey({ key: "Escape" }))
			: Option.none(),
});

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

const chromeScrolls = (hidden: boolean): Stream.Stream<Message> =>
	Stream.suspend(() => {
		const start = window.scrollY;
		let travel: Travel = { from: start, last: start };

		return Dom.streamFromEventFilterMap({
			target: window,
			type: "scroll",
			options: { passive: true },
			filterMapEvent: () => {
				const y = window.scrollY;

				if (isJumpingItself()) {
					travel = { from: y, last: y };

					return Option.none();
				}

				travel = travelled(travel, y);

				const next = chromeAfter(travel, y, hidden);

				return next === hidden
					? Option.none()
					: Option.some(Message.SetChromeHidden({ hidden: next }));
			},
		});
	});

const BY_HAND = 250;

const handled = (type: "wheel" | "touchmove") =>
	Dom.streamFromEvent({
		target: window,
		type,
		options: { passive: true },
		mapEvent: () => performance.now(),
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

const yields: Stream.Stream<Message> = Stream.suspend(() => {
	let from = window.scrollY;
	let touched = 0;

	const hands = Stream.merge(handled("wheel"), handled("touchmove")).pipe(
		Stream.flatMap((at) => {
			touched = at;

			return Stream.empty;
		})
	);

	const scrolls = Dom.streamFromEventFilterMap({
		target: window,
		type: "scroll",
		options: { passive: true },
		filterMapEvent: () => {
			const y = window.scrollY;
			const isByHand = performance.now() - touched < BY_HAND;

			if (isScrollingItself() && !isByHand) {
				from = y;

				return Option.none();
			}

			return Math.abs(y - from) > YIELD_AFTER && isActiveAway()
				? Option.some(Message.YieldedFollow())
				: Option.none();
		},
	});

	return Stream.merge(hands, scrolls);
});

const RESUME_AFTER = Duration.millis(150);

const sentenceChanges: Stream.Stream<boolean> = Stream.callback<boolean>(
	(queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const observer = new MutationObserver(() => {
					Queue.offerUnsafe(queue, true);
				});

				observer.observe(document.body, {
					subtree: true,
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

const resumes: Stream.Stream<Message> = Stream.suspend(() =>
	Stream.merge(
		Stream.fromEventListener(window, "scroll", { passive: true }).pipe(
			Stream.as(true)
		),
		sentenceChanges
	)
).pipe(
	Stream.debounce(RESUME_AFTER),
	Stream.filter(() => !isScrollingItself() && isActiveInView()),
	Stream.as(Message.ResumedFollow())
);

const lifecycle: Stream.Stream<Message> = Stream.suspend(() => {
	const state = { wasHidden: false };

	const hid = (): Option.Option<Message> => {
		if (state.wasHidden) {
			return Option.none();
		}

		state.wasHidden = true;

		return Option.some(Message.PageHidden({ at: Date.now() }));
	};

	const showed = (): Message => {
		state.wasHidden = false;

		return Message.PageVisible({ at: Date.now() });
	};

	const seen = Dom.streamFromEventFilterMap({
		target: document,
		type: "visibilitychange",
		filterMapEvent: () =>
			document.visibilityState === "hidden" ? hid() : Option.some(showed()),
	});

	const left = Dom.streamFromEventFilterMap({
		target: window,
		type: "pagehide",
		filterMapEvent: hid,
	});

	const back = Dom.streamFromEvent({
		target: window,
		type: "pageshow",
		mapEvent: showed,
	});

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

const requestLock = (held: Held): Effect.Effect<void> =>
	Effect.tryPromise({
		try: async () => {
			if (held.released || document.visibilityState !== "visible") {
				return;
			}

			const sentinel = await navigator.wakeLock.request("screen");

			if (held.released) {
				await sentinel.release();
			} else {
				held.lock = sentinel;
			}
		},
		catch: () => new WakeLockRefused(),
	}).pipe(Effect.ignore);

const releaseLock = (held: Held): Effect.Effect<void> =>
	Effect.tryPromise({
		try: async () => {
			const { lock } = held;

			held.released = true;
			held.lock = undefined;
			await lock?.release();
		},
		catch: () => new WakeLockRefused(),
	}).pipe(Effect.ignore);

const wakeLock: Stream.Stream<Message> = Stream.unwrap(
	Effect.acquireRelease(
		Effect.sync((): Held => ({ lock: undefined, released: false })).pipe(
			Effect.tap(requestLock)
		),
		releaseLock
	).pipe(
		Effect.map((held) =>
			Stream.fromEventListener(document, "visibilitychange").pipe(
				Stream.filter(
					() =>
						document.visibilityState === "visible" &&
						(held.lock === undefined || held.lock.released)
				),
				Stream.mapEffect(() => requestLock(held)),
				Stream.drain
			)
		)
	)
);

const sleepClock: Stream.Stream<Message> = Stream.tick(SLEEP_TICK).pipe(
	Stream.mapEffect(() => Clock.currentTimeMillis),
	Stream.map((now) => Message.SleepTimerTicked({ now }))
);

const sleepEnd = (endsAt: number): Stream.Stream<Message> =>
	Stream.fromEffect(
		Clock.currentTimeMillis.pipe(
			Effect.flatMap((now) =>
				Effect.sleep(Duration.millis(Math.max(0, endsAt - now)))
			),
			Effect.as(Message.SleepTimerFired())
		)
	);

export const roomSubscriptions: Subscription.Subscriptions<
	Model,
	Message,
	Reader
> = Subscription.make<Model, Message, Reader>()((entry) => ({
	roomKeys: entry(
		{ kind: Schema.Option(KindName), isPaged: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				kind: kindOpen(model),
				isPaged: isPagedRead(model),
			}),
			dependenciesToStream: ({ kind, isPaged: paged }) =>
				Option.match(kind, {
					onNone: () => Stream.empty,
					onSome: (open) =>
						Dom.streamFromKeyBindings<Message>({
							bindings: (paged ? PAGED_BINDINGS : BINDINGS)[open],
						}),
				}),
		}
	),
	roomSpace: entry(
		{ isAligned: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isAligned: Option.exists(
					kindOpen(model),
					(kind) => kind === "synced" || kind === "audio"
				),
			}),
			dependenciesToStream: ({ isAligned }) =>
				isAligned ? spaces : Stream.empty,
		}
	),
	roomEscape: entry(
		{ isArmed: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isArmed:
					Option.isNone(model.confirm) &&
					Option.exists(
						model.room,
						(room) => room.chromeHidden || Option.isSome(room.openPanel)
					),
			}),
			dependenciesToStream: ({ isArmed }) => (isArmed ? escapes : Stream.empty),
		}
	),
	roomChrome: entry(
		{ isRead: Schema.Boolean, hidden: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isRead:
					!isPagedRead(model) &&
					Option.exists(
						model.room,
						(room) =>
							Option.isNone(room.openPanel) &&
							Option.exists(kindIn(room), isReadKind)
					),
				hidden: Option.exists(model.room, (room) => room.chromeHidden),
			}),
			dependenciesToStream: ({ isRead, hidden }) =>
				isRead ? chromeScrolls(hidden) : Stream.empty,
		}
	),
	roomYield: entry(
		{ isFollowed: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isFollowed:
					!isPagedRead(model) &&
					Option.exists(
						model.room,
						(room) =>
							room.isPlaying &&
							room.isFollowing &&
							Option.exists(kindIn(room), (kind) => kind === "synced")
					),
			}),
			dependenciesToStream: ({ isFollowed }) =>
				isFollowed ? yields : Stream.empty,
		}
	),
	roomResume: entry(
		{ isAway: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isAway:
					!isPagedRead(model) &&
					Option.exists(
						model.room,
						(room) =>
							room.isPlaying &&
							!room.isFollowing &&
							Option.isNone(room.openPanel) &&
							Option.exists(kindIn(room), (kind) => kind === "synced")
					),
			}),
			dependenciesToStream: ({ isAway }) => (isAway ? resumes : Stream.empty),
		}
	),
	roomLifecycle: entry(
		{ isOpen: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isOpen: Option.isSome(Option.flatMap(model.room, kindIn)),
			}),
			dependenciesToStream: ({ isOpen }) => (isOpen ? lifecycle : Stream.empty),
		}
	),
	roomWakeLock: entry(
		{ isAwake: Schema.Boolean },
		{
			modelToDependencies: (model) => ({
				isAwake: Option.exists(
					model.room,
					(room) =>
						room.isPlaying &&
						Option.exists(kindIn(room), (kind) => kind === "synced")
				),
			}),
			dependenciesToStream: ({ isAwake }) =>
				isAwake ? wakeLock : Stream.empty,
		}
	),
	roomSleep: entry(
		{ isSet: Schema.Boolean, endsAt: Schema.Option(Schema.Finite) },
		{
			modelToDependencies: (model) => ({
				isSet: Option.exists(model.room, (room) =>
					Option.isSome(room.sleepMinutes)
				),
				endsAt: Option.flatMap(model.room, (room) => room.sleepEndsAt),
			}),
			dependenciesToStream: ({ isSet, endsAt }) => {
				if (!isSet) {
					return Stream.empty;
				}

				return Option.match(endsAt, {
					onNone: () => sleepClock,
					onSome: (end) => Stream.merge(sleepClock, sleepEnd(end)),
				});
			},
		}
	),
}));
