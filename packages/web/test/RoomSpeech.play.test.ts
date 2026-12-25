import { assert, describe, it, vi } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { SpeechVersion } from "@prosody/domain/Reading/Speech";
import type { SpeechStatus } from "@prosody/domain/Reading/Speech";
import { Effect, Layer } from "effect";
import type { Duration } from "effect";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import type { OpenedFiles } from "../src/Copy.ts";
import type { HubModel } from "../src/HubContract.ts";
import {
	ACTIVE_READER_KEY,
	APP_CACHE,
	privateCacheOf,
} from "../src/OnDevice.ts";
import { Listen } from "../src/Player.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import { SpeechApi, SpeechMissed } from "../src/SpeechApi.ts";
import { Read } from "../src/Text.ts";
import {
	appTestLayers,
	audioContents,
	hubSharedAs,
	routeAt,
} from "./Fixtures.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";
import { adminAda } from "./Readers.ts";
import { RoomAlone } from "./RoomAlone.ts";

const ESSAY = WorkId.make("w-p0123456789ab");

const FIRST = SpeechVersion.make("1111111111111111");

const ONE = Sentence.make("ch1.xhtml#ps-1");

const TWO = Sentence.make("ch1.xhtml#ps-2");

const contents: Contents = audioContents({
	audio: null,
	synced: false,
	sections: [{ path: "ch1.xhtml", title: "One", sentences: 2 }],
});

const spoken: Timeline = [
	{ sentence: ONE, state: "aligned", start: 0, end: 4 },
	{ sentence: TWO, state: "aligned", start: 65, end: 70 },
];

const SECTION =
	'<p><span id="ps-1">One sentence.</span> <span id="ps-2">Another.</span></p>';

const none: SpeechStatus = {
	state: "none",
	done: 0,
	total: 0,
	version: null,
	reason: null,
};

const running = (done: number): SpeechStatus => ({
	...none,
	state: "running",
	done,
	total: 4,
});

const ready: SpeechStatus = { ...none, state: "ready", version: FIRST };

interface Press {
	readonly calls: Array<string>;
	current: SpeechStatus;
}

const pressWith = (current: SpeechStatus): Press => ({ calls: [], current });

const answered = (press: Press, call: string) =>
	Effect.sync(() => {
		press.calls.push(call);

		return press.current;
	});

const PLAIN: OpenedFiles = { contents, timeline: [] };

const layersFor = (
	press: Press,
	askTakes: Duration.Input = 0,
	opened: OpenedFiles = PLAIN
) =>
	Layer.mergeAll(
		appTestLayers({
			url: `/read/${ESSAY}`,
			copies: {
				open: () => Effect.succeedSome(opened),
				section: () => Effect.succeed(SECTION),
			},
		}),
		Layer.succeed(SpeechApi, {
			status: () => answered(press, "status"),
			ask: () => {
				press.current = running(0);

				return answered(press, "ask").pipe(
					Effect.tap(() => Effect.sleep(askTakes))
				);
			},
			remove: () => {
				press.current = none;

				return answered(press, "remove");
			},
			text: (_work, paths) =>
				Effect.succeed({
					contents: opened.contents,
					sections: Object.fromEntries(paths.map((path) => [path, SECTION])),
				}),
			timeline: (_work, version) =>
				version === FIRST
					? Effect.succeed(spoken)
					: Effect.fail(
							new SpeechMissed({ reason: "Unknown.", isRefused: true })
						),
			plan: () => Effect.die("No plan is read here."),
			passage: () => Effect.die("No passage is read here."),
		})
	);

const hubWith = (overrides: Partial<HubModel> = {}) =>
	hubSharedAs(adminAda, {
		route: routeAt(`/read/${ESSAY}`),
		places: {
			[ESSAY]: {
				sentence: ONE,
				time: null,
				page: null,
				progress: null,
				at: 500,
				commandId: null,
			},
		},
		...overrides,
	});

const signedInDevice = Effect.acquireRelease(
	Effect.promise(async () => {
		const { restore, storage } = installMemoryCaches();
		const app = await storage.open(APP_CACHE);

		await app.put(ACTIVE_READER_KEY, new Response(adminAda.id));

		return restore;
	}),
	(restore) => Effect.sync(restore)
);

const openRoom = Effect.gen(function* () {
	const play = yield* HtmlPlay.make(RoomAlone, { hub: hubWith(), work: ESSAY });

	yield* TestClock.adjust("3 seconds");

	return play;
});

const asksIn = (press: Press, call: string): number =>
	press.calls.filter((made) => made === call).length;

