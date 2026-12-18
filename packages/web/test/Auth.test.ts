import { assert, describe, expect, it } from "@effect/vitest";
import { KeepPlace as KeepPlaceCommand } from "@prosody/domain/Reading/KeepPlace.command";
import { readingOf } from "@prosody/domain/Reading/Reading.id";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { SignedOut } from "@prosody/domain/Session.middleware";
import { Effect, Fiber, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { AsyncResult } from "effect/reactivity";
import { TestClock } from "effect/testing";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { AccountSections } from "../src/Account.ts";
import { INITIAL_ACCOUNT_SECTIONS } from "../src/AccountUpdate.ts";
import { AuthPage, inviteCheckOf, oidcHref } from "../src/Auth.ts";
import { ANSWER_WITHIN, AuthApi, reasonOf } from "../src/AuthApi.ts";
import { AuthProblem } from "../src/AuthCommands.ts";
import { AuthMessage, authUpdate, FocusAuthField } from "../src/AuthUpdate.ts";
import type { AuthContext } from "../src/AuthUpdate.ts";
import { DeskPage } from "../src/Desk.ts";
import { Load } from "../src/HardNavigation.ts";
import {
	canWatchWanted,
	hubShared,
	hubUpdate,
	isWatching,
	screenOf,
	leavesRoom,
} from "../src/Hub.ts";
import {
	AuthMode,
	HubKey,
	HubMessage,
	HubRequest,
	Screen,
} from "../src/HubContract.ts";
import type { HubModel, HubShared, RoomReport } from "../src/HubContract.ts";
import { AuthState, EMPTY_AUTH_FORM, InviteCheck } from "../src/Model.ts";
import type { AuthForm, AuthUser, Me, Places } from "../src/Model.ts";
import { bookMenuView } from "../src/Moves.ts";
import { moveRequestsOf } from "../src/Nightstand.ts";
import { placesStoreOf, sendWaiting } from "../src/Places.ts";
import { failureOf, KeepPlaceOutcome } from "../src/Prosody.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import { hubChanged, updateRoom } from "../src/RoomUpdate.ts";
import { AppRoute, loginQueryOf } from "../src/Route.ts";
import { signInRedirect } from "../src/Session.ts";
import { roomOf } from "../src/Steps.ts";
import { ConfirmBackdrop, HideBrokenCover } from "../src/Ui.ts";
import {
	audioContents,
	baseHubModel,
	baseHubShared,
	CARL,
	hubModelAs,
	hubSharedAs,
	openRoomFixture,
	routeAt,
	signedOutHubModel,
} from "./Fixtures.ts";
import { ADA, BEA, adminAda, readerBea } from "./Readers.ts";

interface Named {
	readonly name: string;
}

interface Issued extends Named {
	readonly args?: unknown;
}

const names = (commands: ReadonlyArray<Named>) =>
	commands.map((command) => command.name);

const argsOf = (commands: ReadonlyArray<Issued>) =>
	commands.map((command) => command.args);

const ReadingInput = Schema.Struct({
	input: Schema.Struct({ reading: Schema.String }),
});

const readingsOf = (commands: ReadonlyArray<Issued>) =>
	commands.map(
		(command) =>
			Option.getOrUndefined(
				Schema.decodeUnknownOption(ReadingInput)(command.args)
			)?.input.reading
	);

const REPLACE = "effect/ui/Router/Replace";

const RELOAD = "ReloadAs";

const LOAD = "prosody/HardNavigation/Load";

const waiting: Places = {
	[CARL]: {
		sentence: Sentence.make("OEBPS/ch1.xhtml#ps-2"),
		time: null,
		page: null,
		progress: null,
		at: 2000,
		commandId: "s:1",
	},
};

const meFor = (user: Option.Option<AuthUser>): Me => ({
	user,
	session: Option.none(),
	setupRequired: false,
	localAuth: true,
	oidc: Option.none(),
});

const signedInMe = (user: AuthUser) =>
	HubMessage.ReceivedMe({ me: meFor(Option.some(user)) });

const signedOutMe = HubMessage.ReceivedMe({ me: meFor(Option.none()) });

const deniedKeep = HubMessage.ReceivedKeepPlace({
	outcome: KeepPlaceOutcome.Failed({
		commandId: "s:1",
		failure: failureOf(KeepPlaceCommand).Denied({ error: new SignedOut() }),
	}),
});

const listening: ReadonlyArray<RoomReport> = [
	{ isListening: true, toastOver: "dock", panelBeside: "nothing" },
];

const paused: ReadonlyArray<RoomReport> = [
	{ isListening: false, toastOver: "dock", panelBeside: "nothing" },
];

const step = (
	model: HubModel,
	message: HubMessage,
	reports: ReadonlyArray<RoomReport> = []
) => hubUpdate(model, message, reports);

const hanging = HttpClient.make(() => Effect.never).pipe(
	HttpClient.mapRequest(HttpClientRequest.prependUrl("https://example.com"))
);

const DESK = AppRoute.Desk();

const inCarl = AppRoute.Room({ params: { work: CARL } });

const openCarl = openRoomFixture(CARL);

const MenuProbe = Html.component({
	name: "MenuProbe",
	props: Schema.Struct({}),
	model: Schema.Null,
	message: RoomMessage,
	reads: { hub: HubKey },
	restore: false,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) => bookMenuView(h, h.reads.hub, openCarl),
});

