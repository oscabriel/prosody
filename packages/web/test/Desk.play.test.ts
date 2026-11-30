import { Router } from "@effect/ui";
import type { MessageLog } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { assert, it } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option, Predicate, Schema } from "effect";

import { DeskPage } from "../src/Desk.ts";
import {
	appView,
	hubShared,
	hubUpdate,
	panelBesideOf,
	screenOf,
	toastOverOf,
} from "../src/Hub.ts";
import type { HubParts } from "../src/Hub.ts";
import {
	HUB_RECEIVES,
	HubKey,
	HubMessage,
	HubModel,
	HubShared,
	RoomReport,
} from "../src/HubContract.ts";
import { App } from "../src/Main.ts";
import type { Me, WantedState } from "../src/Model.ts";
import { outcomeOfCall } from "../src/Prosody.ts";
import { AppRoute } from "../src/Route.ts";
import {
	appTestLayers,
	flagsAs,
	hubModelAs,
	navigationLog,
	readerLog,
	RECEIPT,
} from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const issuedIn = (log: ReadonlyArray<MessageLog.Entry>) =>
	log.flatMap((entry) =>
		Predicate.isTagged(entry, "Update")
			? entry.commands.map((command) => [
					command.name,
					"args" in command ? command.args : undefined,
				])
			: []
	);

const PIRANESI = WorkId.make("w-0123456789ab");

const wanted: typeof WantedState.Type = {
	wants: {
		[PIRANESI]: {
			title: "piranesi",
			author: "clarke",
			at: 0,
			state: "offered",
			note: "",
			offers: [],
			grabbed: [],
		},
	},
	catalogue: {
		[PIRANESI]: {
			title: "Piranesi",
			author: "Susanna Clarke",
			description: { year: 2020, openLibrary: null, recording: null },
		},
	},
	grabs: {},
};

const adminMe: Me = {
	user: Option.some(adminAda),
	session: Option.none(),
	setupRequired: false,
	localAuth: true,
	oidc: Option.none(),
};

const atDesk = Effect.map(Router.props(AppRoute), ({ route }) => ({
	route,
	flags: flagsAs(adminAda, { places: {} }),
}));

const problem = HtmlLocator.role("alert");

const lostWant = { sent: readerLog(), navigation: navigationLog() };

it.layer(
	appTestLayers({
		url: "/desk",
		auth: { me: Effect.succeed(adminMe) },
		navigation: lostWant.navigation,
		readerLog: lostWant.sent,
		reader: {
			perform: (command, commandId) => {
				lostWant.sent.sent.push(commandId);

				return outcomeOfCall(
					command,
					commandId,
					command.tag === "WantBook"
						? Effect.fail("unreachable")
						: Effect.succeed(RECEIPT)
				);
			},
		},
	}),
	{ buildPerTest: true }
)("asking for a book the model cannot be reached for", (test) => {
	test.effect("mints a work, sends the want and shows why it failed", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(App, atDesk);

			yield* play.type(HtmlLocator.label("Title"), "Project Hail Mary");
			yield* play.type(HtmlLocator.label("Author"), "Andy Weir");
			yield* play.click(HtmlLocator.role("button", { name: "Want it" }));
			yield* TestHost.settle;
			yield* play
				.expect(problem)
				.toHaveText("Not sent: the model could not be reached.");
			yield* play.expect(HtmlLocator.label("Title")).toHaveValue("");
			yield* play
				.expect(Locator.className("banner-warn"))
				.toHaveText(
					"Offline — connect to ask for books, grab offers, or manage downloads."
				);

			const timeline = TestHost.formatTimeline(play.root.log());

			assert.include(timeline, "MintWork");
			assert.include(timeline, "WantBook");
			assert.lengthOf(lostWant.sent.sent, 1);
		})
	);
});

const SeededHub = Html.component({
	name: "Hub",
	props: Schema.Struct({ model: HubModel }),
	model: HubModel,
	message: HubMessage,
	restore: false,
	shares: {
		key: HubKey,
		value: ({ model }) => hubShared(model),
		schema: HubShared,
		receives: HUB_RECEIVES,
		collects: { schema: RoomReport },
	},
}).make({
	init: ($) => $.props.model,
	update: ($, message) => {
		const next = hubUpdate($.model, message, $.collected);

		return $.set(next.model).run(...next.commands);
	},
	parts: (p, model): HubParts => {
		const shared = hubShared(model);

		return {
			shared,
			screen: screenOf(shared),
			toast: model.toast,
			announcement: model.announcement,
			over: toastOverOf(model.route, p.collected),
			panel: panelBesideOf(p.collected),
			toastBox: p.part("div", (b) => b),
			toastAction: p.part("a", (b) =>
				b.on("click", HubMessage.DismissedToast())
			),
			themeButton: p.part("button", (b) => b),
		};
	},
});

const seeded: HubModel = hubModelAs(adminAda, {
	route: AppRoute.Desk(),
	wanted: Option.some(wanted),
});

const SeededDesk = Html.component({
	name: "SeededDesk",
	props: Schema.Struct({}),
	model: Schema.Null,
	message: Schema.Never,
	restore: false,
}).make({
	init: () => null,
	update: ($) => $.model,
	view: (h) =>
		SeededHub(h, {
			key: "hub",
			props: { model: seeded },
			view: (hub) =>
				appView(h, hub, {
					auth: () => [],
					shelf: () => [],
					desk: () => [DeskPage(h, { key: "desk", props: {} })],
					account: () => [],
					room: () => [],
				}),
		}),
});

const withdrawal = { sent: readerLog(), navigation: navigationLog() };

it.layer(
	appTestLayers({
		url: "/desk",
		auth: { me: Effect.succeed(adminMe) },
		navigation: withdrawal.navigation,
		readerLog: withdrawal.sent,
	}),
	{ buildPerTest: true }
)("withdrawing a want", (test) => {
	test.effect(
		"asks first, then withdraws, returns to the wants and says so",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(SeededDesk, {});
				const dialog = HtmlLocator.role("dialog");

				yield* play.expect(Locator.text("Piranesi")).toExist();
				yield* play.expect(dialog).toBeAbsent();
				yield* play.click(HtmlLocator.role("button", { name: "Withdraw" }));
				yield* play.expect(dialog).toExist();
				yield* play
					.expect(Locator.attr("id", "confirm-cancel"))
					.toHaveText("Cancel");
				assert.deepStrictEqual(
					play.root
						.all(Locator.inside(dialog, Locator.tag("button")))
						.map(Locator.textOf)
						.slice(0, 1),
					["Cancel"]
				);
				yield* play.click(Locator.attr("id", "confirm-ok"));
				yield* play.expect(dialog).toBeAbsent();
				yield* play
					.expect(Locator.className("toast"))
					.toHaveText("Withdrew want");

				const timeline = TestHost.formatTimeline(play.root.log());

				assert.include(timeline, "WithdrawWant");
				assert.deepStrictEqual(issuedIn(play.root.log()), [
					["FocusOnDesk", { id: "tab-wants" }],
					["WithdrawWant", { target: PIRANESI, input: {} }],
				]);
				assert.lengthOf(withdrawal.sent.sent, 1);
			})
	);
});
