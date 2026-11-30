import { Router } from "@effect/ui";
import type { MessageLog } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { assert, describe, it } from "@effect/vitest";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Effect, Option, Predicate, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
	HUB_RECEIVES,
	HubKey,
	HubRequest,
	HubShared,
	RoomReport,
} from "../src/HubContract.ts";
import { App } from "../src/Main.ts";
import type { DevicePlace } from "../src/Model.ts";
import { Paginate } from "../src/Paginate.ts";
import { Listen } from "../src/Player.ts";
import { RoomPage } from "../src/Room.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import { AppRoute } from "../src/Route.ts";
import { Read } from "../src/Text.ts";
import {
	ALICE,
	appTestLayers,
	audioContents,
	flagsAs,
	hubSharedAs,
	readerLog,
	routeAt,
} from "./Fixtures.ts";
import type { AppTestOptions, CopyFilesService } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const me = {
	user: Option.some(adminAda),
	session: Option.none(),
	setupRequired: false,
	localAuth: true,
	oidc: Option.none(),
};

const at = (path: string, span: string) => Sentence.make(`${path}#${span}`);

const placeOf = (place: Partial<DevicePlace>): DevicePlace => ({
	sentence: null,
	time: null,
	page: null,
	progress: null,
	at: 500,
	commandId: null,
	...place,
});

const aliceContents = audioContents({
	chapters: [
		{ title: "Down the Rabbit-Hole", start: 0, end: 640.6 },
		{ title: "The Pool of Tears", start: 640.6, end: 1376.4 },
	],
});

const pairContents: Contents = audioContents({
	audio: "alice.m4b",
	sections: [
		{ path: "ch1.xhtml", title: "Chapter 1", sentences: 2 },
		{ path: "ch2.xhtml", title: "Chapter 2", sentences: 2 },
	],
});

const pairTimeline: Timeline = [
	{ sentence: at("ch1.xhtml", "ps-1"), state: "aligned", start: 10, end: 14 },
	{ sentence: at("ch1.xhtml", "ps-2"), state: "aligned", start: 14.5, end: 20 },
	{ sentence: at("ch2.xhtml", "ps-1"), state: "aligned", start: 25, end: 30 },
	{ sentence: at("ch2.xhtml", "ps-2"), state: "aligned", start: 30, end: 40 },
];

const textContents: Contents = { ...pairContents, audio: null };

const SECTION =
	'<p><span id="ps-1">One sentence.</span> <span id="ps-2">Another.</span></p>';

const openWith = (
	contents: Contents,
	timeline: Timeline = []
): CopyFilesService => ({
	open: () => Effect.succeedSome({ contents, timeline }),
	section: () => Effect.succeed(SECTION),
});

const ROOM_URL = "/read/w-alice";

const appOptions = (options: AppTestOptions): AppTestOptions => ({
	url: ROOM_URL,
	auth: { me: Effect.succeed(me) },
	...options,
});

const roomProps = (place: DevicePlace) => ({
	route: routeAt(ROOM_URL),
	flags: flagsAs(adminAda, { places: { [ALICE]: place } }),
});

const timelineOf = (log: ReadonlyArray<MessageLog.Entry>): string =>
	TestHost.formatTimeline(log);

const isRequest = Schema.is(HubRequest);

const isUpdate = (entry: MessageLog.Entry): entry is MessageLog.Update =>
	Predicate.isTagged(entry, "Update");

const roomSendsIn = (
	log: ReadonlyArray<MessageLog.Entry>
): ReadonlyArray<HubRequest> =>
	log.flatMap((entry) =>
		isUpdate(entry) && entry.path.includes("RoomPage")
			? entry.sends.map(({ message }) => message).filter(isRequest)
			: []
	);

const hubHeard = (
	log: ReadonlyArray<MessageLog.Entry>
): ReadonlyArray<HubRequest> =>
	log.flatMap((entry) =>
		isUpdate(entry) &&
		entry.path === "/Prosody/Hub[hub]" &&
		isRequest(entry.message)
			? [entry.message]
			: []
	);

const keptIn = (requests: ReadonlyArray<HubRequest>) =>
	requests.filter(HubRequest.guards.KeptPlace);

const listened = readerLog();

const withListened = Effect.provide(
	appTestLayers(
		appOptions({ readerLog: listened, copies: openWith(aliceContents) })
	)
);

const pressed = readerLog();

const withPressed = Effect.provide(
	appTestLayers(
		appOptions({
			readerLog: pressed,
			copies: openWith(pairContents, pairTimeline),
		})
	)
);

const withText = Effect.provide(
	appTestLayers(appOptions({ copies: openWith(textContents) }))
);

const withAudio = Effect.provide(
	appTestLayers(appOptions({ copies: openWith(aliceContents) }))
);

