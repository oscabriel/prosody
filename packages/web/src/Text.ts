import { Duration, Effect, Option, Queue, Schema, Stream } from "effect";
import { Command, Component, Mount } from "effect/ui";

import { afterPaint } from "./Dom.ts";
import { isSelecting, nearestTo, tapsOn } from "./Gestures.ts";
import type { Tap } from "./Gestures.ts";
import { countOf, isShownIn, pagerIn, pageOf, viewportIn } from "./Pager.ts";
import { RoomMessage } from "./RoomContract.ts";

const SPANS = 'span[id^="ps-"]';

const SETTLE = Duration.seconds(1.5);

const LOOKUP = Duration.seconds(6);

const BAND_TOP = 100;

const BAND_BOTTOM = 150;

const JUMP = 200;

const GLIDE = 3000;

const SETTLED = 120;

const MOVED_BY_HAND = 24;

export const Block = Schema.Literals(["start", "center"]);

export type Block = typeof Block.Type;

const scrolling = { until: 0, isGliding: false };

const scrollsItself = (lasting: number): void => {
	scrolling.until = performance.now() + lasting;
	scrolling.isGliding = lasting === GLIDE;

	if (scrolling.isGliding) {
		window.addEventListener(
			"scrollend",
			() => {
				scrolling.until = Math.min(
					scrolling.until,
					performance.now() + SETTLED
				);
			},
			{ once: true }
		);
	}
};

export const isScrollingItself = (): boolean =>
	performance.now() < scrolling.until;

export const isJumpingItself = (): boolean =>
	isScrollingItself() && !scrolling.isGliding;

const isCalm = (): boolean =>
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const spanAt = (target: EventTarget | null): Option.Option<string> => {
	const span = target instanceof Element ? target.closest(SPANS) : null;

	return Option.map(Option.fromNullishOr(span), ({ id }) => id);
};

const clearing = () => {
	const bar = document.querySelector(".room-bar");
	const dock = document.querySelector(".player-dock-card");

	return {
		top: Math.max(0, bar?.getBoundingClientRect().bottom ?? 0),
		bottom: Math.min(
			window.innerHeight,
			dock?.getBoundingClientRect().top ?? window.innerHeight
		),
	};
};

export const isVisible = (element: Element): boolean => {
	const { top, bottom } = element.getBoundingClientRect();
	const clear = clearing();

	return bottom > clear.top && top < clear.bottom;
};

const isInBand = (element: Element): boolean => {
	const { top, bottom } = element.getBoundingClientRect();

	return top >= BAND_TOP && bottom <= window.innerHeight - BAND_BOTTOM;
};

const isNear = (element: Element): boolean => {
	const { top } = element.getBoundingClientRect();

	return Math.abs(top - window.innerHeight / 2) < window.innerHeight * 1.5;
};

const firstVisible = (section: Element): string | undefined => {
	const { top } = clearing();

	for (const span of section.querySelectorAll(SPANS)) {
		if (span.getBoundingClientRect().bottom > top) {
			return span.id;
		}
	}

	return undefined;
};

const placeIn = (article: HTMLElement): string =>
	article.dataset.sentence ?? "";

const isLookup = (article: HTMLElement): boolean =>
	article.dataset.lookup === "true";

const foundIn = (article: HTMLElement): string => article.dataset.found ?? "";

const spanIn = (article: Element, id: string): HTMLElement | undefined => {
	const span = id === "" ? null : article.querySelector(`#${CSS.escape(id)}`);

	return span instanceof HTMLElement ? span : undefined;
};

const focusedIn = (article: Element): HTMLElement | undefined => {
	const focused = document.activeElement;

	return focused instanceof HTMLElement &&
		article.contains(focused) &&
		focused.matches(SPANS)
		? focused
		: undefined;
};

const stopIn = (article: Element): HTMLElement | undefined => {
	const stop = article.querySelector(`${SPANS}[tabindex="0"]`);

	return stop instanceof HTMLElement ? stop : undefined;
};