const signedOutWithSso: HubShared = hubShared(
	signedOutHubModel({
		auth: AuthState.SignedOut({
			setupRequired: false,
			localAuth: true,
			oidc: Option.some({ displayName: "Pocket ID" }),
		}),
	})
);

const loginMode = (redirect: string) =>
	AuthMode.Login({ redirect, ssoFailed: false });

const loginAt = (redirect: string): AuthContext => ({
	mode: loginMode(redirect),
	isOnline: true,
	invite: Option.none(),
});

const SETUP: AuthContext = {
	mode: AuthMode.Setup(),
	isOnline: true,
	invite: Option.none(),
};

const filling = (form: Partial<AuthForm>): AuthForm => ({
	...EMPTY_AUTH_FORM,
	...form,
});

const signedOutShared = hubShared(signedOutHubModel());

const passwordForm = HtmlLocator.role("form", {
	name: "Sign in with a password",
});

describe("the sign-in routes", () => {
	it("read the login page, its way back and a failed sign-on", () => {
		const route = routeAt("/login?redirect=%2Fdesk&error=sso");

		expect(AppRoute.guards.Login(route)).toBeTruthy();
		expect(AppRoute.guards.Login(route) && loginQueryOf(route)).toStrictEqual({
			redirect: "/desk",
			ssoFailed: true,
		});
	});

	it.each([
		"%2F%2Fevil.test",
		"%2F%5Cevil.test",
		"javascript%3Aalert(1)",
		"https%3A%2F%2Fevil.test",
		"%2F%09%2Fevil.test",
		"%2F%0A%2Fevil.test",
	])("go home instead of following the way back %s", (redirect) => {
		const route = routeAt(`/login?redirect=${redirect}`);

		expect(AppRoute.guards.Login(route) && loginQueryOf(route)).toStrictEqual({
			redirect: "/",
			ssoFailed: false,
		});
	});

	it("leave the app for single sign-on instead of routing to it", () => {
		const href = "/auth/oidc/start?redirect=%2Fdesk";

		const next = authUpdate(
			EMPTY_AUTH_FORM,
			AuthMessage.ClickedSso({ href }),
			loginAt("/desk")
		);

		expect(names(next.commands)).toStrictEqual([LOAD]);
		expect(argsOf(next.commands)).toStrictEqual([{ href }]);
	});

	it("read setup, an invite and the account page", () => {
		expect(routeAt("/setup")).toStrictEqual(AppRoute.Setup());
		expect(routeAt("/invite/abc_123")).toStrictEqual(
			AppRoute.Invite({ params: { token: "abc_123" } })
		);
		expect(routeAt("/account")).toStrictEqual(AppRoute.Account());
	});
});