describe("opening a room", () => {
	it.effect(
		"waits three seconds for the place watch, settles on the device place, then keeps a new one through the hub",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					App,
					roomProps(placeOf({ time: 100 }))
				);

				assert.match(timelineOf(play.root.log()), /Update OpenedCopy/u);

				yield* TestClock.adjust("2900 millis");

				assert.notMatch(timelineOf(play.root.log()), /WaitedForPlace/u);

				yield* TestClock.adjust("100 millis");
				yield* play.expect(Locator.text("1:40")).toExist();

				assert.match(
					timelineOf(play.root.log()),
					/Update WaitedForPlace \(subscription placeWait:"w-alice"\) -> Seek/u
				);
				assert.deepStrictEqual(keptIn(roomSendsIn(play.root.log())), []);

				yield* play.mounted(
					Listen,
					RoomMessage.Ticked({ time: 640.6, at: 2000 })
				);

				const place = {
					sentence: null,
					time: 640.6,
					page: null,
					progress: 0.4654,
					at: 2000,
				};

				assert.deepStrictEqual(keptIn(roomSendsIn(play.root.log())), [
					HubRequest.KeptPlace({ work: ALICE, place }),
				]);
				assert.deepStrictEqual(keptIn(hubHeard(play.root.log())), [
					HubRequest.KeptPlace({ work: ALICE, place }),
				]);
				assert.strictEqual(listened.sent.at(-1), "s:0");
			}).pipe(withListened)
	);
});

const withHeldCopy = Effect.provide(
	appTestLayers(
		appOptions({
			copies: {
				open: () => Effect.never,
				section: () => Effect.succeed(SECTION),
			},
		})
	)
);

describe("a room whose copy is still opening", () => {
	it.effect("watches the reader's place before the copy has opened", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(App, roomProps(placeOf({ time: 100 })));

			const timeline = timelineOf(play.root.log());

			assert.match(
				timeline,
				/Update Seated \(command SeatRoom\)[\s\S]*SubscriptionStarted place:"u-ada:w-alice",true/u
			);
			assert.match(timeline, /CommandStarted OpenCopy/u);
			assert.notMatch(timeline, /OpenedCopy|CommandEnded OpenCopy/u);
		}).pipe(withHeldCopy)
	);
});

describe("pressing a sentence in a pair", () => {
	it.effect(
		"seeks to it and keeps it, then keeps again every fifteen seconds while it plays",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					App,
					roomProps(placeOf({ sentence: at("ch1.xhtml", "ps-1") }))
				);

				yield* TestClock.adjust("3 seconds");
				yield* play.mounted(
					Read,
					RoomMessage.PressedSentence({ id: "ps-2", at: 3000 })
				);

				assert.match(
					timelineOf(play.root.log()),
					/Update PressedSentence \(mount Read\) -> Seek, Show/u
				);
				assert.deepStrictEqual(
					keptIn(hubHeard(play.root.log())).map(({ place }) => place.sentence),
					[at("ch1.xhtml", "ps-2")]
				);
				assert.deepStrictEqual(
					pressed.sent.filter((id) => id.startsWith("s:")),
					["s:0"]
				);

				yield* play.mounted(Listen, RoomMessage.Played({ at: 4000 }));
				yield* play.mounted(
					Listen,
					RoomMessage.Ticked({ time: 15, at: 10_000 })
				);

				assert.lengthOf(keptIn(hubHeard(play.root.log())), 1);

				yield* play.mounted(
					Listen,
					RoomMessage.Ticked({ time: 16, at: 18_000 })
				);

				assert.deepStrictEqual(
					keptIn(hubHeard(play.root.log())).map(({ place }) => place.at),
					[3000, 18_000]
				);
				assert.deepStrictEqual(
					pressed.sent.filter((id) => id.startsWith("s:")),
					["s:0", "s:1"]
				);
			}).pipe(withPressed)
	);
});

const HubAloneProps = Schema.Struct({ hub: HubShared });

const HubAlone = Html.component({
	name: "Hub",
	props: HubAloneProps,
	model: Schema.Null,
	message: HubRequest,
	restore: false,
	shares: {
		key: HubKey,
		value: ({ props }) => props.hub,
		schema: HubShared,
		receives: HUB_RECEIVES,
		collects: { schema: RoomReport },
	},
}).make({
	init: () => null,
	update: ($) => $.model,
});

const RoomAloneProps = Schema.Struct({ hub: HubShared, work: WorkId });

const RoomAlone = Html.component({
	name: "Prosody",
	props: RoomAloneProps,
	model: Schema.Null,
	message: Schema.Never,
	restore: false,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		HubAlone(h, {
			key: "hub",
			props: { hub: h.props.hub },
			view: () =>
				RoomPage(h, {
					key: `room-${h.props.work}`,
					props: { work: h.props.work },
				}),
		}),
});

