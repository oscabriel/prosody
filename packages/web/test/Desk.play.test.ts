import { assert, it } from "@effect/vitest";
import type { Release } from "@prosody/domain/Acquisition/Release";
import type { WantedBook } from "@prosody/domain/Acquisition/Wanted.view";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option, Predicate, Schema } from "effect";
import { Router } from "effect/ui";
import type { MessageLog } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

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

const seededDeskOf = (
	seededWanted: typeof WantedState.Type,
	overrides: Partial<HubModel> = {}
) =>
	Html.component({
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
				props: {
					model: hubModelAs(adminAda, {
						route: AppRoute.Desk(),
						wanted: Option.some(seededWanted),
						...overrides,
					}),
				},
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

const SeededDesk = seededDeskOf(wanted);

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
					["WithdrawWant", { input: { work: PIRANESI } }],
				]);
				assert.lengthOf(withdrawal.sent.sent, 1);
			})
	);
});

const EMMA = WorkId.make("w-00000000e44a");

const EMMA_OFFER: Release = {
	id: "1_guid",
	indexer: "An indexer",
	title: "Emma [ENG / EPUB]",
	kind: "text",
	bytes: 2_000_000,
	seeders: 8,
	published: "2020-02-02T00:00:00Z",
	page: null,
	link: "https://example.com/emma.torrent",
};

const PARTIAL =
	"One indexer did not answer, so these offers may be incomplete.";

const emmaWanted = (
	title: string,
	author: string
): typeof WantedState.Type => ({
	wants: {
		[EMMA]: {
			title,
			author,
			at: 0,
			state: "offered",
			note: PARTIAL,
			offers: [EMMA_OFFER],
			grabbed: [],
		},
	},
	catalogue: {
		[EMMA]: {
			title,
			author,
			description: { year: null, openLibrary: null, recording: null },
		},
	},
	grabs: {},
});

const grab = HtmlLocator.role("button", { name: "Grab" });

const broad = { sent: readerLog(), navigation: navigationLog() };

it.layer(
	appTestLayers({
		url: "/desk",
		auth: { me: Effect.succeed(adminMe) },
		navigation: broad.navigation,
		readerLog: broad.sent,
	}),
	{ buildPerTest: true }
)("a want searched for by one name alone", (test) => {
	test.effect(
		"shows its offers and the note that came with them, but holds back the grab",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					seededDeskOf(emmaWanted("Emma", "")),
					{}
				);

				yield* play
					.expect(HtmlLocator.role("heading", { level: 3, name: "Emma" }))
					.toExist();
				yield* play
					.expect(Locator.text("Searched by title alone · Wanted "))
					.toExist();
				yield* play
					.expect(Locator.text(PARTIAL))
					.toHaveAttribute("class", "desk-meta is-warn");
				yield* play
					.expect(Locator.attr("id", `missing-${EMMA}`))
					.toHaveText(
						"To grab an offer, add the author with “Correct the title”."
					);
				yield* play.expect(Locator.text("Emma [ENG / EPUB]")).toExist();
				yield* play.expect(grab).toBeDisabled();
				yield* play
					.expect(grab)
					.toHaveAttribute("aria-describedby", `missing-${EMMA}`);
				yield* play
					.expect(HtmlLocator.role("button", { name: "Search again" }))
					.toBeDisabled(false);
			})
	);

	test.effect("opens the correction at the author it lacks", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(
				seededDeskOf(emmaWanted("Emma", "")),
				{}
			);

			yield* play.click(
				HtmlLocator.role("button", { name: "Correct the title" })
			);
			yield* play
				.expect(HtmlLocator.role("form", { name: "Correct the title" }))
				.toExist();
			yield* play
				.expect(Locator.attr("id", `correct-author-${EMMA}`))
				.toHaveValue("");

			assert.deepStrictEqual(issuedIn(play.root.log()), [
				["FocusOnDesk", { id: `correct-author-${EMMA}` }],
			]);
		})
	);

	test.effect("grabs once a correction has named it in full", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(
				seededDeskOf(emmaWanted("Emma", "Jane Austen")),
				{}
			);

			yield* play.expect(Locator.attr("id", `missing-${EMMA}`)).toBeAbsent();
			yield* play.expect(Locator.text("Jane Austen · Wanted ")).toExist();
			yield* play.expect(grab).toBeDisabled(false);
			yield* play.expect(grab).toHaveAttribute("aria-describedby", false);
			yield* play.click(grab);
			yield* TestHost.settle;
			yield* play.expect(Locator.className("toast")).toHaveText("Grabbed Emma");

			assert.deepStrictEqual(issuedIn(play.root.log()), [
				["GrabRelease", { input: { work: EMMA, release: "1_guid" } }],
			]);
			assert.lengthOf(broad.sent.sent, 1);
		})
	);
});