const rove = (article: Element, to: HTMLElement): void => {
	for (const stop of article.querySelectorAll(`${SPANS}[tabindex="0"]`)) {
		if (stop !== to) {
			stop.setAttribute("tabindex", "-1");
		}
	}

	to.setAttribute("tabindex", "0");
};

const mark = (article: HTMLElement): void => {
	const active = spanIn(article, placeIn(article));

	for (const span of article.querySelectorAll(`${SPANS}.is-active`)) {
		if (span !== active) {
			span.classList.remove("is-active");
			span.removeAttribute("aria-current");
		}
	}

	if (active !== undefined) {
		active.classList.add("is-active");
		active.setAttribute("aria-current", "true");
	}

	const found = spanIn(article, foundIn(article));

	for (const span of article.querySelectorAll(`${SPANS}.is-found`)) {
		if (span !== found) {
			span.classList.remove("is-found");
		}
	}

	found?.classList.add("is-found");

	const first = article.querySelector(SPANS);
	const stop = active ?? focusedIn(article) ?? stopIn(article) ?? first;

	if (stop instanceof HTMLElement) {
		rove(article, stop);
	}
};

const prepare = (article: HTMLElement): void => {
	for (const span of article.querySelectorAll(SPANS)) {
		span.setAttribute("tabindex", "-1");
	}

	mark(article);
};

const isAside = (): boolean => {
	const focused = document.activeElement;

	return (
		focused instanceof Element &&
		focused.closest('[role="dialog"], dialog, input, textarea, select') !== null
	);
};

const stepFocus = (article: Element, by: number, paged: boolean): void => {
	const from = focusedIn(article);

	if (from === undefined) {
		stopIn(article)?.focus({ preventScroll: paged });

		return;
	}

	const spans = [...article.querySelectorAll(SPANS)];
	const to = spans[spans.indexOf(from) + by];

	if (to instanceof HTMLElement) {
		rove(article, to);
		to.focus({ preventScroll: paged });
	}
};

interface Reading {
	html: string;
	paged: boolean;
	playsOnTap: boolean;
}

const write = (article: HTMLElement, html: string): void => {
	article.innerHTML = html;
	prepare(article);
};

const watched = (article: HTMLElement, reading: Reading) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			write(article, reading.html);

			const observer = new MutationObserver(() => {
				mark(article);
			});

			observer.observe(article, {
				attributes: true,
				attributeFilter: ["data-sentence", "data-found"],
			});

			return observer;
		}),
		(observer) =>
			Effect.sync(() => {
				observer.disconnect();
			})
	);

const readScrolls = (article: HTMLElement): Stream.Stream<RoomMessage> =>
	Stream.suspend(() => {
		const hand = { isMoving: false, from: window.scrollY };

		const touched = Stream.merge(
			Stream.fromEventListener(window, "wheel", { passive: true }),
			Stream.fromEventListener(window, "touchmove", { passive: true })
		).pipe(
			Stream.flatMap(() => {
				hand.isMoving = true;

				return Stream.empty;
			})
		);

		const scrolled = Stream.fromEventListener(window, "scroll", {
			passive: true,
		}).pipe(
			Stream.filter(() => {
				if (isScrollingItself()) {
					hand.from = window.scrollY;

					return false;
				}

				return (
					hand.isMoving || Math.abs(window.scrollY - hand.from) > MOVED_BY_HAND
				);
			}),
			Stream.switchMap(() =>
				Stream.fromEffect(Effect.sleep(isLookup(article) ? LOOKUP : SETTLE))
			),
			Stream.flatMap(() => {
				hand.isMoving = false;
				hand.from = window.scrollY;

				if (isScrollingItself()) {
					return Stream.empty;
				}

				const marked = spanIn(article, placeIn(article));

				const id =
					marked !== undefined && isVisible(marked)
						? undefined
						: firstVisible(article);

				return id === undefined
					? Stream.empty
					: Stream.succeed(
							RoomMessage.ReadTo({ id, at: Date.now(), byHand: true })
						);
			})
		);

		return Stream.merge(touched, scrolled);
	});

