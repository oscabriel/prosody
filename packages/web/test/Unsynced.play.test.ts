import { assert, describe, it } from "@effect/vitest";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Effect, Option } from "effect";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import type { HubShared } from "../src/HubContract.ts";
import type { AuthUser, DevicePlace } from "../src/Model.ts";
import {
	ALICE,
	appTestLayers,
	audioContents,
	hubSharedAs,
	routeAt,
} from "./Fixtures.ts";
import type { CopyFilesService } from "./Fixtures.ts";
import { adminAda, readerBea } from "./Readers.ts";
import { RoomAlone } from "./RoomAlone.ts";

const ROOM_URL = "/read/w-alice";

const pair: Contents = audioContents({
	audio: "alice.m4b",
	sections: [{ path: "ch1.xhtml", title: "Down the hole", sentences: 2 }],
});

const unsynced: Contents = {
	...pair,
	synced: false,
	chapters: [{ title: "Opening credits", start: 0, end: 40 }],
};

const timeline: Timeline = [
	{
		sentence: Sentence.make("ch1.xhtml#ps-1"),
		state: "aligned",
		start: 10,
		end: 14,
	},
];

const placeAt = (place: Partial<DevicePlace>): DevicePlace => ({
	sentence: null,
	time: null,
	page: null,
	progress: null,
	at: 500,
	commandId: null,
	...place,
});

const hubAs = (
	user: AuthUser,
	state: "syncing" | "synced" | "failed",
	place: Partial<DevicePlace> = {}
): HubShared =>
	hubSharedAs(user, {
		route: routeAt(ROOM_URL),
		places: { [ALICE]: placeAt(place) },
		shelf: Option.some({
			works: {
				[ALICE]: {
					title: "Alice in Wonderland",
					author: "Lewis Carroll",
					shelfmark: Shelfmark.make("Lewis Carroll/Alice in Wonderland"),
					text: true,
					audio: true,
					pages: false,
				},
			},
			syncs: { [ALICE]: { state, note: "The engine stopped" } },
			copies: {},
		}),
	});

const copiesOf = (
	answers: ReadonlyArray<"none" | "unsynced" | "synced">
): CopyFilesService => {
	const left = [...answers];

	return {
		open: () =>
			Effect.sync(() => {
				const answer = left.length > 1 ? left.shift() : left[0];

				if (answer === "synced") {
					return Option.some({ contents: pair, timeline });
				}

				return answer === "unsynced"
					? Option.some({ contents: unsynced, timeline: [] })
					: Option.none();
			}),
		section: () => Effect.succeed('<p><span id="ps-1">One.</span></p>'),
	};
};

const playing = (hub: HubShared) =>
	Effect.gen(function* () {
		const play = yield* HtmlPlay.make(RoomAlone, { hub, work: ALICE });

		yield* TestClock.adjust("3 seconds");

		return play;
	});

const withCopies = (answers: ReadonlyArray<"none" | "unsynced" | "synced">) =>
	Effect.provide(appTestLayers({ url: ROOM_URL, copies: copiesOf(answers) }));

const button = (name: string) => HtmlLocator.role("button", { name });

const menu = button("Book menu");

const modes = HtmlLocator.role("group", { name: "Read or listen" });

const switchButton = button("Switch to the synced book");

