import { assert, it } from "@effect/vitest";
import type { Release } from "@prosody/domain/Acquisition/Release";
import type { WantedBook } from "@prosody/domain/Acquisition/Wanted.view";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	CatalogueBook,
	CatalogueSearchResult,
} from "@prosody/domain/Library/Catalogue";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option, Predicate, Schema } from "effect";
import { Router } from "effect/ui";
import type { MessageLog } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import { CatalogueRefused } from "../src/CatalogueApi.ts";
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
import type { Me, ShelfState, WantedState } from "../src/Model.ts";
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
	watches: {},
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

const manual = HtmlLocator.role("button", {
	name: "Enter title and author manually",
});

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

			yield* play.click(manual);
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
						author: () => [],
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
	watches: {},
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

				yield* play.expect(title).toBeAbsent();
				yield* play.expect(manual).toHaveAttributes({
					"aria-expanded": "false",
					"aria-controls": "desk-manual-form",
				});
				yield* play.click(manual);
				yield* play.expect(manual).toHaveAttribute("aria-expanded", "true");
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

			yield* play.click(manual);
			yield* play
				.expect(
					Locator.inside(
						HtmlLocator.role("form", { name: "Ask for a book" }),
						HtmlLocator.role("group", { name: "Format" })
					)
				)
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

const catalogued = (
	title: string,
	change: Partial<CatalogueBook> = {}
): CatalogueBook => ({
	key: `key-${title}`,
	title,
	author: "Susanna Clarke",
	authorId: null,
	year: null,
	cover: null,
	series: null,
	asin: null,
	openLibrary: null,
	source: "openLibrary",
	...change,
});

const STRANGE = "Jonathan Strange & Mr Norrell";

const LADIES = "The Ladies of Grace Adieu";

const WOOD = "The Wood at Midwinter";

const clarke: CatalogueSearchResult = {
	query: "clarke",
	source: "openLibrary",
	books: [
		catalogued("Piranesi"),
		catalogued(STRANGE, {
			year: 2004,
			cover: "https://covers.openlibrary.org/b/id/1-M.jpg",
			series: { name: "Strange & Norrell", position: "1" },
		}),
		catalogued(LADIES),
		catalogued(WOOD),
	],
	authors: [
		{
			id: AuthorId.make("ol-OL1A"),
			name: "Susanna Clarke",
			cover: null,
			bookCount: 4,
			topWork: "Piranesi",
			source: "openLibrary",
		},
		{
			id: AuthorId.make("ol-OL2A"),
			name: "SUSANNA CLARKE",
			cover: null,
			bookCount: 1,
			topWork: null,
			source: "openLibrary",
		},
	],
};

const STRANGE_WORK = WorkId.make("w-0000000005aa");

const LADIES_WORK = WorkId.make("w-0000000001ad");

const clarkeShelf: typeof ShelfState.Type = {
	works: {
		[STRANGE_WORK]: {
			title: STRANGE,
			author: "Susanna Clarke",
			shelfmark: Shelfmark.make(`Susanna Clarke/${STRANGE}`),
			text: true,
			audio: false,
			pages: false,
		},
		[LADIES_WORK]: {
			title: LADIES,
			author: "Susanna Clarke",
			shelfmark: Shelfmark.make(`Susanna Clarke/${LADIES}`),
			text: true,
			audio: true,
			pages: false,
		},
	},
	syncs: {},
	copies: {},
};

const searchedFor: Array<string> = [];

const searchBox = Locator.attr("id", "desk-search");

const button = (name: string) => HtmlLocator.role("button", { name });