const asking = { sent: readerLog(), navigation: navigationLog() };

it.layer(
	appTestLayers({
		url: "/desk",
		auth: { me: Effect.succeed(adminMe) },
		navigation: asking.navigation,
		readerLog: asking.sent,
	}),
	{ buildPerTest: true }
)("asking for a book by one name alone", (test) => {
	test.effect(
		"refuses a blank search, then searches by the author alone and says so",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(SeededDesk, {});
				const title = HtmlLocator.label("Title");
				const author = HtmlLocator.label("Author");
				const wantIt = HtmlLocator.role("button", { name: "Want it" });

				yield* play
					.expect(Locator.attr("id", "want-hint"))
					.toHaveText(
						"Search by title, author, or both. Fill in both before grabbing an offer."
					);
				yield* play.expect(title).toHaveAttributes({
					"aria-describedby": "want-hint",
					"aria-invalid": false,
					required: false,
				});

				yield* play.type(title, "   ");
				yield* play.click(wantIt);
				yield* play
					.expect(problem)
					.toHaveText("Enter a title, an author, or both.");
				yield* play.expect(title).toHaveAttribute("aria-invalid", "true");
				yield* play.expect(author).toHaveAttribute("aria-invalid", "true");
				assert.lengthOf(asking.sent.sent, 0);

				yield* play.type(author, "  Jane Austen ");
				yield* play.expect(problem).toBeAbsent();
				yield* play.expect(author).toHaveAttribute("aria-invalid", false);
				yield* play.click(wantIt);
				yield* TestHost.settle;
				yield* play.expect(problem).toBeAbsent();
				yield* play.expect(title).toHaveAttribute("aria-invalid", false);
				yield* play.expect(author).toHaveValue("");
				yield* play
					.expect(Locator.className("toast"))
					.toHaveText("Added “Jane Austen” — searching by author alone");

				assert.containSubset(issuedIn(play.root.log()), [
					["FocusOnDesk", { id: "want-title" }],
					["MintWork", { title: "", author: "Jane Austen" }],
					["WantBook", { input: { title: "", author: "Jane Austen" } }],
				]);
				assert.lengthOf(asking.sent.sent, 1);
			})
	);
});

const PIRANESI_EBOOK: Release = {
	id: "1_guid",
	indexer: "An indexer",
	title: "Piranesi [ENG / EPUB]",
	kind: "text",
	bytes: 3_000_000,
	seeders: 12,
	published: "2021-05-05T00:00:00Z",
	page: null,
	link: "https://example.com/piranesi.torrent",
};

const PIRANESI_AUDIOBOOK: Release = {
	...PIRANESI_EBOOK,
	id: "2_guid",
	title: "Piranesi [ENG / M4B]",
	kind: "audio",
	bytes: 300_000_000,
};

const piranesiWanted = (
	change: Partial<WantedBook>
): typeof WantedState.Type => {
	const book = wanted.wants[PIRANESI];

	return book === undefined
		? wanted
		: {
				...wanted,
				wants: {
					[PIRANESI]: {
						...book,
						offers: [PIRANESI_EBOOK, PIRANESI_AUDIOBOOK],
						...change,
					},
				},
			};
};

const formats = { sent: readerLog(), navigation: navigationLog() };

const heading4 = (name: string) =>
	HtmlLocator.role("heading", { level: 4, name });

