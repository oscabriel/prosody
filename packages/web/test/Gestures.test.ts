import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "@effect/vitest";

import {
	isTap,
	movedTo,
	nearestTo,
	spoiled,
	swipeOf,
	tapsOn,
} from "../src/Gestures.ts";
import type { Box, Press } from "../src/Gestures.ts";

const press: Press = {
	x: 100,
	y: 200,
	at: 1000,
	isTouch: true,
	isSpoiled: false,
};

const click = { x: 103, y: 202, at: 1120, count: 1 };

describe("a tap on the page", () => {
	it("is a short press that stays where it landed", () => {
		expect(isTap(press, click)).toBeTruthy();
	});

	it("is also the click an assistive tool sends without a press", () => {
		expect(isTap(undefined, { ...click, count: 0 })).toBeTruthy();
	});

	it("is not a long press", () => {
		expect(isTap(press, { ...click, at: 1600 })).toBeFalsy();
	});

	it("is not a drag, even one that comes back to where it began", () => {
		const dragged = movedTo(movedTo(press, { x: 180, y: 200 }), press);

		expect(isTap(press, { ...click, x: 180 })).toBeFalsy();
		expect(isTap(dragged, click)).toBeFalsy();
	});

	it("forgives a finger more than a mouse", () => {
		const to = { x: 112, y: 200 };

		expect(isTap(movedTo(press, to), { ...click, ...to })).toBeTruthy();
		expect(
			isTap(movedTo({ ...press, isTouch: false }, to), { ...click, ...to })
		).toBeFalsy();
	});

	it("is not a press that was spoiled, nor the second click of two", () => {
		expect(isTap(spoiled(press), click)).toBeFalsy();
		expect(isTap(press, { ...click, count: 2 })).toBeFalsy();
	});
});

describe("a swipe across the page", () => {
	const from = { x: 200, y: 200 };

	it("turns by where it mostly goes", () => {
		expect(swipeOf(from, { x: 120, y: 220 })).toBe("next");
		expect(swipeOf(from, { x: 280, y: 180 })).toBe("prev");
		expect(swipeOf(from, { x: 220, y: 120 })).toBe("up");
		expect(swipeOf(from, { x: 180, y: 290 })).toBe("down");
	});

	it("is nothing when short, or tapped at the edge", () => {
		expect(swipeOf(from, { x: 160, y: 200 })).toBe("none");
		expect(swipeOf({ x: 2, y: 200 }, { x: 2, y: 200 })).toBe("none");
	});
});

const line = (top: number, left: number, right: number): Box => ({
	top,
	bottom: top + 20,
	left,
	right,
});

describe("the sentence nearest a tap", () => {
	const lines = [
		["first", line(100, 50, 350)],
		["first", line(130, 50, 120)],
		["second", line(130, 125, 200)],
		["third", line(200, 50, 350)],
	] as const;

	it("is the one on the same line, out to the edges of the page", () => {
		expect(nearestTo(lines, { x: 390, y: 140 })).toBe("second");
		expect(nearestTo(lines, { x: 0, y: 140 })).toBe("first");
		expect(nearestTo(lines, { x: 0, y: 210 })).toBe("third");
	});

	it("is the closest line above or below a gap", () => {
		expect(nearestTo(lines, { x: 190, y: 160 })).toBe("second");
		expect(nearestTo(lines, { x: 190, y: 190 })).toBe("third");
		expect(nearestTo(lines, { x: 190, y: 900 })).toBe("third");
		expect(nearestTo(lines, { x: 190, y: 0 })).toBe("first");
	});

	it("is nothing on a page without any", () => {
		expect(nearestTo([], { x: 1, y: 1 })).toBeUndefined();
	});
});

type Kind = "page" | "words" | "arrow" | "button";

class Part extends EventTarget {
	readonly kind: Kind;
	article = new EventTarget();
	awaiting = false;
	constructor(kind: Kind) {
		super();
		this.kind = kind;
	}
	querySelector(): EventTarget {
		return this.article;
	}
	contains(): boolean {
		return this.kind === "page";
	}
	matches(selector: string): boolean {
		return selector === ".awaiting-place"
			? this.awaiting
			: this.kind === "arrow";
	}
	closest(selector: string): Part | null {
		return selector.startsWith("button") &&
			(this.kind === "arrow" || this.kind === "button")
			? this
			: null;
	}
}

class View extends EventTarget {
	selected = "";
	readonly setTimeout = setTimeout;
	readonly clearTimeout = clearTimeout;
	getSelection(): string {
		return this.selected;
	}
}