describe("what a reader may see and do", () => {
	it("watch the desk only as an admin", () => {
		expect(canWatchWanted(hubSharedAs(adminAda, { route: DESK }))).toBeTruthy();
		expect(canWatchWanted(hubSharedAs(readerBea, { route: DESK }))).toBeFalsy();
	});

	it.each(["/desk/author/ol-OL1A", "/desk/author?name=Susanna+Clarke"])(
		"watch the wants from %s as from the desk",
		(path) => {
			const route = routeAt(path);

			expect(canWatchWanted(hubSharedAs(adminAda, { route }))).toBeTruthy();
			expect(canWatchWanted(hubSharedAs(readerBea, { route }))).toBeFalsy();
			expect(leavesRoom(routeAt("/read/w-carl"), route)).toBeTruthy();
			expect(signInRedirect({ route })).toBe(path);
		}
	);

	it("read no author from an address that names none", () => {
		expect(AppRoute.guards.NotFound(routeAt("/desk/author"))).toBeTruthy();
		expect(
			AppRoute.guards.NotFound(routeAt("/desk/author/somebody"))
		).toBeTruthy();
	});

	it("watch nothing until someone is signed in", () => {
		expect(isWatching(baseHubShared)).toBeFalsy();
		expect(isWatching(hubSharedAs(readerBea))).toBeTruthy();
	});

	it.effect("tell a reader the desk is for admins", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(DeskPage, {});

			s.shared(HubKey, hubSharedAs(readerBea, { route: DESK }))
				.expect(Locator.text("The desk is for admins"))
				.toExist()
				.expect(Locator.text("Want it"))
				.toBeAbsent();
		})
	);

	it.effect("show an admin the desk itself", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(DeskPage, {});

			s.shared(HubKey, hubSharedAs(adminAda, { route: DESK }))
				.expectMount(ConfirmBackdrop())
				.expect(HtmlLocator.role("search", { name: "Find a book" }))
				.toExist()
				.expect(Locator.text("The desk is for admins"))
				.toBeAbsent();
		})
	);

	it.effect.each([
		["while Prosody is still being asked", baseHubModel],
		["offline with no saved reader", { ...baseHubModel, isOnline: false }],
	] as const)("keep the desk closed %s", ([, model]) =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(DeskPage, {});

			s.shared(HubKey, hubShared({ ...model, route: DESK }))
				.expect(Locator.text("The desk is for admins"))
				.toExist()
				.expect(HtmlLocator.role("search", { name: "Find a book" }))
				.toBeAbsent();
		})
	);

	it.effect("offer to align a book again only to an admin", () =>
		Effect.gen(function* () {
			const reader = yield* HtmlScene.make(MenuProbe, {});

			reader
				.shared(HubKey, hubSharedAs(readerBea))
				.expectMount(HideBrokenCover())
				.expect(Locator.text("Synced"))
				.toExist()
				.expect(Locator.text("Align it again…"))
				.toBeAbsent();

			const admin = yield* HtmlScene.make(MenuProbe, {});

			admin
				.shared(HubKey, hubSharedAs(adminAda))
				.expectMount(HideBrokenCover())
				.expect(Locator.text("Align it again…"))
				.toExist();
		})
	);
});

