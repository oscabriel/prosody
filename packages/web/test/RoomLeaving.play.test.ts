import { assert, describe, it } from "@effect/vitest";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Effect, Fiber, Layer, Option, Predicate, Schema } from "effect";
import { TestClock } from "effect/testing";
import { Router } from "effect/ui";
import type { MessageLog } from "effect/ui";
import {
	HtmlLocator,
	HtmlPlay,
	TestGlobalEvents,
} from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";

import { HubRequest } from "../src/HubContract.ts";
import { App } from "../src/Main.ts";
import { Listen } from "../src/Player.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import { goingBack, WENT_BACK } from "../src/RoomSubscriptions.ts";
import { AppRoute } from "../src/Route.ts";
import {
	ALICE,
	appTestLayers,
	audioContents,
	flagsAs,
	hubSharedAs,
	routeAt,
} from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";
import { RoomAlone } from "./RoomAlone.ts";

const ROOM_URL = "/read/w-alice";

const first = Sentence.make("ch1.xhtml#ps-1");

const second = Sentence.make("ch1.xhtml#ps-2");

const me = {
	user: Option.some(adminAda),
	session: Option.none(),
	setupRequired: false,
	localAuth: true,
	oidc: Option.none(),
};

const contents = audioContents({
	audio: "alice.m4b",
	sections: [
		{ path: "ch1.xhtml", title: "Chapter 1", sentences: 2 },
		{ path: "ch2.xhtml", title: "Chapter 2", sentences: 2 },
	],
});

const layers = Layer.merge(
	appTestLayers({
		url: "/",
		auth: { me: Effect.succeed(me) },
		copies: {
			open: () =>
				Effect.succeedSome({
					contents,
					timeline: [
						{ sentence: first, state: "aligned", start: 10, end: 14 },
						{ sentence: second, state: "aligned", start: 14.5, end: 20 },
					],
				}),
			section: () =>
				Effect.succeed(
					'<p><span id="ps-1">One.</span> <span id="ps-2">Two.</span></p>'
				),
		},
	}),
	TestGlobalEvents.layer
);

const withRoom = Effect.provide(layers);

const kept = {
	sentence: first,
	time: 10,
	page: null,
	progress: null,
	at: 500,
	commandId: null,
};

const enterRoom = Effect.gen(function* () {
	const router = yield* Router.Router;

	const play = yield* HtmlPlay.make(App, {
		route: routeAt("/"),
		flags: flagsAs(adminAda, {
			places: {
				[ALICE]: kept,
			},
		}),
	});

	yield* router.navigate(ROOM_URL);
	yield* TestHost.settle;
	yield* TestClock.adjust("3 seconds");

	return { play, router };
});

const commandsIn = (
	log: ReadonlyArray<MessageLog.Entry>
): ReadonlyArray<string> =>
	[
		...TestHost.formatTimeline(log).matchAll(
			/CommandStarted (?<name>KeepPlace|SetAside|FinishBook)\b/gu
		),
	].flatMap(({ groups }) => (groups?.name === undefined ? [] : [groups.name]));

describe("leaving a room", () => {
	it.effect("keeps the place reached when Back leaves while it plays", () =>
		Effect.gen(function* () {
			const { play, router } = yield* enterRoom;

			yield* play.mounted(Listen, RoomMessage.Played({ at: 1000 }));
			yield* play.mounted(Listen, RoomMessage.Ticked({ time: 11, at: 2000 }));

			const before = commandsIn(play.root.log()).length;

			yield* play.mounted(Listen, RoomMessage.Ticked({ time: 16, at: 9000 }));

			assert.lengthOf(commandsIn(play.root.log()), before);

			yield* TestGlobalEvents.fireCustomEvent(WENT_BACK);
			yield* router.back;
			yield* TestHost.settle;

			assert.isTrue(AppRoute.guards.Shelf(router.location().route));
			assert.deepStrictEqual(commandsIn(play.root.log()).slice(before), [
				"KeepPlace",
			]);
			assert.match(
				TestHost.formatTimeline(play.root.log()),
				/Update PageHidden[^\n]* sends Hub KeptPlace/u
			);
		}).pipe(withRoom)
	);

	it.effect("leaves a paused place alone when Back leaves", () =>
		Effect.gen(function* () {
			const { play, router } = yield* enterRoom;

			yield* play.mounted(Listen, RoomMessage.Played({ at: 1000 }));
			yield* play.mounted(Listen, RoomMessage.Paused({ time: 16, at: 2000 }));

			const before = commandsIn(play.root.log()).length;

			assert.strictEqual(before, 1);

			yield* TestGlobalEvents.fireCustomEvent(WENT_BACK);
			yield* router.back;
			yield* TestHost.settle;

			assert.lengthOf(commandsIn(play.root.log()), before);
		}).pipe(withRoom)
	);
});