describe("a pair the press is still syncing", () => {
	it.effect("reads, then listens, with one button of each pressed", () =>
		Effect.gen(function* () {
			const play = yield* playing(hubAs(adminAda, "syncing"));

			yield* play.expect(modes).toExist();
			yield* play
				.expect(button("Read"))
				.toHaveAttributes({ "aria-pressed": "true" });
			yield* play.expect(button("Search this book")).toExist();
			yield* play.expect(button("Play")).toBeAbsent();

			yield* play.click(button("Listen"));
			yield* play
				.expect(button("Listen"))
				.toHaveAttributes({ "aria-pressed": "true" });
			yield* play.expect(button("Play")).toExist();
			yield* play.expect(button("Search this book")).toBeAbsent();
			yield* play.expect(switchButton).toBeAbsent();
		}).pipe(withCopies(["unsynced"]))
	);

	it.effect("says it is syncing, and can be neither kept nor realigned", () =>
		Effect.gen(function* () {
			const play = yield* playing(hubAs(adminAda, "syncing"));

			yield* play.click(menu);
			yield* play.expect(Locator.text("Syncing")).toExist();
			yield* play
				.expect(Locator.text("Available to keep once synced"))
				.toExist();
			yield* play.expect(Locator.text("Keep on this device")).toBeAbsent();
			yield* play.expect(Locator.text("Align it again…")).toBeAbsent();
		}).pipe(withCopies(["unsynced"]))
	);

	it.effect("opens by itself once the press has prepared it", () =>
		Effect.gen(function* () {
			const play = yield* playing(hubAs(readerBea, "syncing", { time: 12 }));

			assert.match(
				TestHost.formatTimeline(play.root.log()),
				/SubscriptionStarted copyWait/u
			);
			yield* play.expect(modes).toBeAbsent();
			yield* play.expect(Locator.text("Preparing…")).toExist();

			yield* TestClock.adjust("9 seconds");
			yield* play
				.expect(button("Listen"))
				.toHaveAttributes({ "aria-pressed": "true" });
		}).pipe(withCopies(["none", "none", "unsynced"]))
	);
});

describe("a pair the press could not sync", () => {
	it.effect("tells an admin why, and offers to align it again", () =>
		Effect.gen(function* () {
			const play = yield* playing(hubAs(adminAda, "failed"));

			yield* play.expect(modes).toExist();
			yield* play.click(menu);
			yield* play.expect(Locator.text("Not synced")).toExist();
			yield* play.expect(Locator.text("The engine stopped")).toExist();
			yield* play.expect(Locator.text("Align it again…")).toExist();
		}).pipe(withCopies(["unsynced"]))
	);

	it.effect("tells a reader only that it is not synced", () =>
		Effect.gen(function* () {
			const play = yield* playing(hubAs(readerBea, "failed"));

			yield* play.click(menu);
			yield* play.expect(Locator.text("Not synced")).toExist();
			yield* play.expect(Locator.text("The engine stopped")).toBeAbsent();
			yield* play.expect(Locator.text("Align it again…")).toBeAbsent();
		}).pipe(withCopies(["unsynced"]))
	);
});

describe("a pair that has just been synced", () => {
	it.effect("offers the switch over the book that stays open", () =>
		Effect.gen(function* () {
			const play = yield* playing(hubAs(adminAda, "syncing"));

			yield* play.expect(switchButton).toBeAbsent();
			play.root.setProps({ hub: hubAs(adminAda, "synced"), work: ALICE });
			yield* play.expect(switchButton).toExist();
			yield* play
				.expect(button("Read"))
				.toHaveAttributes({ "aria-pressed": "true" });
			yield* play.click(button("Dismiss"));
			yield* play.expect(switchButton).toBeAbsent();
			yield* play.expect(modes).toExist();
		}).pipe(withCopies(["unsynced", "synced"]))
	);

	it.effect("waits for the reader to switch, then shows one player", () =>
		Effect.gen(function* () {
			const play = yield* playing(hubAs(adminAda, "synced"));

			yield* play.expect(modes).toExist();
			yield* play.click(switchButton);
			yield* play.expect(modes).toBeAbsent();
			yield* play.expect(switchButton).toBeAbsent();
			yield* play.expect(button("Play")).toExist();
			yield* play.click(menu);
			yield* play.expect(Locator.text("Keep on this device")).toExist();
			yield* play.expect(Locator.text("Align it again…")).toExist();
		}).pipe(withCopies(["unsynced", "synced"]))
	);
});
