import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

import {
	EDGE_TURN,
	isOnControl,
	isSelecting,
	isTouchOf,
	isZoomed,
	swipeOf,
	tapsOn,
} from "./Gestures.ts";
import type { Point } from "./Gestures.ts";
import {
	countOf,
	firstShownIn,
	isShownIn,
	nearestShownIn,
	pageNow,
	pageOf,
	pagerIn,
} from "./Pager.ts";
import type { Pager } from "./Pager.ts";
import {
	EDGE_ATTRIBUTE,
	edgesOn,
	sideOf,
	touchTurnOf,
	turnOf,
} from "./Pages.ts";
import type { Turn } from "./Pages.ts";
import { RoomMessage } from "./RoomContract.ts";

const SETTLE = 600;

const RESUME = 150;

const NEAR = 32;

const SPANS = 'span[id^="ps-"]';

const WATCHED = [
	"data-page",
	"data-count",
	"data-land",
	"data-look",
	"data-sentence",
	"data-found",
	"data-playing",
	"data-following",
];

interface Tapping {
	playsOnTap: boolean;
}

interface Paging {
	anchor: string;
	article: Element | null;
	layoutKey: string;
	turned: string;
	heard: string;
	isResized: boolean;
	frame: number;
	settle: number;
	resume: number;
	down: Point | undefined;
	touch: Point | undefined;
	articles: number;
	wasSelecting: boolean;
}

const spanAt = (target: EventTarget | null): string | undefined => {
	const span = target instanceof Element ? target.closest(SPANS) : null;

	return span?.id;
};

const markedIn = (pager: Pager, name: "sentence" | "found"): Element | null => {
	const article = pager.pages.querySelector("article");

	const id =
		article instanceof HTMLElement ? (article.dataset[name] ?? "") : "";

	return id === "" ? null : pager.pages.querySelector(`#${CSS.escape(id)}`);
};

const isMarkedShown = (pager: Pager, name: "sentence" | "found"): boolean => {
	const marked = markedIn(pager, name);

	return marked !== null && isShownIn(pager, marked);
};

const scrolled = (event: Event): void => {
	const { target } = event;

	if (
		target instanceof HTMLElement &&
		target.matches(".reader-pager-viewport") &&
		(target.scrollLeft !== 0 || target.scrollTop !== 0)
	) {
		target.scrollLeft = 0;
		target.scrollTop = 0;
	}
};

export const landingPage = (
	land: string | undefined,
	count: number,
	marked: number | undefined
): number | undefined => {
	if (land === "start") {
		return 0;
	}

	return land === "end" ? count - 1 : marked;
};

const markedId = (pager: Pager) =>
	markedIn(pager, "found")?.id ?? markedIn(pager, "sentence")?.id ?? "";

const held = (event: MouseEvent): void => {
	if (
		event.target instanceof Element &&
		event.target.closest(EDGE_TURN) !== null
	) {
		event.preventDefault();
	}
};