const eventOf = (
	type: string,
	target: Part,
	fields: Readonly<Record<string, string | number | boolean>>
): Event => {
	const event = new Event(type);

	const all = {
		target,
		clientX: 100,
		clientY: 200,
		button: 0,
		isPrimary: true,
		timeStamp: Date.now(),
		...fields,
	};

	for (const [name, value] of Object.entries(all)) {
		Object.defineProperty(event, name, { value });
	}

	return event;
};

const handOn = () => {
	const view = new View();
	const page = new Part("page");
	const heard: Array<string> = [];

	vi.stubGlobal("window", view);
	vi.stubGlobal("document", new EventTarget());
	vi.stubGlobal("Element", Part);
	vi.stubGlobal("HTMLElement", Part);

	const stop =
		page instanceof HTMLElement
			? tapsOn(
					page,
					() => "ps-1",
					(id) => {
						heard.push(id);
					}
				)
			: undefined;

	const pressOn = (pointerType: string, target: Part): void => {
		view.dispatchEvent(eventOf("pointerdown", target, { pointerType }));
	};

	const clickOn = (
		pointerType: string,
		kind: Kind = "words",
		detail = 1
	): void => {
		const target = new Part(kind);

		pressOn(pointerType, target);
		vi.advanceTimersByTime(40);
		page.dispatchEvent(eventOf("click", target, { detail }));
	};

	return { view, page, heard, stop, pressOn, clickOn };
};

const withMouse = (matches: boolean): void => {
	vi.stubGlobal("matchMedia", () => ({ matches }));
};

describe("choosing a sentence by hand", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("drops a click begun before the saved place arrives", () => {
		const hand = handOn();

		hand.page.awaiting = true;
		hand.clickOn("mouse");
		hand.page.awaiting = false;
		vi.advanceTimersByTime(400);

		expect(hand.heard).toStrictEqual([]);
	});

	it("drops a delayed click when a different chapter is showing", () => {
		const hand = handOn();

		hand.clickOn("mouse");
		hand.page.article = new EventTarget();
		vi.advanceTimersByTime(400);

		expect(hand.heard).toStrictEqual([]);
	});

	it("hears a finger at once", () => {
		const hand = handOn();

		hand.clickOn("touch");

		expect(hand.heard).toStrictEqual(["ps-1"]);
	});

	it("hears a click an assistive tool sends at once", () => {
		const hand = handOn();

		hand.page.dispatchEvent(eventOf("click", new Part("words"), { detail: 0 }));

		expect(hand.heard).toStrictEqual(["ps-1"]);
	});

	it("hears a mouse once no second click can follow", () => {
		const hand = handOn();

		hand.clickOn("mouse");

		expect(hand.heard).toStrictEqual([]);

		vi.advanceTimersByTime(300);

		expect(hand.heard).toStrictEqual(["ps-1"]);
	});

	it("leaves the audio alone when a double-click selects a word", () => {
		const hand = handOn();

		hand.clickOn("mouse");
		vi.advanceTimersByTime(120);
		hand.clickOn("mouse", "words", 2);
		hand.view.selected = "word";
		vi.advanceTimersByTime(1000);

		expect(hand.heard).toStrictEqual([]);
	});

	it("leaves the audio alone when a drag follows the click", () => {
		const hand = handOn();

		hand.clickOn("mouse");
		hand.pressOn("mouse", new Part("words"));
		vi.advanceTimersByTime(1000);

		expect(hand.heard).toStrictEqual([]);
	});

	it("hears the click before a key pressed right after it", () => {
		const hand = handOn();

		hand.clickOn("mouse");
		hand.view.dispatchEvent(new Event("keydown"));

		expect(hand.heard).toStrictEqual(["ps-1"]);

		vi.advanceTimersByTime(1000);

		expect(hand.heard).toStrictEqual(["ps-1"]);
	});

	it("forgets a click when the page goes away", () => {
		const hand = handOn();

		hand.clickOn("mouse");
		hand.stop?.();
		vi.advanceTimersByTime(1000);

		expect(hand.heard).toStrictEqual([]);
	});

	it("takes a finger on a mouse arrow as a tap on the page", () => {
		withMouse(true);

		const hand = handOn();

		hand.clickOn("touch", "arrow");
		hand.clickOn("touch", "button");

		expect(hand.heard).toStrictEqual(["ps-1"]);
	});

	it("leaves the arrows to a mouse, and to a screen reader on a phone", () => {
		const hand = handOn();

		withMouse(true);
		hand.clickOn("mouse", "arrow");
		withMouse(false);
		hand.clickOn("touch", "arrow");
		vi.advanceTimersByTime(1000);

		expect(hand.heard).toStrictEqual([]);
	});
});