const making = pressWith(none);

const withMaking = Effect.provide(layersFor(making));

const cancelled = pressWith(none);

const withCancelled = Effect.provide(layersFor(cancelled));

const slow = pressWith(none);

const withSlow = Effect.provide(layersFor(slow, "10 seconds"));

const left = pressWith(none);

const withLeft = Effect.provide(layersFor(left, "10 seconds"));

const tappedAgain = pressWith(none);

const withTappedAgain = Effect.provide(layersFor(tappedAgain, "10 seconds"));

const finished = pressWith(ready);

const withFinished = Effect.provide(layersFor(finished));

const keeping = pressWith(ready);

const withKeeping = Effect.provide(layersFor(keeping));

describe("narration in an open room", () => {
	it.effect(
		"asks on a tap, looks again at once and every second, then plays and stops following",
		() =>
			Effect.gen(function* () {
				const play = yield* openRoom;

				assert.deepStrictEqual(making.calls, ["status"]);

				yield* play.mounted(
					Read,
					RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
				);
				yield* play.expect(Locator.text("Preparing narration…")).toExist();

				assert.deepStrictEqual(making.calls, ["status", "ask"]);

				yield* TestClock.adjust("300 millis");

				assert.strictEqual(asksIn(making, "status"), 2);

				making.current = running(2);
				yield* TestClock.adjust("900 millis");

				assert.strictEqual(asksIn(making, "status"), 2);

				yield* TestClock.adjust("100 millis");
				yield* play.expect(Locator.text("Preparing narration · 50%")).toExist();

				making.current = ready;
				yield* TestClock.adjust("1 second");
				yield* play
					.expect(Locator.text("Preparing narration · 50%"))
					.toBeAbsent();
				yield* play.expect(Locator.text("1:05")).toExist();

				const log = TestHost.formatTimeline(play.root.log());

				assert.match(log, /SubscriptionStarted speechProgress/u);
				assert.match(log, /SubscriptionStopped speechProgress/u);

				const before = making.calls.length;

				yield* TestClock.adjust("30 seconds");

				assert.lengthOf(making.calls, before);
				yield* play.mounted(Listen, RoomMessage.Played({ at: 4000 }));
			}).pipe(withMaking)
	);

	it.effect("stops following as soon as the reader cancels", () =>
		Effect.gen(function* () {
			yield* signedInDevice;
			const play = yield* openRoom;

			yield* play.mounted(
				Read,
				RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
			);
			yield* play.click(
				HtmlLocator.role("button", { name: "Cancel narration" })
			);
			yield* play.expect(Locator.text("Preparing narration…")).toBeAbsent();
			yield* TestClock.adjust("30 seconds");

			assert.deepStrictEqual(cancelled.calls, ["status", "ask", "remove"]);
		}).pipe(withCancelled)
	);

	it.effect("removes only after a cancelled request is answered", () =>
		Effect.gen(function* () {
			yield* signedInDevice;
			const play = yield* openRoom;

			yield* play.mounted(
				Read,
				RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
			);
			yield* play.click(
				HtmlLocator.role("button", { name: "Cancel narration" })
			);
			yield* play.expect(Locator.text("Preparing narration…")).toBeAbsent();

			assert.deepStrictEqual(slow.calls, ["status", "ask"]);

			yield* TestClock.adjust("10 seconds");

			assert.deepStrictEqual(slow.calls, ["status", "ask", "remove"]);
		}).pipe(withSlow)
	);

	it.effect("still removes when the reader cancels and leaves at once", () =>
		Effect.gen(function* () {
			yield* signedInDevice;
			yield* Effect.scoped(
				Effect.gen(function* () {
					const play = yield* openRoom;

					yield* play.mounted(
						Read,
						RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
					);
					yield* play.click(
						HtmlLocator.role("button", { name: "Cancel narration" })
					);
				})
			);

			assert.deepStrictEqual(left.calls, ["status", "ask"]);

			yield* TestClock.adjust("10 seconds");

			assert.deepStrictEqual(left.calls, ["status", "ask", "remove"]);
		}).pipe(withLeft)
	);

	it.effect("asks again only after an earlier cancel has finished", () =>
		Effect.gen(function* () {
			yield* signedInDevice;
			const play = yield* openRoom;

			const tap = play.mounted(
				Read,
				RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
			);

			yield* tap;
			yield* play.click(
				HtmlLocator.role("button", { name: "Cancel narration" })
			);
			yield* tap;
			yield* TestClock.adjust("10 seconds");

			assert.deepStrictEqual(tappedAgain.calls, [
				"status",
				"ask",
				"remove",
				"ask",
			]);

			yield* TestClock.adjust("10 seconds");
		}).pipe(withTappedAgain)
	);

	it.effect("attaches finished narration on opening without playing", () =>
		Effect.gen(function* () {
			const play = yield* openRoom;

			yield* play
				.expect(HtmlLocator.role("button", { name: "Play" }))
				.toExist();

			assert.deepStrictEqual(finished.calls, ["status"]);
			assert.notMatch(
				TestHost.formatTimeline(play.root.log()),
				/Update Played/u
			);
		}).pipe(withFinished)
	);
});