const start = (
	element: HTMLElement,
	tapping: Tapping,
	send: (message: RoomMessage) => void
): (() => void) => {
	const state: Paging = {
		anchor: "",
		article: null,
		layoutKey: "",
		turned: "",
		heard: "",
		isResized: false,
		frame: 0,
		settle: 0,
		resume: 0,
		down: undefined,
		touch: undefined,
		articles: 0,
		wasSelecting: false,
	};

	const settled = (): void => {
		const pager = pagerIn(element);

		if (pager === undefined) {
			return;
		}

		const first = firstShownIn(pager);
		const active = markedIn(pager, "sentence");
		const isActiveShown = active !== null && isShownIn(pager, active);

		state.anchor = isActiveShown ? active.id : (first ?? "");

		if (first === undefined || isActiveShown || isMarkedShown(pager, "found")) {
			return;
		}

		send(RoomMessage.ReadTo({ id: first, at: Date.now() }));
	};

	const resumed = (): void => {
		const pager = pagerIn(element);

		if (
			pager !== undefined &&
			pager.viewport.dataset.following === "false" &&
			isMarkedShown(pager, "sentence")
		) {
			send(RoomMessage.ResumedFollow());
		}
	};

	const anchorPage = (pager: Pager, count: number): number | undefined => {
		const span =
			state.anchor === ""
				? null
				: pager.pages.querySelector(`#${CSS.escape(state.anchor)}`);

		return span === null ? undefined : Math.min(count - 1, pageOf(pager, span));
	};

	const watch = (pager: Pager, isNew: boolean): void => {
		const { viewport } = pager;
		const article = pager.pages.querySelector("article");

		const turned = `${pageNow(pager)} ${state.articles}`;

		const heard = [
			article instanceof HTMLElement ? (article.dataset.sentence ?? "") : "",
			viewport.dataset.playing ?? "",
			viewport.dataset.following ?? "",
		].join(" ");

		const isTurned = isNew || turned !== state.turned;

		if (isTurned) {
			const active = markedIn(pager, "sentence");

			state.turned = turned;
			state.anchor =
				active !== null && isShownIn(pager, active)
					? active.id
					: (firstShownIn(pager) ?? state.anchor);
			window.clearTimeout(state.settle);
			state.settle = window.setTimeout(settled, SETTLE);
		}

		if (isTurned || heard !== state.heard) {
			state.heard = heard;
			window.clearTimeout(state.resume);
			state.resume = window.setTimeout(resumed, RESUME);
		}
	};

	const layout = (): void => {
		state.frame = 0;

		const pager = pagerIn(element);

		if (pager === undefined) {
			window.clearTimeout(state.settle);
			state.article = null;

			return;
		}

		const { viewport } = pager;
		const article = pager.pages.querySelector("article");
		const { land } = viewport.dataset;

		if (article === null || !article.hasChildNodes()) {
			window.clearTimeout(state.settle);

			return;
		}

		const isNew = article !== state.article;
		const { width, height } = viewport.getBoundingClientRect();
		const count = countOf(pager);

		const layoutKey = [viewport.dataset.look ?? "", width, height, count].join(
			" "
		);

		const isRelaid =
			!isNew && (state.isResized || layoutKey !== state.layoutKey);

		state.article = article;
		state.layoutKey = layoutKey;
		state.isResized = false;

		if (isNew) {
			window.clearTimeout(state.settle);
			state.articles += 1;
			state.anchor = markedId(pager);
		}

		const isExplicit = land === "start" || land === "end";

		if (isExplicit || isNew || isRelaid) {
			const page = landingPage(land, count, anchorPage(pager, count));

			if (
				page !== undefined &&
				(isExplicit ||
					page !== pageNow(pager) ||
					count !== Number(viewport.dataset.count))
			) {
				send(RoomMessage.MeasuredPages({ count, page }));

				return;
			}
		}

		if (count !== Number(viewport.dataset.count)) {
			send(RoomMessage.CountedPages({ count }));

			return;
		}

		watch(pager, isNew);
	};

	const later = (): void => {
		if (state.frame === 0) {
			state.frame = window.requestAnimationFrame(layout);
		}
	};

	const turn = (turned: Turn): void => {
		if (turned === "toggle") {
			send(RoomMessage.ToggledChrome());
		} else if (turned !== "none") {
			send(RoomMessage.TurnedTextPage({ by: turned === "next" ? 1 : -1 }));
		}
	};

	const swept = (from: Point, to: Point, isTouch: boolean): void => {
		const swipe = swipeOf(from, to);

		if (swipe === "prev" || swipe === "next") {
			turn(swipe);
		} else if (swipe !== "none" && isTouch) {
			send(RoomMessage.SetChromeHidden({ hidden: swipe === "up" }));
		}
	};

	const sheet = () => {
		const { left, width } = element.getBoundingClientRect();

		return { left, width };
	};

	const released = (
		from: Point,
		to: Point,
		target: EventTarget | null,
		isTouch: boolean
	): void => {
		if (isOnControl(target, isTouch)) {
			return;
		}

		if (tapping.playsOnTap) {
			swept(from, to, isTouch);
		} else {
			turn(isTouch ? touchTurnOf(from, to) : turnOf(from, to, sheet()));
		}
	};

	const pressed = (event: PointerEvent): void => {
		state.wasSelecting = isSelecting();
		state.down =
			event.pointerType === "mouse" && event.button === 0
				? { x: event.clientX, y: event.clientY }
				: undefined;

		if (isTouchOf(event.pointerType)) {
			element.removeAttribute(EDGE_ATTRIBUTE);
		}
	};

	const lifted = (event: PointerEvent): void => {
		const from = state.down;

		state.down = undefined;

		if (event.pointerType === "mouse" && from !== undefined) {
			const to = { x: event.clientX, y: event.clientY };
			const isDragged = Math.hypot(to.x - from.x, to.y - from.y) >= NEAR;

			if (!state.wasSelecting && !(isDragged && isSelecting())) {
				released(from, to, event.target, false);
			}
		}
	};

	const doubled = (event: MouseEvent): void => {
		if (
			!tapping.playsOnTap &&
			!isOnControl(event.target, false) &&
			sideOf(event.clientX, sheet()) !== "middle"
		) {
			window.getSelection()?.removeAllRanges();
		}
	};

	const touchStarted = (event: TouchEvent): void => {
		const [touch] = event.changedTouches;

		state.touch =
			event.touches.length > 1 || isZoomed() || touch === undefined
				? undefined
				: { x: touch.clientX, y: touch.clientY };
	};

	const touchEnded = (event: TouchEvent): void => {
		const from = state.touch;
		const [touch] = event.changedTouches;

		state.touch = undefined;

		if (
			from !== undefined &&
			touch !== undefined &&
			!isZoomed() &&
			!isSelecting()
		) {
			released(
				from,
				{ x: touch.clientX, y: touch.clientY },
				event.target,
				true
			);
		}
	};

	const touchLeft = (): void => {
		state.touch = undefined;
	};

	const focused = (event: FocusEvent): void => {
		const pager = pagerIn(element);
		const { target } = event;

		if (
			pager !== undefined &&
			target instanceof Element &&
			target.matches(SPANS) &&
			pager.pages.contains(target) &&
			!isShownIn(pager, target)
		) {
			send(
				RoomMessage.MeasuredPages({
					count: countOf(pager),
					page: pageOf(pager, target),
				})
			);

			if (tapping.playsOnTap) {
				send(RoomMessage.YieldedFollow());
			}
		}
	};

	const stopTaps = tapsOn(
		element,
		(tap) => {
			const pager = pagerIn(element);

			return tapping.playsOnTap && pager !== undefined
				? (spanAt(tap.target) ?? nearestShownIn(pager, tap) ?? "")
				: undefined;
		},
		(id) => {
			send(RoomMessage.PressedSentence({ id, at: Date.now() }));
		}
	);

	const mutations = new MutationObserver(later);
	const sizes = new ResizeObserver(later);

	mutations.observe(element, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: WATCHED,
	});
	sizes.observe(element);

	const fonts = (): void => {
		state.isResized = true;
		later();
	};

	element.addEventListener("mousedown", held);
	element.addEventListener("pointerdown", pressed);
	element.addEventListener("pointerup", lifted);
	element.addEventListener("touchstart", touchStarted, { passive: true });
	element.addEventListener("touchend", touchEnded, { passive: true });
	element.addEventListener("touchcancel", touchLeft, { passive: true });
	element.addEventListener("dblclick", doubled);
	element.addEventListener("focusin", focused);
	element.addEventListener("scroll", scrolled, { capture: true });
	element.addEventListener("load", later, { capture: true });
	document.fonts.addEventListener("loadingdone", fonts);

	later();

	return () => {
		mutations.disconnect();
		sizes.disconnect();
		element.removeEventListener("mousedown", held);
		element.removeEventListener("pointerdown", pressed);
		element.removeEventListener("pointerup", lifted);
		element.removeEventListener("touchstart", touchStarted);
		element.removeEventListener("touchend", touchEnded);
		element.removeEventListener("touchcancel", touchLeft);
		element.removeEventListener("dblclick", doubled);
		element.removeEventListener("focusin", focused);
		element.removeEventListener("scroll", scrolled, { capture: true });
		element.removeEventListener("load", later, { capture: true });
		document.fonts.removeEventListener("loadingdone", fonts);
		window.cancelAnimationFrame(state.frame);
		window.clearTimeout(state.settle);
		window.clearTimeout(state.resume);
		stopTaps();
	};
};

const paging = (
	canvas: HTMLElement,
	tapping: Tapping
): Stream.Stream<RoomMessage> =>
	Stream.callback<RoomMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() =>
				start(canvas, tapping, (message) => {
					Queue.offerUnsafe(queue, message);
				})
			),
			(stop) => Effect.sync(stop)
		)
	);

export const Paginate = Mount.makeStream(
	"Paginate",
	{ args: { playsOnTap: Schema.Boolean } },
	(canvas: HTMLElement, args, changes): Stream.Stream<RoomMessage> => {
		if (!(canvas instanceof HTMLElement)) {
			return Stream.empty;
		}

		const tapping: Tapping = { playsOnTap: args.playsOnTap };

		const followed = changes.pipe(
			Stream.tap(({ playsOnTap }) =>
				Effect.sync(() => {
					tapping.playsOnTap = playsOnTap;
				})
			),
			Stream.drain
		);

		return Stream.mergeAll(
			[paging(canvas, tapping), edgesOn(canvas), followed],
			{
				concurrency: "unbounded",
			}
		);
	}
);