const pressedAt = (id: string): RoomMessage =>
	RoomMessage.PressedSentence({ id, at: Date.now() });

const sentenceBy = (article: HTMLElement, tap: Tap): string =>
	Option.getOrElse(
		spanAt(tap.target),
		() =>
			nearestTo(
				[...article.querySelectorAll(SPANS)].flatMap((span) =>
					[...span.getClientRects()].flatMap((rect) =>
						rect.width > 0 ? [[span.id, rect] as const] : []
					)
				),
				tap
			) ?? ""
	);

const taps = (
	article: HTMLElement,
	reading: Reading
): Stream.Stream<RoomMessage> =>
	Stream.callback<RoomMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() =>
				tapsOn(
					article.closest("main") ?? article,
					(tap) =>
						reading.playsOnTap && !reading.paged
							? sentenceBy(article, tap)
							: undefined,
					(id) => {
						Queue.offerUnsafe(queue, pressedAt(id));
					},
					isScrollingItself
				)
			),
			(stop) => Effect.sync(stop)
		)
	);

const presses = (
	article: HTMLElement,
	reading: Reading
): Stream.Stream<RoomMessage> =>
	Stream.fromEventListener<MouseEvent>(article, "click").pipe(
		Stream.filter(
			() => !reading.paged && !reading.playsOnTap && !isSelecting()
		),
		Stream.flatMap((event) =>
			Option.match(spanAt(event.target), {
				onNone: () => Stream.empty,
				onSome: (id) => Stream.succeed(pressedAt(id)),
			})
		)
	);

const keys = <A>(
	target: EventTarget,
	choose: (event: KeyboardEvent) => Option.Option<A>
): Stream.Stream<A> =>
	Stream.callback<A>((queue) => {
		const listener = (event: Event): void => {
			if (!(event instanceof KeyboardEvent)) {
				return;
			}

			const picked = choose(event);

			if (Option.isSome(picked)) {
				event.preventDefault();
				Queue.offerUnsafe(queue, picked.value);
			}
		};

		return Effect.acquireRelease(
			Effect.sync(() => {
				target.addEventListener("keydown", listener);
			}),
			() =>
				Effect.sync(() => {
					target.removeEventListener("keydown", listener);
				})
		);
	});

const chosen = (article: HTMLElement): Stream.Stream<RoomMessage> =>
	keys(article, (event) =>
		event.key === "Enter" && !(event.altKey || event.ctrlKey || event.metaKey)
			? spanAt(event.target)
			: Option.none()
	).pipe(Stream.map(pressedAt));

const stepOf = (event: KeyboardEvent): Option.Option<number> => {
	if (!event.altKey || event.ctrlKey || event.metaKey || isAside()) {
		return Option.none();
	}

	if (event.key === "ArrowDown") {
		return Option.some(1);
	}

	return event.key === "ArrowUp" ? Option.some(-1) : Option.none();
};

const steps = (
	article: HTMLElement,
	reading: Reading
): Stream.Stream<RoomMessage> =>
	keys(window, stepOf).pipe(
		Stream.flatMap((by) => {
			stepFocus(article, by, reading.paged);

			return Stream.empty;
		})
	);

const rewritten = (
	article: HTMLElement,
	reading: Reading,
	changes: Stream.Stream<Reading>
): Stream.Stream<RoomMessage> =>
	changes.pipe(
		Stream.tap(({ html, paged, playsOnTap }) =>
			Effect.sync(() => {
				reading.paged = paged;
				reading.playsOnTap = playsOnTap;

				if (html !== reading.html) {
					reading.html = html;
					write(article, html);
				}
			})
		),
		Stream.drain
	);

const scrolls = (
	article: HTMLElement,
	changes: Stream.Stream<Reading>
): Stream.Stream<RoomMessage> =>
	changes.pipe(
		Stream.map(({ paged }) => paged),
		Stream.changes,
		Stream.switchMap((paged) => (paged ? Stream.empty : readScrolls(article)))
	);

