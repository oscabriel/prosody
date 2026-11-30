import { Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { assert, it } from "@effect/vitest";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { SignedOut } from "@prosody/domain/Session.middleware";
import { Effect, Option, Schema } from "effect";

import { Hub } from "../src/Hub.ts";
import { HubKey, HubProps, HubRequest } from "../src/HubContract.ts";
import { App } from "../src/Main.ts";
import type { AuthSession, AuthUser, Flags, Me } from "../src/Model.ts";
import { outcomeOfCall } from "../src/Prosody.ts";
import { AppRoute } from "../src/Route.ts";
import {
	appTestLayers,
	baseFlags,
	CARL,
	flagsAs,
	navigationLog,
	readerLog,
	textContents,
} from "./Fixtures.ts";
import { adminAda, readerBea } from "./Readers.ts";

interface Counter {
	count: number;
}

const meAs = (user: Option.Option<AuthUser>, change: Partial<Me> = {}): Me => ({
	user,
	session: Option.none(),
	setupRequired: false,
	localAuth: true,
	oidc: Option.none(),
	...change,
});

const counted = (counter: Counter, me: Me) =>
	Effect.sync(() => {
		counter.count += 1;

		return me;
	});

const propsWith = (flags: Flags) =>
	Effect.map(Router.props(AppRoute), ({ route }) => ({ route, flags }));

const urlNow = Effect.map(Router.Router, (router) => router.location().url);

const coldSignIn = { navigation: navigationLog() };

it.layer(
	appTestLayers({
		url: "/desk",
		navigation: coldSignIn.navigation,
		auth: {
			me: Effect.succeed(meAs(Option.none())),
			login: () => Effect.succeed(adminAda),
		},
	}),
	{ buildPerTest: true }
)("a signed-out cold start", (test) => {
	test.effect("asks for sign-in with the way back, then leaves for it", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(App, propsWith(baseFlags));

			assert.strictEqual(yield* urlNow, "/login?redirect=%2Fdesk");

			yield* play
				.expect(HtmlLocator.role("heading", { name: "Sign in" }))
				.toExist();
			yield* play.type(HtmlLocator.label("Username"), " Ada ");
			yield* play.type(HtmlLocator.label("Password"), "a long password");
			yield* play.submit(
				HtmlLocator.role("form", { name: "Sign in with a password" })
			);

			assert.deepStrictEqual(coldSignIn.navigation.loads, ["/desk"]);
		})
	);
});

const keptOffline = { navigation: navigationLog(), me: { count: 0 } };

it.layer(
	appTestLayers({
		url: "/read/w-carl",
		navigation: keptOffline.navigation,
		auth: { me: counted(keptOffline.me, meAs(Option.some(readerBea))) },
		copies: {
			open: () =>
				Effect.succeedSome({ contents: textContents(), timeline: [] }),
		},
	}),
	{ buildPerTest: true }
)("an offline cold start in a kept book", (test) => {
	test.effect("opens the kept copy as the saved reader without asking", () =>
		Effect.gen(function* () {
			yield* TestHost.setOnline(false);

			const play = yield* HtmlPlay.make(
				App,
				propsWith(
					flagsAs(readerBea, {
						isOnline: false,
						places: {},
						copies: { [CARL]: { title: "Carl", author: "Matt", bytes: 10 } },
					})
				)
			);

			yield* play.expect(Locator.attr("id", "room-main")).toExist();
			yield* play
				.expect(HtmlLocator.role("heading", { name: "Sign in" }))
				.toBeAbsent();

			assert.strictEqual(yield* urlNow, "/read/w-carl");
			assert.strictEqual(keptOffline.me.count, 0);
			assert.deepStrictEqual(keptOffline.navigation.loads, []);
		})
	);
});

const shelfOffline = { me: { count: 0 } };

it.layer(
	appTestLayers({
		url: "/",
		auth: { me: counted(shelfOffline.me, meAs(Option.some(readerBea))) },
	}),
	{ buildPerTest: true }
)("an offline cold start on the shelf", (test) => {
	test.effect("signs in as the saved reader and lists the kept books", () =>
		Effect.gen(function* () {
			yield* TestHost.setOnline(false);

			const play = yield* HtmlPlay.make(
				App,
				propsWith(
					flagsAs(readerBea, {
						isOnline: false,
						places: {},
						copies: {
							[CARL]: {
								title: "Dungeon Crawler Carl",
								author: "Matt Dinniman",
								bytes: 10,
							},
						},
					})
				)
			);

			yield* play
				.expect(HtmlLocator.role("link", { name: "Account: Bea" }))
				.toExist();
			yield* play.expect(Locator.text("Dungeon Crawler Carl")).toExist();
			yield* play
				.expect(Locator.className("banner-warn"))
				.toHaveText(/^Offline — showing 1 book kept on this device/u);

			assert.strictEqual(shelfOffline.me.count, 0);
		})
	);
});

const ListeningProbeMessage = UiSchema.TaggedEnum({
	PressedKeep: {},
	PressedStop: {},
});

const PLACE = {
	sentence: Sentence.make("OEBPS/ch1.xhtml#ps-2"),
	time: 12,
	page: null,
	progress: null,
	at: 2000,
};