describe("each reader's own readings", () => {
	it("keep a waiting place under the reader who is signed in", () => {
		const commands = sendWaiting(hubModelAs(readerBea, { places: waiting }));

		expect(names(commands)).toStrictEqual(["KeepPlace"]);
		expect(readingsOf(commands)).toStrictEqual([readingOf(BEA, CARL)]);
	});

	it("send no place that belongs to another reader", () => {
		const model = hubModelAs(readerBea, {
			placesReader: Option.some(ADA),
			places: waiting,
		});

		expect(sendWaiting(model)).toStrictEqual([]);
	});

	it.each([
		["open", HubRequest.RequestedOpenBook],
		["finish", HubRequest.RequestedFinishBook],
		["setAside", HubRequest.RequestedSetAside],
	] as const)("%s the reader's own reading", (move, request) => {
		const sent = moveRequestsOf(hubSharedAs(adminAda), CARL, move, 1000);

		expect(sent).toStrictEqual([
			request({ target: readingOf(ADA, CARL), at: 1000 }),
		]);
	});

	it("send no move when nobody is signed in", () => {
		expect(moveRequestsOf(baseHubShared, CARL, "finish", 1000)).toStrictEqual(
			[]
		);
	});

	it("store each reader's places under their own key", () => {
		expect(placesStoreOf(ADA)).toBe("prosody:places:u-ada");
		expect(placesStoreOf(BEA)).not.toBe(placesStoreOf(ADA));
	});

	it("load the signed-in reader's places before sending any", () => {
		const { model, commands } = step(baseHubModel, signedInMe(readerBea));

		expect(AuthState.guards.SignedIn(model.auth)).toBeTruthy();
		expect(names(commands)).toStrictEqual([
			"SaveReader",
			"SyncWorkerReader",
			"LoadPlaces",
		]);

		const loaded = step(
			model,
			HubMessage.LoadedPlaces({ reader: BEA, places: waiting })
		);

		expect(loaded.model.placesReader).toStrictEqual(Option.some(BEA));
		expect(names(loaded.commands)).toStrictEqual(["KeepPlace"]);
	});
});

describe("another reader signing in elsewhere", () => {
	it("reload the page as the new reader when the saved places are someone else's", () => {
		const { model, commands } = step(
			{ ...baseHubModel, placesReader: Option.some(ADA), places: waiting },
			signedInMe(readerBea)
		);

		expect(model.auth).toStrictEqual(AuthState.Checking());
		expect(model.placesReader).toStrictEqual(Option.some(ADA));
		expect(names(commands)).toStrictEqual([RELOAD]);
		expect(argsOf(commands)).toStrictEqual([{ user: readerBea, href: "/" }]);
	});

	it("reload the page as the new reader when the page was running as another", () => {
		const { commands } = step(
			hubModelAs(adminAda, { places: waiting, route: DESK }),
			signedInMe(readerBea)
		);

		expect(names(commands)).toStrictEqual([RELOAD]);
		expect(argsOf(commands)).toStrictEqual([
			{ user: readerBea, href: "/desk" },
		]);
	});
});