const reading = hubSharedAs(adminAda, {
	route: routeAt(ROOM_URL),
	places: { [ALICE]: placeOf({ time: 100 }) },
	shelf: Option.some({
		works: {
			[ALICE]: {
				title: "Alice in Wonderland",
				author: "Lewis Carroll",
				shelfmark: Shelfmark.make("Lewis Carroll/Alice in Wonderland"),
				text: false,
				audio: true,
				pages: false,
			},
		},
		syncs: {},
		copies: {},
	}),
	nightstand: Option.some({
		works: {
			[ALICE]: { stage: "reading", at: 400, device: "studio", progress: null },
		},
	}),
});

describe("finishing a book", () => {
	it.effect(
		"stamps the finish, toasts with a way back in, and replaces the room with the shelf",
		() =>
			Effect.gen(function* () {
				const router = yield* Router.Router;

				const play = yield* HtmlPlay.make(RoomAlone, {
					hub: reading,
					work: ALICE,
				});

				yield* TestClock.adjust("3 seconds");
				yield* play.click(HtmlLocator.role("button", { name: "Book menu" }));
				yield* play.click("Mark as finished");

				assert.match(
					timelineOf(play.root.log()),
					/Update Stamped \(command Stamp\) -> ForgetRoom, @effect\/ui\/Router\/Replace, ScrollToTop sends Hub RequestedFinishBook, Hub RequestedToast/u
				);
				assert.notMatch(
					timelineOf(play.root.log()),
					/CommandStarted FinishBook/u
				);
				assert.lengthOf(
					roomSendsIn(play.root.log()).filter(
						HubRequest.guards.RequestedFinishBook
					),
					1
				);
				assert.deepStrictEqual(
					roomSendsIn(play.root.log()).filter(HubRequest.guards.RequestedToast),
					[
						HubRequest.RequestedToast({
							message: "Alice in Wonderland marked finished.",
							action: Option.some({
								label: "Open again",
								href: "/read/w-alice",
							}),
						}),
					]
				);
				assert.strictEqual(router.location().url, "/");
				assert.strictEqual(router.location().action, "replace");
				assert.isTrue(AppRoute.guards.Shelf(router.location().route));
			}).pipe(withAudio)
	);
});

const viewport = Locator.className("reader-pager-viewport");

describe("turning back a page in a paged text", () => {
	it.effect(
		"lands at the end of the chapter before until its pages are measured",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					App,
					roomProps(placeOf({ sentence: at("ch2.xhtml", "ps-1") }))
				);

				yield* TestClock.adjust("3 seconds");
				yield* play.expect(viewport).toHaveAttributes({
					"data-page": "0",
					"data-land": "start",
				});
				yield* play.mounted(Paginate, RoomMessage.TurnedTextPage({ by: -1 }));
				yield* play.expect(viewport).toHaveAttributes({
					"data-page": "0",
					"data-count": "1",
					"data-land": "end",
				});
				yield* play.mounted(
					Paginate,
					RoomMessage.MeasuredPages({ count: 3, page: 2 })
				);
				yield* play.expect(viewport).toHaveAttributes({
					"data-page": "2",
					"data-count": "3",
					"data-land": "start",
				});
			}).pipe(withText)
	);
});

const roomKeysIn = (log: ReadonlyArray<MessageLog.Entry>) =>
	timelineOf(log).match(/Subscription(?:Started|Stopped) roomKeys:\S+/gu) ?? [];

describe("the confirm dialog in a room", () => {
	it.effect(
		"stops the room keys while it asks, and starts them again after",
		() =>
			Effect.gen(function* () {
				const dialog = HtmlLocator.role("dialog", {
					name: "Align This book again?",
				});

				const play = yield* HtmlPlay.make(
					App,
					roomProps(placeOf({ time: 100 }))
				);

				yield* TestClock.adjust("3 seconds");

				assert.deepStrictEqual(roomKeysIn(play.root.log()), [
					'SubscriptionStarted roomKeys:"audio",false',
				]);

				yield* play.expect(dialog).toBeAbsent();
				yield* play.click(HtmlLocator.role("button", { name: "Book menu" }));
				yield* play.click("Align it again…");
				yield* play.expect(dialog).toExist();

				assert.deepStrictEqual(roomKeysIn(play.root.log()), [
					'SubscriptionStarted roomKeys:"audio",false',
					'SubscriptionStopped roomKeys:"audio",false',
				]);

				yield* play.click("Cancel");
				yield* play.expect(dialog).toBeAbsent();

				assert.deepStrictEqual(roomKeysIn(play.root.log()), [
					'SubscriptionStarted roomKeys:"audio",false',
					'SubscriptionStopped roomKeys:"audio",false',
					'SubscriptionStarted roomKeys:"audio",false',
				]);
			}).pipe(withAudio)
	);
});
