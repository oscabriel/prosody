export const SWIPE = 50;

export const TAP = 10;

const TOUCH_TAP = 16;

const LONG_PRESS = 500;

const FLING = 80;

const TWICE = 300;

export const EDGE_TURN = ".edge-hint.is-turn";

const CONTROLS =
	'button, a[href], input, select, textarea, label, details, summary, audio, video, [role="button"], [role="link"], [contenteditable]';

const ASIDE =
	'dialog, [role="dialog"], .banner, .room-banners, .chapter-turns, .book-end, .state-card, .reader-skeleton';

export interface Point {
	readonly x: number;
	readonly y: number;
}

export interface Box {
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
}

export type Swipe = "prev" | "next" | "up" | "down" | "none";

export const swipeOf = (down: Point, up: Point): Swipe => {
	const across = up.x - down.x;
	const along = up.y - down.y;

	if (Math.abs(across) >= SWIPE && Math.abs(across) > Math.abs(along)) {
		return across < 0 ? "next" : "prev";
	}

	if (Math.abs(along) >= SWIPE && Math.abs(along) > Math.abs(across)) {
		return along < 0 ? "up" : "down";
	}

	return "none";
};

export interface Press extends Point {
	readonly at: number;
	readonly isTouch: boolean;
	readonly isSpoiled: boolean;
}

export const spoiled = (press: Press): Press => ({
	...press,
	isSpoiled: true,
});

const isNear = (press: Press, to: Point): boolean =>
	Math.hypot(to.x - press.x, to.y - press.y) <
	(press.isTouch ? TOUCH_TAP : TAP);

export const movedTo = (press: Press, to: Point): Press =>
	isNear(press, to) ? press : spoiled(press);

export interface Click extends Point {
	readonly at: number;
	readonly count: number;
}

export const isTap = (press: Press | undefined, click: Click): boolean =>
	click.count <= 1 &&
	(press === undefined ||
		(!press.isSpoiled &&
			click.at - press.at < LONG_PRESS &&
			isNear(press, click)));

const beyond = (from: number, to: number, at: number): number =>
	Math.max(from - at, 0, at - to);

export const nearestTo = <A>(
	boxes: ReadonlyArray<readonly [A, Box]>,
	{ x, y }: Point
): A | undefined => {
	let nearest: A | undefined;
	let least = { along: Infinity, across: Infinity };

	for (const [item, box] of boxes) {
		const along = beyond(box.top, box.bottom, y);
		const across = beyond(box.left, box.right, x);

		if (
			along < least.along ||
			(along === least.along && across < least.across)
		) {
			nearest = item;
			least = { along, across };
		}
	}

	return nearest;
};

export const isSelecting = (): boolean =>
	(window.getSelection()?.toString() ?? "").trim() !== "";

export const isZoomed = (): boolean => (window.visualViewport?.scale ?? 1) > 1;

const hasMouse = (): boolean =>
	"matchMedia" in globalThis &&
	globalThis.matchMedia("(hover: hover) and (pointer: fine)").matches;

export const isTouchOf = (pointerType: string): boolean =>
	pointerType !== "" && pointerType !== "mouse";

export const passesEdge = (isTouch: boolean): boolean => isTouch && hasMouse();

export const isOnControl = (
	target: EventTarget | null,
	isTouch: boolean
): boolean => {
	const control = target instanceof Element ? target.closest(CONTROLS) : null;

	return (
		control !== null && !(control.matches(EDGE_TURN) && passesEdge(isTouch))
	);
};

const isOnPage = (
	target: EventTarget | null,
	page: Element,
	isTouch: boolean
): boolean =>
	target instanceof Element &&
	!page.matches(".awaiting-place") &&
	!isOnControl(target, isTouch) &&
	target.closest(ASIDE) === null &&
	(page.contains(target) || target.contains(page));

const isPlain = (event: MouseEvent): boolean =>
	event.button === 0 &&
	!(event.altKey || event.ctrlKey || event.metaKey || event.shiftKey);

export interface Tap extends Point {
	readonly target: EventTarget | null;
}

interface Choice {
	readonly timer: number;
	readonly choose: () => void;
}

interface Hand {
	press: Press | undefined;
	choice: Choice | undefined;
	scrolledAt: number;
}

const never = (): boolean => false;

export const tapsOn = (
	page: HTMLElement,
	find: (tap: Tap) => string | undefined,
	choose: (id: string) => void,
	isScrollingItself: () => boolean = never
): (() => void) => {
	const listening = new AbortController();
	const { signal } = listening;
	const early = { capture: true, passive: true, signal };

	const hand: Hand = {
		press: undefined,
		choice: undefined,
		scrolledAt: -FLING,
	};

	const dropped = (): Choice | undefined => {
		const { choice } = hand;

		window.clearTimeout(choice?.timer);
		hand.choice = undefined;

		return choice;
	};

	const settled = (): void => {
		dropped()?.choose();
	};

	const spoil = (): void => {
		if (hand.press !== undefined) {
			hand.press = spoiled(hand.press);
		}
	};

	const pressed = (event: PointerEvent): void => {
		dropped();

		if (!event.isPrimary) {
			spoil();

			return;
		}

		const isTouch = isTouchOf(event.pointerType);

		hand.press = {
			x: event.clientX,
			y: event.clientY,
			at: event.timeStamp,
			isTouch,
			isSpoiled:
				!isPlain(event) ||
				isSelecting() ||
				!isOnPage(event.target, page, isTouch) ||
				event.timeStamp - hand.scrolledAt < FLING,
		};
	};

	const moved = (event: PointerEvent): void => {
		if (hand.press !== undefined && event.isPrimary) {
			hand.press = movedTo(hand.press, { x: event.clientX, y: event.clientY });
		}
	};

	const scrolled = (event: Event): void => {
		if (!isScrollingItself()) {
			hand.scrolledAt = event.timeStamp;
			spoil();
		}
	};

	const clicked = (event: MouseEvent): void => {
		const { press } = hand;

		hand.press = undefined;

		if (
			event.defaultPrevented ||
			!isPlain(event) ||
			isSelecting() ||
			!isOnPage(event.target, page, press?.isTouch ?? false) ||
			!isTap(press, {
				x: event.clientX,
				y: event.clientY,
				at: event.timeStamp,
				count: event.detail,
			})
		) {
			return;
		}

		const id = find({
			x: event.clientX,
			y: event.clientY,
			target: event.target,
		});

		if (id === undefined) {
			return;
		}

		if (press === undefined || press.isTouch) {
			choose(id);

			return;
		}

		const article = page.querySelector("article");

		hand.choice = {
			timer: window.setTimeout(settled, TWICE),
			choose: () => {
				if (page.querySelector("article") === article) {
					choose(id);
				}
			},
		};
	};

	const clickedAround = (event: MouseEvent): void => {
		if (!(event.target instanceof Node && page.contains(event.target))) {
			clicked(event);
		}
	};

	window.addEventListener("pointerdown", pressed, early);
	window.addEventListener("pointermove", moved, early);
	window.addEventListener("pointercancel", spoil, early);
	window.addEventListener("contextmenu", spoil, early);
	window.addEventListener("keydown", settled, early);
	window.addEventListener("scroll", scrolled, { passive: true, signal });
	page.addEventListener("click", clicked, { signal });
	document.addEventListener("click", clickedAround, { signal });

	return () => {
		dropped();
		listening.abort();
	};
};