describe("a socket that no longer counts as signed in", () => {
	it("reload instead of resending places when a kept place is denied", () => {
		const denied = step(hubModelAs(readerBea, { places: waiting }), deniedKeep);

		expect(denied.model.socketStale).toBeTruthy();
		expect(names(denied.commands)).toStrictEqual(["FetchMe"]);
		expect(
			names(step(denied.model, signedInMe(readerBea)).commands)
		).toStrictEqual([RELOAD]);
	});

	it.each([
		HubMessage.FailedWatchShelf({ reason: "SignedOut" }),
		HubMessage.FailedWatchNightstand({ reason: "SignedOut" }),
		HubMessage.RequestedRecheck(),
		HubMessage.FailedWatchWanted({ reason: "SignedOut" }),
	])(
		"reload after $_tag says signed out but Prosody says signed in",
		(failure) => {
			const failed = step(hubModelAs(readerBea, { places: waiting }), failure);

			expect(failed.model.socketStale).toBeTruthy();
			expect(failed.model.isOnline).toBeTruthy();
			expect(names(failed.commands)).toContain("FetchMe");
			expect(
				names(step(failed.model, signedInMe(readerBea)).commands)
			).toStrictEqual([RELOAD]);
		}
	);

	it("keep the audio playing instead of reloading while a book is heard", () => {
		const playing = hubModelAs(readerBea, { places: waiting, route: inCarl });
		const denied = step(playing, deniedKeep, listening);

		const { model, commands } = step(
			denied.model,
			signedInMe(readerBea),
			listening
		);

		expect(names(commands)).not.toContain(RELOAD);
		expect(names(commands)).not.toContain("KeepPlace");
		expect(model.socketStale).toBeTruthy();
	});

	it("wait for the pause to reload instead of asking again while a book is heard", () => {
		const playing = hubModelAs(readerBea, { places: waiting, route: inCarl });
		const denied = step(playing, deniedKeep, listening);
		const signed = step(denied.model, signedInMe(readerBea), listening);
		const again = step(signed.model, deniedKeep, listening);

		expect(names(signed.commands)).not.toContain("KeepPlace");
		expect(again.model.socketStale).toBeTruthy();
		expect(names(again.commands)).not.toContain("FetchMe");

		const stopped = step(again.model, HubMessage.StoppedListening(), paused);

		expect(names(stopped.commands)).toContain("FetchMe");
		expect(
			names(step(stopped.model, signedInMe(readerBea), paused).commands)
		).toStrictEqual([RELOAD]);
	});

	it("send the reader to sign in when Prosody agrees they are signed out", () => {
		const failed = step(
			hubModelAs(readerBea),
			HubMessage.FailedWatchShelf({ reason: "SignedOut" })
		);

		const { model, commands } = step(failed.model, signedOutMe);

		expect(AuthState.guards.SignedOut(model.auth)).toBeTruthy();
		expect(names(commands)).toStrictEqual([
			"ForgetReader",
			"ClearPrivateData",
			REPLACE,
		]);
	});
});

describe("opening a book before Prosody says who is signed in", () => {
	it("stamp the book open once the reader is known", () => {
		const checking = hubShared({ ...baseHubModel, route: inCarl });
		const signedIn = hubSharedAs(readerBea, { route: inCarl });

		const [opened] = updateRoom(
			checking,
			roomOf(CARL, false, 1),
			RoomMessage.OpenedCopy({
				work: CARL,
				contents: audioContents(),
				timeline: [],
			})
		);

		const [stamped, sent] = updateRoom(
			checking,
			opened,
			RoomMessage.Stamped({ work: CARL, move: "open", at: 1000 })
		);

		expect(sent).toStrictEqual([]);
		expect(stamped.hasOpened).toBeFalsy();

		const [, orders] = hubChanged(checking, signedIn, stamped);

		const stamps = orders.filter(
			(order): order is Extract<typeof order, Issued> =>
				"name" in order && order.name === "Stamp"
		);

		expect(argsOf(stamps)).toStrictEqual([{ work: CARL, move: "open" }]);
	});
});

describe("asking Prosody who is signed in", () => {
	it.effect("give up after a while when Prosody never answers", () =>
		Effect.gen(function* () {
			const api = yield* AuthApi.make.pipe(
				Effect.provideService(HttpClient.HttpClient, hanging)
			);

			const fiber = yield* api.me.pipe(Effect.flip, Effect.forkChild);

			yield* TestClock.adjust(ANSWER_WITHIN);

			const error = yield* Fiber.join(fiber);

			assert.strictEqual(error._tag, "TimeoutError");
			assert.strictEqual(
				reasonOf(error),
				"Can't reach Prosody. Check your connection and try again."
			);
		})
	);

	it("read kept copies as the saved reader once the check gives up", () => {
		const { model } = step(
			{
				...baseHubModel,
				route: inCarl,
				savedReader: Option.some(readerBea),
				placesReader: Option.some(BEA),
				copies: { [CARL]: { title: "Carl", author: "Matt", bytes: 10 } },
			},
			HubMessage.FailedMe({ reason: "Can't reach Prosody." })
		);

		expect(model.isOnline).toBeFalsy();
		expect(model.auth).toStrictEqual(
			AuthState.SignedIn({ user: readerBea, session: Option.none() })
		);
		expect(screenOf(hubShared(model))).toStrictEqual(
			Screen.Room({ work: CARL })
		);
	});
});