const ListeningProbe = Html.component({
	name: "ListeningProbe",
	props: Schema.Struct({}),
	model: Schema.Struct({ isListening: Schema.Boolean }),
	message: ListeningProbeMessage,
	reads: {
		hub: {
			owner: HubKey,
			report: (model: { readonly isListening: boolean }) => ({
				isListening: model.isListening,
				toastOver: "dock" as const,
				panelBeside: "nothing" as const,
			}),
		},
	},
	restore: false,
}).make({
	init: () => ({ isListening: true }),
	update: {
		PressedKeep: ($) =>
			$.set($.model).send(
				HubKey,
				HubRequest.KeptPlace({ work: CARL, place: PLACE })
			),
		PressedStop: ($) =>
			$.set({ isListening: false }).send(HubKey, HubRequest.StoppedListening()),
	},
	view: (h) =>
		h.div(
			h.button
				.attr("type", "button")
				.on("click", ListeningProbeMessage.PressedKeep())
				.children("Keep"),
			h.button
				.attr("type", "button")
				.on("click", ListeningProbeMessage.PressedStop())
				.children("Stop")
		),
});

const ListeningRoom = Html.component({
	name: "ListeningRoom",
	props: HubProps,
	model: Schema.Null,
	message: Schema.Never,
	restore: false,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		Hub(h, {
			key: "hub",
			props: h.props,
			view: () => ListeningProbe(h, { key: "probe", props: {} }),
		}),
});

const stale = {
	navigation: navigationLog(),
	sent: readerLog(),
	me: { count: 0 },
};

it.layer(
	appTestLayers({
		url: "/read/w-carl",
		navigation: stale.navigation,
		readerLog: stale.sent,
		auth: {
			me: counted(stale.me, meAs(Option.some(readerBea))),
		},
		reader: {
			perform: (command, commandId) => {
				stale.sent.sent.push(commandId);

				return outcomeOfCall(command, commandId, Effect.fail(new SignedOut()));
			},
		},
	}),
	{ buildPerTest: true }
)("a socket that went stale while a book is heard", (test) => {
	test.effect(
		"waits for the listening to stop, then reloads as the reader",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					ListeningRoom,
					propsWith(flagsAs(readerBea, { places: {} }))
				);

				assert.strictEqual(stale.me.count, 1);

				yield* play.click(HtmlLocator.role("button", { name: "Keep" }));

				assert.lengthOf(stale.sent.sent, 1);
				assert.strictEqual(stale.me.count, 2);
				assert.deepStrictEqual(stale.navigation.loads, []);

				yield* play.click(HtmlLocator.role("button", { name: "Stop" }));

				assert.match(
					TestHost.formatTimeline(play.root.log()),
					/Update SettledReports \(collected\) -> FetchMe/u
				);
				assert.strictEqual(stale.me.count, 4);
				assert.deepStrictEqual(stale.navigation.loads, ["/read/w-carl"]);
				assert.deepStrictEqual(stale.navigation.reloads, []);
			})
	);
});

const sso = { navigation: navigationLog() };

const SSO_HREF = "/auth/oidc/start?redirect=%2Fdesk";

it.layer(
	appTestLayers({
		url: "/login?redirect=%2Fdesk",
		navigation: sso.navigation,
		auth: {
			me: Effect.succeed(
				meAs(Option.none(), {
					oidc: Option.some({ displayName: "Pocket ID" }),
				})
			),
		},
	}),
	{ buildPerTest: true }
)("following single sign-on", (test) => {
	test.effect(
		"leaves the app instead of letting the router take the link",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(App, propsWith(baseFlags));

				const link = HtmlLocator.role("link", {
					name: "Sign in with Pocket ID",
				});

				yield* play.expect(link).toHaveAttribute("href", SSO_HREF);
				yield* play.click(link);

				assert.deepStrictEqual(sso.navigation.loads, [SSO_HREF]);
				assert.strictEqual(yield* urlNow, "/login?redirect=%2Fdesk");
			})
	);
});

const KITCHEN: AuthSession = {
	id: "s-kitchen",
	deviceName: "Kitchen tablet",
	createdAt: 1000,
	lastSeenAt: 2000,
	expiresAt: 9000,
	current: true,
};

const PHONE: AuthSession = {
	id: "s-phone",
	deviceName: "Ada's phone",
	createdAt: 1000,
	lastSeenAt: 1500,
	expiresAt: 9000,
	current: false,
};

interface AccountBook {
	sessions: ReadonlyArray<AuthSession>;
	readonly fetched: Array<string>;
}

const account: AccountBook = { sessions: [KITCHEN, PHONE], fetched: [] };

const listed = <A>(name: string, value: () => A) =>
	Effect.sync(() => {
		account.fetched.push(name);

		return value();
	});

it.layer(
	appTestLayers({
		url: "/account",
		auth: {
			me: Effect.succeed(
				meAs(Option.some(adminAda), { session: Option.some(KITCHEN) })
			),
			sessions: listed("sessions", () => account.sessions),
			invites: listed("invites", () => []),
			users: listed("users", () => [adminAda, readerBea]),
			renameSession: (deviceName) =>
				Effect.sync(() => {
					const renamed = { ...KITCHEN, deviceName };

					account.sessions = [renamed, PHONE];

					return renamed;
				}),
		},
	}),
	{ buildPerTest: true }
)("the account page", (test) => {
	test.effect(
		"loads the sessions, invites and readers, and renames this device",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					App,
					propsWith(flagsAs(adminAda, { places: {} }))
				);

				const deviceName = HtmlLocator.label("Device name");

				yield* play.expect(deviceName).toHaveValue("Kitchen tablet");
				yield* play.expect(Locator.text("Ada's phone")).toExist();
				yield* play.expect(Locator.text("Bea")).toExist();

				assert.sameMembers(account.fetched, ["sessions", "invites", "users"]);

				yield* play.type(deviceName, "Desk laptop");
				yield* play.submit(
					HtmlLocator.role("form", { name: "Rename this device" })
				);
				yield* play
					.expect(Locator.className("toast"))
					.toHaveText("Device renamed");
				yield* play.expect(deviceName).toHaveValue("Desk laptop");

				assert.strictEqual(
					account.fetched.filter((name) => name === "sessions").length,
					2
				);
			})
	);
});
