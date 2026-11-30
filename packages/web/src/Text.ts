import { Duration, Effect, Option, Schema, Stream } from "effect";
import { Command, Dom, Mount, Render } from "foldkit";

import { Message } from "./Model.ts";
import { countOf, isShownIn, pagerIn, pageOf, viewportIn } from "./Pager.ts";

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

const spanAt = (target: EventTarget | null): string | undefined => {
	const span = target instanceof Element ? target.closest(SPANS) : null;

	return span?.id;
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

const placeIn = (article: Element): string =>
	article instanceof HTMLElement ? (article.dataset.sentence ?? "") : "";

const isLookup = (article: Element): boolean =>
	article instanceof HTMLElement && article.dataset.lookup === "true";

const foundIn = (article: Element): string =>
	article instanceof HTMLElement ? (article.dataset.found ?? "") : "";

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

const mark = (article: Element): void => {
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

const prepare = (article: Element): void => {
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

const watched = (article: Element) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			prepare(article);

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

const isSelecting = (): boolean =>
	(window.getSelection()?.toString() ?? "").trim() !== "";

const readScrolls = (
	element: Element
): Stream.Stream<typeof Message.ReadTo.Type> =>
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
				Stream.fromEffect(Effect.sleep(isLookup(element) ? LOOKUP : SETTLE))
			),
			Stream.flatMap(() => {
				hand.isMoving = false;
				hand.from = window.scrollY;

				if (isScrollingItself()) {
					return Stream.empty;
				}

				const marked = spanIn(element, placeIn(element));

				const id =
					marked !== undefined && isVisible(marked)
						? undefined
						: firstVisible(element);

				return id === undefined
					? Stream.empty
					: Stream.succeed(Message.ReadTo({ id, at: Date.now() }));
			})
		);

		return Stream.merge(touched, scrolled);
	});

export const Read = Mount.defineStream("Read", {
	args: { paged: Schema.Boolean },
	messages: [Message.PressedSentence, Message.ReadTo],
	execute: ({ element, paged }) => {
		const presses = Stream.fromEventListener<MouseEvent>(element, "click").pipe(
			Stream.filter(() => !paged && !isSelecting()),
			Stream.flatMap((event) =>
				Option.match(Option.fromUndefinedOr(spanAt(event.target)), {
					onNone: () => Stream.empty,
					onSome: (id) =>
						Stream.succeed(Message.PressedSentence({ id, at: Date.now() })),
				})
			)
		);

		const chosen = Dom.streamFromEventFilterMapPreventDefault({
			target: element,
			type: "keydown",
			filterMapEvent: (event) =>
				event instanceof KeyboardEvent &&
				event.key === "Enter" &&
				!(event.altKey || event.ctrlKey || event.metaKey)
					? Option.fromUndefinedOr(spanAt(event.target))
					: Option.none(),
		}).pipe(
			Stream.map((id) => Message.PressedSentence({ id, at: Date.now() }))
		);

		const steps = Dom.streamFromEventFilterMapPreventDefault({
			target: window,
			type: "keydown",
			filterMapEvent: (event) => {
				if (!event.altKey || event.ctrlKey || event.metaKey || isAside()) {
					return Option.none();
				}

				if (event.key === "ArrowDown") {
					return Option.some(1);
				}

				return event.key === "ArrowUp" ? Option.some(-1) : Option.none();
			},
		}).pipe(
			Stream.flatMap((by) => {
				stepFocus(element, by, paged);

				return Stream.empty;
			})
		);

		const scrolls = paged ? Stream.empty : readScrolls(element);

		return Stream.unwrap(
			watched(element).pipe(
				Effect.as(
					Stream.merge(
						Stream.merge(presses, chosen),
						Stream.merge(steps, scrolls)
					)
				)
			)
		);
	},
});

const shown = (id: string): Effect.Effect<Option.Option<Element>> =>
	Render.afterCommit.pipe(
		Effect.map(() => Option.fromNullishOr(document.querySelector(`#${id}`)))
	);

const isHidden = (): boolean => document.hidden;

type Shown =
	| typeof Message.CompletedShow.Type
	| typeof Message.MeasuredPages.Type;

const pageWith = (
	id: string,
	onlyIfTurned: boolean
): Effect.Effect<Option.Option<Shown>> =>
	Render.afterCommit.pipe(
		Effect.map(() => {
			if (viewportIn(document) === undefined) {
				return Option.none();
			}

			const pager = pagerIn(document);

			const span =
				pager === undefined || id === ""
					? null
					: pager.pages.querySelector(`#${CSS.escape(id)}`);

			if (pager === undefined || span === null) {
				return Option.some(Message.CompletedShow());
			}

			return onlyIfTurned && isShownIn(pager, span)
				? Option.some(Message.CompletedShow())
				: Option.some(
						Message.MeasuredPages({
							count: countOf(pager),
							page: pageOf(pager, span),
						})
					);
		})
	);

const orScrolled = (
	paged: Effect.Effect<Option.Option<Shown>>,
	scrolled: Effect.Effect<Shown>
): Effect.Effect<Shown> =>
	paged.pipe(
		Effect.flatMap((turned) =>
			Option.match(turned, {
				onNone: () => scrolled,
				onSome: Effect.succeed,
			})
		)
	);

export const Show = Command.define("Show", {
	args: { id: Schema.String, block: Block },
	messages: [Message.CompletedShow, Message.MeasuredPages],
	execute: ({ id, block }) =>
		Effect.suspend(() =>
			block === "center" && isHidden()
				? Effect.succeed<Shown>(Message.CompletedShow())
				: orScrolled(
						pageWith(id, false),
						shown(id).pipe(
							Effect.map((found) => {
								if (Option.isSome(found) && !isVisible(found.value)) {
									scrollsItself(JUMP);
									found.value.scrollIntoView({ block });
								}

								return Message.CompletedShow();
							})
						)
					)
		),
});

export const Follow = Command.define("Follow", {
	args: { id: Schema.String },
	messages: [Message.CompletedShow, Message.MeasuredPages],
	execute: ({ id }) =>
		Effect.suspend(() =>
			isHidden()
				? Effect.succeed<Shown>(Message.CompletedShow())
				: orScrolled(
						pageWith(id, true),
						shown(id).pipe(
							Effect.map((found) => {
								if (Option.isSome(found) && !isInBand(found.value)) {
									const glides = !isCalm() && isNear(found.value);

									scrollsItself(glides ? GLIDE : JUMP);
									found.value.scrollIntoView({
										behavior: glides ? "smooth" : "auto",
										block: "center",
									});
								}

								return Message.CompletedShow();
							})
						)
					)
		),
});

export const ToTop = Command.define("ToTop", {
	messages: [Message.CompletedShow, Message.MeasuredPages],
	execute: Render.afterCommit.pipe(
		Effect.map((): Shown => {
			scrollsItself(JUMP);
			window.scrollTo({ top: 0 });

			if (viewportIn(document) === undefined) {
				return Message.CompletedShow();
			}

			const pager = pagerIn(document);

			return Message.MeasuredPages({
				count: pager === undefined ? 1 : countOf(pager),
				page: 0,
			});
		})
	),
});