describe("coming back online on the account page", () => {
	it.effect("keep a new invite link and an edited device name", () =>
		Effect.gen(function* () {
			const created = Option.some("https://example.com/invite/abc");
			const deviceName = Option.some("Kitchen tablet");
			const atAccount = hubModelAs(adminAda, { route: AppRoute.Account() });

			const s = yield* Story.make(AccountSections, {
				isOnline: false,
				isAdmin: true,
			});

			s.given({ ...INITIAL_ACCOUNT_SECTIONS, created, deviceName }, {}, [
				[HubKey, hubShared({ ...atAccount, isOnline: false })],
			]);

			assert.deepStrictEqual(
				s.queryInfo.map(({ name, args }) => [name, args]),
				[
					["sessions", undefined],
					["invites", undefined],
					["users", undefined],
				]
			);

			s.shared(HubKey, hubShared(atAccount)).props({
				isOnline: true,
				isAdmin: true,
			});

			assert.deepStrictEqual(s.model.created, created);
			assert.deepStrictEqual(s.model.deviceName, deviceName);
			assert.deepStrictEqual(
				s.queryInfo.map(({ name, args }) => [name, args]),
				[
					["sessions", {}],
					["invites", {}],
					["users", {}],
				]
			);

			s.loaded("sessions", []).loaded("invites", []).loaded("users", []);

			assert.isTrue(s.model.hasAnswered);
			assert.deepStrictEqual(s.model.created, created);
			assert.deepStrictEqual(
				names(step(atAccount, signedInMe(adminAda)).commands),
				["SaveReader", "SyncWorkerReader"]
			);
		})
	);
});

describe("signing in with single sign-on", () => {
	it.effect("link to single sign-on with the way back", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(AuthPage, { mode: loginMode("/desk") });

			s.shared(HubKey, signedOutWithSso)
				.resolve(FocusAuthField, Component.noop)
				.expect(HtmlLocator.role("link", { name: "Sign in with Pocket ID" }))
				.toHaveAttribute("href", "/auth/oidc/start?redirect=%2Fdesk");

			assert.strictEqual(
				oidcHref("/desk"),
				"/auth/oidc/start?redirect=%2Fdesk"
			);
		})
	);

	it.effect("follow the single sign-on link out of the app", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(AuthPage, { mode: loginMode("/desk") });

			s.shared(HubKey, signedOutWithSso)
				.resolve(FocusAuthField, Component.noop)
				.click(HtmlLocator.role("link", { name: "Sign in with Pocket ID" }))
				.expectDefaultPrevented()
				.expectExact(Load.make({ href: oidcHref("/desk") }))
				.resolve(Load, Component.noop);
		})
	);

	it.effect("leave a modified click on the link to the browser", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(AuthPage, { mode: loginMode("/desk") });

			const link = HtmlLocator.role("link", { name: "Sign in with Pocket ID" });

			const press = {
				button: 0,
				x: 0,
				y: 0,
				shift: false,
				ctrl: false,
				alt: false,
				meta: false,
				pointerId: 1,
				pointerType: "mouse",
			};

			s.shared(HubKey, signedOutWithSso)
				.resolve(FocusAuthField, Component.noop)
				.fire(link, "click", { ...press, meta: true })
				.expectIgnored()
				.expectDefaultPrevented(false)
				.fire(link, "click", { ...press, ctrl: true })
				.expectIgnored()
				.expectDefaultPrevented(false)
				.fire(link, "click", { ...press, shift: true })
				.expectIgnored()
				.fire(link, "click", { ...press, button: 1 })
				.expectIgnored()
				.expectDefaultPrevented(false);
		})
	);

	it.effect("offer no single sign-on link while offline", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(AuthPage, { mode: loginMode("/desk") });

			s.shared(HubKey, { ...signedOutWithSso, isOnline: false })
				.resolve(FocusAuthField, Component.noop)
				.expect(HtmlLocator.role("button", { name: "Sign in with Pocket ID" }))
				.toBeDisabled()
				.expect(HtmlLocator.role("link", { name: "Sign in with Pocket ID" }))
				.toBeAbsent();
		})
	);

	it("come back to the same page after a password as after single sign-on", () => {
		const shared = hubShared(signedOutHubModel({ route: inCarl }));
		const screen = screenOf(shared);

		expect(screen).toStrictEqual(
			Screen.Auth({ mode: loginMode("/read/w-carl") })
		);

		const next = authUpdate(
			filling({ username: "bea", password: "a long password" }),
			AuthMessage.SubmittedLogin(),
			loginAt("/read/w-carl")
		);

		expect(argsOf(next.commands)).toStrictEqual([
			{
				username: "bea",
				password: "a long password",
				redirect: "/read/w-carl",
			},
		]);
	});
});