const refused = pressWith(none);

const withRefused = Effect.provide(layersFor(refused));

describe("narration that could not start", () => {
	it.effect("says so, tries again, then waits to be played", () =>
		Effect.gen(function* () {
			const play = yield* openRoom;

			yield* play.mounted(
				Read,
				RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
			);

			refused.current = { ...none, state: "failed", reason: "no room" };
			yield* TestClock.adjust("3 seconds");
			yield* play
				.expect(Locator.text("The narration could not be made."))
				.toExist();
			yield* play.click("Try again");

			assert.deepStrictEqual(refused.calls, [
				"status",
				"ask",
				"status",
				"status",
				"ask",
			]);

			refused.current = ready;
			yield* TestClock.adjust("3 seconds");
			yield* play.mounted(
				Listen,
				RoomMessage.AudioFailed({ reason: "NotAllowedError" })
			);
			yield* play.expect(Locator.text("Narration ready")).toExist();
			yield* play.click(HtmlLocator.role("button", { name: "Dismiss" }));
			yield* play.expect(Locator.text("Narration ready")).toBeAbsent();
		}).pipe(withRefused)
	);
});

const spare = pressWith(ready);

const withSpare = Effect.provide(
	layersFor(spare, 0, {
		contents: { ...contents, audio: "book.m4b", synced: true },
		timeline: spoken,
	})
);

describe("narration beside a published audiobook", () => {
	it.effect("can be removed from the menu and is never asked for", () =>
		Effect.gen(function* () {
			const play = yield* openRoom;

			yield* play.mounted(
				Read,
				RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
			);
			yield* play.click(HtmlLocator.role("button", { name: "Book menu" }));
			yield* play.click("Remove narration…");
			yield* play.click(HtmlLocator.role("button", { name: "Remove" }));
			yield* play.expect(Locator.text("Remove narration…")).toBeAbsent();
			yield* play
				.expect(HtmlLocator.role("button", { name: "Play" }))
				.toExist();

			assert.deepStrictEqual(spare.calls, ["status", "remove"]);
		}).pipe(withSpare)
	);
});

const heldFetches = Effect.acquireRelease(
	Effect.promise(async () => {
		const { restore, storage } = installMemoryCaches();
		const app = await storage.open(APP_CACHE);

		await app.put(ACTIVE_READER_KEY, new Response(adminAda.id));
		await storage.open(privateCacheOf(adminAda.id, ESSAY));
		const signals: Array<AbortSignal> = [];

		vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
			if (init?.signal instanceof AbortSignal) {
				signals.push(init.signal);
			}

			return await Promise.withResolvers<Response>().promise;
		});

		return { restore, signals };
	}),
	({ restore }) =>
		Effect.sync(() => {
			vi.unstubAllGlobals();
			restore();
		})
);

describe("keeping narration from an open room", () => {
	it.effect("ends the download when the reader stops it", () =>
		Effect.gen(function* () {
			const { signals } = yield* heldFetches;

			const play = yield* HtmlPlay.make(RoomAlone, {
				hub: hubWith({
					copies: {
						[ESSAY]: { title: "Essay", author: "Ada", bytes: 10 },
					},
				}),
				work: ESSAY,
			});

			yield* TestClock.adjust("3 seconds");
			yield* play.click(HtmlLocator.role("button", { name: "Book menu" }));
			yield* play.click("Keep the narration too");
			yield* play.expect(Locator.text("Keeping the narration…")).toExist();

			assert.deepStrictEqual(
				signals.map(({ aborted }) => aborted),
				[false]
			);

			yield* play.click("Stop");
			yield* play.expect(Locator.text("Keep the narration too")).toExist();

			const log = TestHost.formatTimeline(play.root.log());

			assert.match(log, /SubscriptionStarted speechKeep/u);
			assert.match(log, /SubscriptionStopped speechKeep/u);
			assert.deepStrictEqual(
				signals.map(({ aborted }) => aborted),
				[true]
			);
		}).pipe(withKeeping)
	);
});