export const Read = Mount.makeStream(
	"Read",
	{
		args: {
			html: Schema.String,
			paged: Schema.Boolean,
			playsOnTap: Schema.Boolean,
		},
	},
	(article: HTMLElement, args, changes): Stream.Stream<RoomMessage> => {
		const reading: Reading = { ...args };

		return Stream.unwrap(
			watched(article, reading).pipe(
				Effect.as(
					Stream.mergeAll(
						[
							presses(article, reading),
							taps(article, reading),
							chosen(article),
							steps(article, reading),
							scrolls(article, changes),
							rewritten(article, reading, changes),
						],
						{ concurrency: "unbounded" }
					)
				)
			)
		);
	}
);

type TextResult = RoomMessage | Component.Noop;

const shown = (id: string): Effect.Effect<Option.Option<Element>> =>
	afterPaint.pipe(
		Effect.map(() => Option.fromNullishOr(document.querySelector(`#${id}`)))
	);

const hasDocument = (): boolean => "document" in globalThis;

const isHidden = (): boolean => document.hidden;

const pageWith = (
	id: string,
	onlyIfTurned: boolean
): Effect.Effect<Option.Option<TextResult>> =>
	afterPaint.pipe(
		Effect.map((): Option.Option<TextResult> => {
			if (viewportIn(document) === undefined) {
				return Option.none();
			}

			const pager = pagerIn(document);

			const span =
				pager === undefined || id === ""
					? null
					: pager.pages.querySelector(`#${CSS.escape(id)}`);

			if (pager === undefined || span === null) {
				return Option.some(Component.noop);
			}

			return onlyIfTurned && isShownIn(pager, span)
				? Option.some(Component.noop)
				: Option.some(
						RoomMessage.MeasuredPages({
							count: countOf(pager),
							page: pageOf(pager, span),
						})
					);
		})
	);

const orScrolled = (
	paged: Effect.Effect<Option.Option<TextResult>>,
	scrolled: Effect.Effect<TextResult>
): Effect.Effect<TextResult> =>
	paged.pipe(
		Effect.flatMap((turned) =>
			Option.match(turned, {
				onNone: () => scrolled,
				onSome: Effect.succeed,
			})
		)
	);

const done: Effect.Effect<TextResult> = Effect.succeed(Component.noop);

export const Show = Command.make(
	"Show",
	{ args: { id: Schema.String, block: Block } },
	({ id, block }): Effect.Effect<TextResult> =>
		Effect.suspend(() =>
			!hasDocument() || (block === "center" && isHidden())
				? done
				: orScrolled(
						pageWith(id, false),
						shown(id).pipe(
							Effect.map((found): TextResult => {
								if (Option.isSome(found) && !isVisible(found.value)) {
									scrollsItself(JUMP);
									found.value.scrollIntoView({ block });
								}

								return Component.noop;
							})
						)
					)
		)
);

export const Follow = Command.make(
	"Follow",
	{ args: { id: Schema.String } },
	({ id }): Effect.Effect<TextResult> =>
		Effect.suspend(() =>
			!hasDocument() || isHidden()
				? done
				: orScrolled(
						pageWith(id, true),
						shown(id).pipe(
							Effect.map((found): TextResult => {
								if (Option.isSome(found) && !isInBand(found.value)) {
									const glides = !isCalm() && isNear(found.value);

									scrollsItself(glides ? GLIDE : JUMP);
									found.value.scrollIntoView({
										behavior: glides ? "smooth" : "auto",
										block: "center",
									});
								}

								return Component.noop;
							})
						)
					)
		)
);

const toTop: Effect.Effect<TextResult> = afterPaint.pipe(
	Effect.map((): TextResult => {
		scrollsItself(JUMP);
		window.scrollTo({ top: 0 });

		return Component.noop;
	})
);

export const ToTop = Command.make("ToTop", {}, (): Effect.Effect<TextResult> =>
	Effect.suspend(() => (hasDocument() ? toTop : done))
);