describe("a sign-in form that cannot be sent", () => {
	it("name the field at fault and move to it", () => {
		const { form, commands } = authUpdate(
			filling({ username: "bea" }),
			AuthMessage.SubmittedLogin(),
			loginAt("/")
		);

		expect(form.invalid).toStrictEqual(Option.some("password"));
		expect(form.problem).toStrictEqual(Option.some("Enter your password."));
		expect(names(commands)).toStrictEqual(["FocusAuthField"]);
		expect(argsOf(commands)).toStrictEqual([{ field: "password" }]);
	});

	it.effect("put the fault under its field instead of above the form", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(AuthPage, { mode: loginMode("/") });

			s.shared(HubKey, signedOutShared)
				.resolve(FocusAuthField, Component.noop)
				.type(HtmlLocator.label("Username"), "bea")
				.submit(passwordForm)
				.resolve(FocusAuthField, Component.noop)
				.expect(HtmlLocator.role("alert"))
				.toHaveText("Enter your password.")
				.expect(HtmlLocator.label("Password"))
				.toHaveAttribute("aria-invalid", "true")
				.expect(HtmlLocator.label("Username"))
				.toHaveAttribute("aria-invalid", "false");
		})
	);

	it("clear the fault once the reader types again", () => {
		const refused = authUpdate(
			filling({ username: "bea", password: "short" }),
			AuthMessage.SubmittedSetup(),
			SETUP
		);

		const { form } = authUpdate(
			refused.form,
			AuthMessage.ChangedAuthField({ field: "password", value: "longer now" }),
			SETUP
		);

		expect(refused.form.invalid).toStrictEqual(Option.some("password"));
		expect(form.invalid).toStrictEqual(Option.none());
		expect(form.problem).toStrictEqual(Option.none());
	});

	it("empty a wrong password but keep a new account's", () => {
		const typed = filling({
			username: "bea",
			password: "a long password",
			isSubmitting: true,
		});

		const login = authUpdate(
			typed,
			AuthMessage.FailedAuthForm({ reason: "Wrong username or password" }),
			loginAt("/")
		);

		const setup = authUpdate(
			typed,
			AuthMessage.FailedAuthForm({ reason: "That username is taken" }),
			SETUP
		);

		expect(login.form.password).toBe("");
		expect(argsOf(login.commands)).toStrictEqual([{ field: "password" }]);
		expect(setup.form.password).toBe("a long password");
		expect(argsOf(setup.commands)).toStrictEqual([{ field: "username" }]);
	});

	it.effect("move to an invite's form once the invite has been checked", () =>
		Effect.gen(function* () {
			const s = yield* Story.make(AuthPage, {
				mode: AuthMode.Invite({ token: "t-1" }),
			});

			s.given(EMPTY_AUTH_FORM, undefined, [[HubKey, signedOutShared]]);

			assert.deepStrictEqual(s.queryInfo, [
				{ name: "invite", query: "CheckInvite", args: { token: "t-1" } },
			]);

			s.loaded("invite", {
				invite: { role: "reader", expiresAt: 5000 },
				localAuth: true,
			}).expectExact(FocusAuthField.make({ field: "displayName" }));

			assert.isTrue(
				InviteCheck.guards.Valid(inviteCheckOf("t-1", s.queries.invite))
			);

			s.resolve(FocusAuthField, Component.noop);
		})
	);

	it("count an invite Prosody refused as one that cannot be used", () => {
		expect(
			inviteCheckOf(
				"t-1",
				AsyncResult.fail(new AuthProblem({ reason: "Expired" }))
			)
		).toStrictEqual(InviteCheck.Invalid({ token: "t-1", reason: "Expired" }));
	});

	it("show the password when asked and hide it again", () => {
		const start = filling({ password: "a long password" });

		const shown = authUpdate(
			start,
			AuthMessage.ClickedShowPassword(),
			loginAt("/")
		);

		const hidden = authUpdate(
			shown.form,
			AuthMessage.ClickedShowPassword(),
			loginAt("/")
		);

		expect(shown.form.isPasswordShown).toBeTruthy();
		expect(shown.form.password).toBe("a long password");
		expect(hidden.form.isPasswordShown).toBeFalsy();
	});
});

