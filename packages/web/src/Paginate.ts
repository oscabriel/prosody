import { Effect, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

import {
	countOf,
	firstShownIn,
	isShownIn,
	pageNow,
	pageOf,
	pagerIn,
} from "./Pager.ts";
import type { Pager } from "./Pager.ts";
import { edgesOn, turnOf } from "./Pages.ts";
import type { Turn } from "./Pages.ts";
import { RoomMessage } from "./RoomContract.ts";

const SETTLE = 600;

const RESUME = 150;

const TWICE = 300;

const NEAR = 32;

const SPANS = 'span[id^="ps-"]';

const CONTROLS =
	'button, a[href], input, select, textarea, label, details, summary, [role="button"], [contenteditable]';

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

interface Synced {
	isSynced: boolean;
}

interface Point {
	readonly x: number;
	readonly y: number;
}

interface Tap extends Point {
	readonly at: number;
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
	toggle: number;
	tap: Tap | undefined;
	down: Point | undefined;
	touch: Point | undefined;
	articles: number;
	wasSelecting: boolean;
	pressedAt: number;
}

const isSelecting = (): boolean =>
	(window.getSelection()?.toString() ?? "").trim() !== "";

const isZoomed = (): boolean => (window.visualViewport?.scale ?? 1) > 1;

const isOnControl = (target: EventTarget | null): boolean =>
	target instanceof Element && target.closest(CONTROLS) !== null;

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

const start = (
	element: HTMLElement,
	synced: Synced,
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
		toggle: 0,
		tap: undefined,
		down: undefined,
		touch: undefined,
		articles: 0,
		wasSelecting: false,
		pressedAt: 0,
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
			pager.viewport.dataset.playing === "true" &&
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
		}

		watch(pager, isNew);
	};

	const later = (): void => {
		if (state.frame === 0) {
			state.frame = window.requestAnimationFrame(layout);
		}
	};

	const turn = (turned: Turn, at: Point, target: EventTarget | null): void => {
		if (turned === "none") {
			return;
		}

		if (turned !== "toggle") {
			send(RoomMessage.TurnedTextPage({ by: turned === "next" ? 1 : -1 }));

			return;
		}

		if (!synced.isSynced) {
			send(RoomMessage.ToggledChrome());

			return;
		}

		const now = performance.now();
		const last = state.tap;

		if (
			last !== undefined &&
			now - last.at < TWICE &&
			Math.hypot(at.x - last.x, at.y - last.y) < NEAR
		) {
			window.clearTimeout(state.toggle);
			state.tap = undefined;

			const id = spanAt(target);

			if (id !== undefined) {
				state.pressedAt = now;
				send(RoomMessage.PressedSentence({ id, at: Date.now() }));
			}

			return;
		}

		state.tap = { ...at, at: now };
		window.clearTimeout(state.toggle);
		state.toggle = window.setTimeout(() => {
			state.tap = undefined;
			send(RoomMessage.ToggledChrome());
		}, TWICE);
	};

	const sheet = () => {
		const { left, width } = element.getBoundingClientRect();

		return { left, width };
	};

	const released = (
		from: Point,
		to: Point,
		target: EventTarget | null,
		isSelected: boolean
	): void => {
		if (isOnControl(target) || isSelected) {
			return;
		}

		turn(turnOf(from, to, sheet()), to, target);
	};

	const pressed = (event: PointerEvent): void => {
		state.wasSelecting = isSelecting();
		state.down =
			event.pointerType === "mouse" && event.button === 0
				? { x: event.clientX, y: event.clientY }
				: undefined;
	};

	const lifted = (event: PointerEvent): void => {
		const from = state.down;

		state.down = undefined;

		if (event.pointerType === "mouse" && from !== undefined) {
			const to = { x: event.clientX, y: event.clientY };
			const isDragged = Math.hypot(to.x - from.x, to.y - from.y) >= NEAR;

			released(
				from,
				to,
				event.target,
				state.wasSelecting || (isDragged && isSelecting())
			);
		}
	};

	const doubled = (event: MouseEvent): void => {
		if (isOnControl(event.target)) {
			return;
		}

		const id = spanAt(event.target);
		const at = { x: event.clientX, y: event.clientY };

		if (turnOf(at, at, sheet()) !== "toggle") {
			window.getSelection()?.removeAllRanges();

			return;
		}

		if (!synced.isSynced || id === undefined) {
			return;
		}

		window.getSelection()?.removeAllRanges();
		window.clearTimeout(state.toggle);
		state.tap = undefined;

		if (performance.now() - state.pressedAt > TWICE) {
			send(RoomMessage.PressedSentence({ id, at: Date.now() }));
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

		if (from !== undefined && touch !== undefined && !isZoomed()) {
			released(
				from,
				{ x: touch.clientX, y: touch.clientY },
				event.target,
				isSelecting()
			);
		}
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
		}
	};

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

	element.addEventListener("pointerdown", pressed);
	element.addEventListener("pointerup", lifted);
	element.addEventListener("touchstart", touchStarted, { passive: true });
	element.addEventListener("touchend", touchEnded, { passive: true });
	element.addEventListener("dblclick", doubled);
	element.addEventListener("focusin", focused);
	element.addEventListener("scroll", scrolled, { capture: true });
	element.addEventListener("load", later, { capture: true });
	document.fonts.addEventListener("loadingdone", fonts);

	later();

	return () => {
		mutations.disconnect();
		sizes.disconnect();
		element.removeEventListener("pointerdown", pressed);
		element.removeEventListener("pointerup", lifted);
		element.removeEventListener("touchstart", touchStarted);
		element.removeEventListener("touchend", touchEnded);
		element.removeEventListener("dblclick", doubled);
		element.removeEventListener("focusin", focused);
		element.removeEventListener("scroll", scrolled, { capture: true });
		element.removeEventListener("load", later, { capture: true });
		document.fonts.removeEventListener("loadingdone", fonts);
		window.cancelAnimationFrame(state.frame);
		window.clearTimeout(state.settle);
		window.clearTimeout(state.resume);
		window.clearTimeout(state.toggle);
	};
};

const paging = (
	canvas: HTMLElement,
	synced: Synced
): Stream.Stream<RoomMessage> =>
	Stream.callback<RoomMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() =>
				start(canvas, synced, (message) => {
					Queue.offerUnsafe(queue, message);
				})
			),
			(stop) => Effect.sync(stop)
		)
	);

export const Paginate = Mount.makeStream(
	"Paginate",
	{ args: { isSynced: Schema.Boolean } },
	(canvas: HTMLElement, args, changes): Stream.Stream<RoomMessage> => {
		if (!(canvas instanceof HTMLElement)) {
			return Stream.empty;
		}

		const synced: Synced = { isSynced: args.isSynced };

		const followed = changes.pipe(
			Stream.tap(({ isSynced }) =>
				Effect.sync(() => {
					synced.isSynced = isSynced;
				})
			),
			Stream.drain
		);

		return Stream.mergeAll(
			[paging(canvas, synced), edgesOn(canvas), followed],
			{
				concurrency: "unbounded",
			}
		);
	}
);