it.layer(
	appTestLayers({
		url: "/desk",
		auth: { me: Effect.succeed(adminMe) },
		catalogue: {
			search: (query) =>
				Effect.sync(() => {
					searchedFor.push(query);

					return clarke;
				}),
		},
	}),
	{ buildPerTest: true }
)("searching the catalogue from the desk", (test) => {
	test.effect("shows each book with what can be done about it", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(
				seededDeskOf(wanted, { shelf: Option.some(clarkeShelf) }),
				{}
			);

			searchedFor.length = 0;

			yield* play.type(searchBox, "clarke");
			yield* TestHost.settle;

			assert.deepStrictEqual(searchedFor, []);

			yield* play.click(button("Search"));
			yield* TestHost.settle;

			assert.deepStrictEqual(searchedFor, ["clarke"]);

			yield* play
				.expect(Locator.className("desk-results-summary"))
				.toHaveText("4 books and 1 author for “clarke”");
			yield* play.expect(Locator.text("Strange & Norrell #1")).toExist();
			yield* play.expect(Locator.text("Susanna Clarke · 2004")).toExist();
			yield* play.expect(button("View want: Piranesi")).toExist();
			yield* play.expect(button(`Find audiobook: ${STRANGE}`)).toExist();
			yield* play.expect(Locator.text("Ebook on shelf")).toExist();
			yield* play
				.expect(HtmlLocator.role("link", { name: `Open: ${LADIES}` }))
				.toHaveAttribute("href", `/read/${LADIES_WORK}`);

			yield* play.click(button(`Find offers: ${WOOD}`));
			yield* TestHost.settle;
			yield* play
				.expect(Locator.className("toast"))
				.toHaveText(`Added “${WOOD}” — searching for offers`);
			yield* play
				.expect(button(`Adding: ${WOOD}`))
				.toHaveAttribute("aria-disabled", "true");

			yield* play.click(button(`Find audiobook: ${STRANGE}`));
			yield* TestHost.settle;

			assert.containSubset(issuedIn(play.root.log()), [
				["MintWork", { title: WOOD, author: "Susanna Clarke", format: "both" }],
				[
					"WantBook",
					{ input: { title: WOOD, author: "Susanna Clarke", format: "both" } },
				],
				[
					"WantBook",
					{
						input: {
							work: STRANGE_WORK,
							title: STRANGE,
							author: "Susanna Clarke",
							format: "audio",
						},
					},
				],
			]);
		})
	);

	test.effect("links each author to their page, and is then cleared", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(SeededDesk, {});

			yield* play.type(searchBox, "clarke");
			yield* play.click(button("Search"));
			yield* TestHost.settle;
			yield* play
				.expect(Locator.className("chip"))
				.toHaveAttribute("href", "/desk/author/ol-OL1A");
			yield* play.click(button("Clear search"));
			yield* play.expect(searchBox).toHaveValue("");
			yield* play.expect(Locator.className("catalogue-book")).toBeAbsent();
		})
	);

	test.effect("links a want's author to their page", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(SeededDesk, {});

			yield* play
				.expect(HtmlLocator.role("link", { name: "Susanna Clarke" }))
				.toHaveAttribute("href", "/desk/author?name=Susanna+Clarke");
		})
	);

	test.effect("leaves a want's author as words offline", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(
				seededDeskOf(wanted, { isOnline: false }),
				{}
			);

			yield* play
				.expect(
					Locator.inside(
						Locator.tag("li"),
						Locator.and(Locator.className("desk-meta"), Locator.attr("dir"))
					)
				)
				.toHaveText(/^Susanna Clarke, 2020 · Wanted /u);
			yield* play
				.expect(HtmlLocator.role("link", { name: "Susanna Clarke" }))
				.toBeAbsent();
		})
	);

	test.effect("is disabled while the desk cannot be reached", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(
				seededDeskOf(wanted, { isOnline: false }),
				{}
			);

			yield* play.expect(searchBox).toBeDisabled();
			yield* play.expect(button("Search")).toBeDisabled();
			yield* play.expect(manual).toBeDisabled(false);
			yield* play.click(manual);
			yield* play.expect(button("Want it")).toBeDisabled();
		})
	);
});

const refusals = { count: 0 };

it.layer(
	appTestLayers({
		url: "/desk",
		auth: { me: Effect.succeed(adminMe) },
		catalogue: {
			search: () =>
				Effect.suspend(() => {
					refusals.count += 1;

					return refusals.count === 1
						? Effect.fail(
								new CatalogueRefused({
									status: 502,
									reason: "No catalogue answered",
								})
							)
						: Effect.succeed({ ...clarke, books: [], authors: [] });
				}),
		},
	}),
	{ buildPerTest: true }
)("a catalogue that does not answer", (test) => {
	test.effect("says why, and can be asked again", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(SeededDesk, {});

			yield* play.type(searchBox, "clarke");
			yield* play.click(button("Search"));
			yield* TestHost.settle;
			yield* play
				.expect(Locator.inside(problem, Locator.text("No catalogue answered")))
				.toExist();
			yield* play.click(button("Try again"));
			yield* TestHost.settle;
			yield* play.expect(problem).toBeAbsent();
			yield* play
				.expect(Locator.className("desk-results-summary"))
				.toHaveText(
					"No books found for “clarke”. Check the spelling, or enter the title and author manually."
				);

			assert.strictEqual(refusals.count, 2);
		})
	);
});
