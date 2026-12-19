import { nearestTo } from "./Gestures.ts";
import type { Point } from "./Gestures.ts";

const VIEWPORT = ".reader-pager-viewport";

const PAGES = ".reader-pages";

const SPANS = 'span[id^="ps-"]';

const EDGE = 1;

export interface Pager {
	readonly viewport: HTMLElement;
	readonly pages: HTMLElement;
}

export const viewportIn = (root: ParentNode): HTMLElement | undefined => {
	const viewport = root.querySelector(VIEWPORT);

	return viewport instanceof HTMLElement ? viewport : undefined;
};

export const pagerIn = (root: ParentNode): Pager | undefined => {
	const viewport = viewportIn(root);
	const pages = viewport?.querySelector(PAGES);

	return viewport !== undefined && pages instanceof HTMLElement
		? { viewport, pages }
		: undefined;
};

const gapOf = (pages: HTMLElement): number => {
	const gap = Number(getComputedStyle(pages).columnGap.replace("px", ""));

	return Number.isFinite(gap) ? gap : 0;
};

export const stepOf = ({ pages }: Pager): number =>
	pages.getBoundingClientRect().width + gapOf(pages);

const rectsOf = (element: Element): ReadonlyArray<DOMRect> => [
	...element.getClientRects(),
];

const reachOf = ({ pages }: Pager): number => {
	const { left } = pages.getBoundingClientRect();
	let far = 0;

	for (const child of pages.children) {
		for (const rect of rectsOf(child)) {
			far = Math.max(far, rect.right - left);
		}
	}

	return far;
};

export const countOf = (pager: Pager): number => {
	const step = stepOf(pager);

	if (step <= 0) {
		return 1;
	}

	const width = Math.max(pager.pages.scrollWidth, reachOf(pager));

	return Math.max(1, Math.round((width + gapOf(pager.pages)) / step));
};

export const pageOf = (pager: Pager, element: Element): number => {
	const step = stepOf(pager);
	const [first] = rectsOf(element);

	if (step <= 0 || first === undefined) {
		return 0;
	}

	const middle = first.left + first.width / 2;
	const offset = middle - pager.pages.getBoundingClientRect().left;

	return Math.max(0, Math.floor(offset / step));
};

const isInside = (rect: DOMRect, frame: DOMRect): boolean =>
	rect.width > 0 &&
	rect.right > frame.left + EDGE &&
	rect.left < frame.right - EDGE;

export const isShownIn = (pager: Pager, element: Element): boolean => {
	const frame = pager.viewport.getBoundingClientRect();

	return rectsOf(element).some((rect) => isInside(rect, frame));
};

const startsIn = (pager: Pager, element: Element): boolean => {
	const [first] = rectsOf(element);

	return (
		first !== undefined &&
		isInside(first, pager.viewport.getBoundingClientRect())
	);
};

export const firstShownIn = (pager: Pager): string | undefined => {
	const spans = [...pager.pages.querySelectorAll(SPANS)];

	return (
		spans.find((span) => startsIn(pager, span)) ??
		spans.find((span) => isShownIn(pager, span))
	)?.id;
};

const isAhead = (pager: Pager, element: Element): boolean => {
	const [first] = rectsOf(element);

	return (
		first !== undefined &&
		first.left >= pager.viewport.getBoundingClientRect().right - EDGE
	);
};

export const nearestShownIn = (pager: Pager, at: Point): string | undefined => {
	const frame = pager.viewport.getBoundingClientRect();
	const spans = [...pager.pages.querySelectorAll(SPANS)];

	const shown = spans.flatMap((span) =>
		rectsOf(span).flatMap((rect) =>
			isInside(rect, frame) ? [[span, rect] as const] : []
		)
	);

	return (
		nearestTo(shown, at) ??
		spans.find((span) => isAhead(pager, span)) ??
		spans.at(-1)
	)?.id;
};

export const pageNow = (pager: Pager): number => {
	const page = Number(pager.viewport.dataset.page);

	return Number.isInteger(page) ? page : 0;
};