describe("signing out", () => {
	it("check who is signed in when a watch says signed out", () => {
		const { model, commands } = step(
			hubModelAs(readerBea),
			HubMessage.FailedWatchShelf({ reason: "SignedOut" })
		);

		expect(model.isOnline).toBeTruthy();
		expect(names(commands)).toStrictEqual(["FetchMe"]);
	});

	it("still count a dropped watch as a lost connection", () => {
		const { model, commands } = step(
			hubModelAs(readerBea),
			HubMessage.FailedWatchNightstand({ reason: "The connection failed" })
		);

		expect(model.isOnline).toBeFalsy();
		expect(names(commands)).toStrictEqual(["TryAgain"]);
	});

	it("ask again who is signed in when a reader may not watch the desk", () => {
		const { model, commands } = step(
			hubModelAs(readerBea, { route: DESK }),
			HubMessage.FailedWatchWanted({ reason: "Forbidden" })
		);

		expect(model.isOnline).toBeTruthy();
		expect(model.socketStale).toBeFalsy();
		expect(model.wanted).toStrictEqual(Option.none());
		expect(names(commands)).toStrictEqual(["FetchMe"]);
	});

	it.effect(
		"turn a demoted admin's desk into the notice without reloading",
		() =>
			Effect.gen(function* () {
				const forbidden = step(
					hubModelAs(adminAda, { route: DESK }),
					HubMessage.FailedWatchWanted({ reason: "Forbidden" })
				);

				const { model, commands } = step(
					forbidden.model,
					signedInMe({ ...adminAda, role: "reader" })
				);

				assert.notInclude(names(commands), RELOAD);
				assert.isFalse(canWatchWanted(hubShared(model)));

				const s = yield* HtmlScene.make(DeskPage, {});

				s.shared(HubKey, hubShared(model))
					.expect(Locator.text("The desk is for admins"))
					.toExist();
			})
	);

	it("send a signed-out reader to sign in, coming back after", () => {
		const { model, commands } = step(
			hubModelAs(readerBea, { route: DESK }),
			signedOutMe
		);

		expect(AuthState.guards.SignedOut(model.auth)).toBeTruthy();
		expect(model.places).toStrictEqual({});
		expect(names(commands)).toStrictEqual([
			"ForgetReader",
			"ClearPrivateData",
			REPLACE,
		]);
		expect(argsOf(commands)[2]).toStrictEqual({
			route: routeAt("/login?redirect=%2Fdesk"),
		});
	});

	it("fall back to the saved reader when Prosody does not answer", () => {
		const { model } = step(
			{ ...baseHubModel, savedReader: Option.some(readerBea) },
			HubMessage.FailedMe({ reason: "unreachable" })
		);

		expect(model.isOnline).toBeFalsy();
		expect(model.auth).toStrictEqual(
			AuthState.SignedIn({ user: readerBea, session: Option.none() })
		);
	});
});