it.layer(
	appTestLayers({
		url: "/desk",
		auth: { me: Effect.succeed(adminMe) },
		navigation: formats.navigation,
		readerLog: formats.sent,
	}),
	{ buildPerTest: true }
)("a want in a format", (test) => {
	test.effect(
		"with its ebook on the shelf offers only audiobooks, and keeps its title",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					seededDeskOf(piranesiWanted({ format: "both", shelved: ["text"] })),
					{}
				);

				yield* play.expect(Locator.text("Needs audiobook")).toExist();
				yield* play
					.expect(
						Locator.text(
							"Wants the ebook and the audiobook · ebook on the shelf"
						)
					)
					.toExist();
				yield* play.expect(heading4("Audiobook offers")).toExist();
				yield* play.expect(heading4("Ebook offers")).toBeAbsent();
				yield* play.expect(Locator.text("Piranesi [ENG / M4B]")).toExist();
				yield* play.expect(Locator.text("Piranesi [ENG / EPUB]")).toBeAbsent();
				yield* play.expect(Locator.text("1 offer")).toExist();
				yield* play
					.expect(HtmlLocator.role("button", { name: "Correct the title" }))
					.toBeAbsent();
				yield* play
					.expect(HtmlLocator.role("button", { name: "Search again" }))
					.toExist();
			})
	);

	test.effect(
		"once fulfilled shows no offers, and can still change format or withdraw",
		() =>
			Effect.gen(function* () {
				const play = yield* HtmlPlay.make(
					seededDeskOf(piranesiWanted({ format: "text" }), {
						shelf: Option.some({
							works: {
								[PIRANESI]: {
									title: "Piranesi",
									author: "Susanna Clarke",
									shelfmark: Shelfmark.make("Susanna Clarke/Piranesi"),
									text: true,
									audio: false,
									pages: false,
								},
							},
							syncs: {},
							copies: {},
						}),
					}),
					{}
				);

				yield* play.expect(Locator.text("Fulfilled")).toExist();
				yield* play.expect(heading4("Ebook offers")).toBeAbsent();
				yield* play.expect(heading4("Audiobook offers")).toBeAbsent();
				yield* play.expect(grab).toBeAbsent();
				yield* play
					.expect(HtmlLocator.role("button", { name: "Search again" }))
					.toBeAbsent();
				yield* play
					.expect(HtmlLocator.role("button", { name: "Correct the title" }))
					.toBeAbsent();
				yield* play
					.expect(HtmlLocator.role("button", { name: "Withdraw" }))
					.toBeDisabled(false);

				yield* play.click(
					HtmlLocator.role("button", { name: "Change format" })
				);
				yield* play
					.expect(HtmlLocator.role("form", { name: "Change format" }))
					.toExist();
				yield* play
					.expect(Locator.attr("id", `reformat-${PIRANESI}-text`))
					.toBeChecked();
				yield* play.change(Locator.attr("id", `reformat-${PIRANESI}-both`), {
					checked: true,
				});
				yield* play.click(HtmlLocator.role("button", { name: "Save" }));
				yield* TestHost.settle;
				yield* play
					.expect(Locator.className("toast"))
					.toHaveText("Requesting the ebook and the audiobook of Piranesi");

				assert.containSubset(issuedIn(play.root.log()), [
					["FocusOnDesk", { id: `reformat-${PIRANESI}-text` }],
					["SearchAgain", { input: { work: PIRANESI, format: "both" } }],
				]);
			})
	);

	test.effect("is asked for in both by default, or in the one picked", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(SeededDesk, {});
			const both = Locator.attr("id", "want-format-both");
			const audio = Locator.attr("id", "want-format-audio");

			yield* play
				.expect(HtmlLocator.role("group", { name: "Format" }))
				.toExist();
			yield* play.expect(both).toBeChecked();
			yield* play.expect(audio).toBeChecked(false);
			yield* play.type(HtmlLocator.label("Title"), "Piranesi");
			yield* play.change(audio, { checked: true });
			yield* play.expect(audio).toBeChecked();
			yield* play.click(HtmlLocator.role("button", { name: "Want it" }));
			yield* TestHost.settle;
			yield* play
				.expect(Locator.className("toast"))
				.toHaveText("Added “Piranesi” — searching by title alone");
			yield* play.expect(both).toBeChecked();

			assert.containSubset(issuedIn(play.root.log()), [
				["MintWork", { title: "Piranesi", format: "audio" }],
				["WantBook", { input: { title: "Piranesi", format: "audio" } }],
			]);
		})
	);
});
