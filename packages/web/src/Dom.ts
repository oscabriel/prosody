import { Command, Component } from "@effect/ui";
import { Effect, Schema } from "effect";

export const PAGE_SELECTOR = ".app-main, #room-main";

export interface FocusOptions {
	readonly preventScroll?: boolean | undefined;
	readonly makeFocusable?: boolean | undefined;
}

export const afterPaint: Effect.Effect<void> = Effect.callback((resume) => {
	if (!("requestAnimationFrame" in globalThis)) {
		resume(Effect.void);

		return Effect.void;
	}

	const frame = requestAnimationFrame(() => {
		resume(Effect.void);
	});

	return Effect.sync(() => {
		cancelAnimationFrame(frame);
	});
});

const hasDocument = (): boolean => "document" in globalThis;

const elementOf = (selector: string): HTMLElement | undefined => {
	if (!hasDocument()) {
		return undefined;
	}

	const found = document.querySelector(selector);

	return found instanceof HTMLElement ? found : undefined;
};

export const hasElement = (selector: string): boolean =>
	elementOf(selector) !== undefined;

export const focusNow = (
	selector: string,
	options: FocusOptions = {}
): Effect.Effect<void> =>
	Effect.sync(() => {
		const element = elementOf(selector);

		if (element === undefined) {
			return;
		}

		if (options.makeFocusable === true && !element.hasAttribute("tabindex")) {
			element.setAttribute("tabindex", "-1");
		}

		element.focus({ preventScroll: options.preventScroll ?? false });
	}).pipe(Effect.ignore);

export const focusSelector = (
	selector: string,
	options: FocusOptions = {}
): Effect.Effect<void> =>
	afterPaint.pipe(Effect.andThen(focusNow(selector, options)));

export const isFocusLost = (): boolean =>
	!hasDocument() ||
	document.activeElement === null ||
	document.activeElement === document.body;

const PAGE_FOCUS: FocusOptions = { preventScroll: true, makeFocusable: true };

const focusIfLost = (selector: string): Effect.Effect<void> =>
	afterPaint.pipe(
		Effect.andThen(
			Effect.suspend(() =>
				isFocusLost() ? focusNow(selector, PAGE_FOCUS) : Effect.void
			)
		)
	);

export const FocusPage = Command.make("FocusPage", {}, () =>
	focusSelector(PAGE_SELECTOR, PAGE_FOCUS).pipe(Effect.as(Component.noop))
);

export const FocusPageIfLost = Command.make("FocusPageIfLost", {}, () =>
	focusIfLost(PAGE_SELECTOR).pipe(Effect.as(Component.noop))
);

export const FocusIfLost = Command.make(
	"FocusIfLost",
	{ args: { selector: Schema.String } },
	({ selector }) => focusIfLost(selector).pipe(Effect.as(Component.noop))
);

export const FocusOn = Command.make(
	"FocusOn",
	{ args: { id: Schema.String } },
	({ id }) =>
		focusSelector(`#${id}`, { preventScroll: true }).pipe(
			Effect.as(Component.noop)
		)
);

export const ScrollToTop = Command.make("ScrollToTop", {}, () =>
	Effect.sync(() => {
		if ("scrollTo" in globalThis) {
			globalThis.scrollTo({ top: 0 });
		}
	}).pipe(Effect.as(Component.noop))
);