const isRequest = Schema.is(HubRequest);

const isUpdate = (entry: MessageLog.Entry): entry is MessageLog.Update =>
	Predicate.isTagged(entry, "Update");

const requestsIn = (
	log: ReadonlyArray<MessageLog.Entry>
): ReadonlyArray<HubRequest> =>
	log.flatMap((entry) =>
		isUpdate(entry)
			? entry.sends.map(({ message }) => message).filter(isRequest)
			: []
	);

const onNightstand = hubSharedAs(adminAda, {
	route: routeAt(ROOM_URL),
	places: { [ALICE]: kept },
	nightstand: Option.some({
		works: {
			[ALICE]: { stage: "reading", at: 400, device: "studio", progress: null },
		},
	}),
});

const closedBy = (button: string, isPaused: boolean) =>
	Effect.gen(function* () {
		const play = yield* HtmlPlay.make(RoomAlone, {
			hub: onNightstand,
			work: ALICE,
		});

		yield* TestClock.adjust("3 seconds");
		yield* play.mounted(Listen, RoomMessage.Played({ at: 1000 }));
		yield* play.mounted(Listen, RoomMessage.Ticked({ time: 11, at: 2000 }));
		yield* play.mounted(
			Listen,
			isPaused
				? RoomMessage.Paused({ time: 16, at: 9000 })
				: RoomMessage.Ticked({ time: 16, at: 9000 })
		);

		const before = requestsIn(play.root.log()).length;

		yield* play.click(HtmlLocator.role("button", { name: "Book menu" }));
		yield* play.click(button);

		return requestsIn(play.root.log()).slice(before);
	});

describe("closing a book from its menu", () => {
	it.effect.each([
		["Set it aside", "RequestedSetAside"],
		["Mark as finished", "RequestedFinishBook"],
	] as const)(
		"keeps the place reached before it is moved by %s",
		([button, move]) =>
			Effect.gen(function* () {
				const requests = yield* closedBy(button, false);

				assert.deepStrictEqual(
					requests.map(({ _tag }) => _tag),
					["KeptPlace", move, "RequestedToast"]
				);
				assert.deepStrictEqual(
					requests
						.filter(HubRequest.guards.KeptPlace)
						.map(({ place }) => [place.sentence, place.time]),
					[[second, 16]]
				);
			}).pipe(withRoom)
	);

	it.effect("leaves a paused place alone when set aside", () =>
		Effect.gen(function* () {
			const requests = yield* closedBy("Set it aside", true);

			assert.deepStrictEqual(
				requests.map(({ _tag }) => _tag),
				["RequestedSetAside", "RequestedToast"]
			);
		}).pipe(withRoom)
	);
});

describe("telling the room about Back", () => {
	it.effect("speaks during the popstate, and stops once the app closes", () =>
		Effect.gen(function* () {
			const page = new EventTarget();
			const view = new EventTarget();
			const heard: Array<string> = [];

			page.addEventListener(WENT_BACK, () => {
				heard.push("back");
			});

			yield* Effect.acquireRelease(
				Effect.sync(() => {
					Object.defineProperty(globalThis, "window", {
						value: view,
						configurable: true,
					});
					Object.defineProperty(globalThis, "document", {
						value: page,
						configurable: true,
					});
				}),
				() =>
					Effect.sync(() => {
						Reflect.deleteProperty(globalThis, "window");
						Reflect.deleteProperty(globalThis, "document");
					})
			);

			const listening = yield* Effect.forkChild(
				goingBack.pipe(Effect.andThen(Effect.never), Effect.scoped)
			);

			yield* Effect.yieldNow;
			view.dispatchEvent(new Event("popstate"));
			assert.deepStrictEqual(heard, ["back"]);

			yield* Fiber.interrupt(listening);
			view.dispatchEvent(new Event("popstate"));
			assert.deepStrictEqual(heard, ["back"]);
		})
	);
});
