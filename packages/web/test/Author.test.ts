import { assert, describe, it } from "@effect/vitest";
import {
	NotWatching,
	UnwatchAuthor as UnwatchAuthorCommand,
} from "@prosody/domain/Acquisition/UnwatchAuthor.command";
import { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import { WatchAuthor as WatchAuthorCommand } from "@prosody/domain/Acquisition/WatchAuthor.command";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type {
	AuthorBibliography,
	AuthorWork,
} from "@prosody/domain/Library/Catalogue";
import { shelfmarkOf } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option } from "effect";
import { Command, Component, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { AuthorPage, AuthorPageMessage } from "../src/Author.ts";
import { INITIAL_AUTHOR_PAGE, MintAuthorWork } from "../src/AuthorUpdate.ts";
import type { AuthorPageModel } from "../src/AuthorUpdate.ts";
import { AuthorProblem, ReadAuthorAgain } from "../src/CatalogueQueries.ts";
import { FocusIfLost, FocusOn, FocusPage } from "../src/Dom.ts";
import { AuthorTarget, HubKey, HubRequest } from "../src/HubContract.ts";
import type { HubShared } from "../src/HubContract.ts";
import { ConfirmAction } from "../src/Model.ts";
import {
	failureOf,
	UnwatchAuthor,
	UnwatchAuthorOutcome,
	WantBook,
	WantBookOutcome,
	WatchAuthor,
	WatchAuthorOutcome,
} from "../src/Prosody.ts";
import { AppRoute, Nav } from "../src/Route.ts";
import { ConfirmBackdrop, HideBrokenCover } from "../src/Ui.ts";
import { hubSharedAs, RECEIPT } from "./Fixtures.ts";
import { adminAda, readerBea } from "./Readers.ts";

const BANKS = AuthorId.make("ol-OL32312A");

const AUTHOR = "Iain M. Banks";

const PHLEBAS = WorkId.make("w-0000000000aa");

const GAMES = WorkId.make("w-0000000000bb");

const MINTED = WorkId.make("w-0000000000cc");

const workOf = (
	title: string,
	change: Partial<AuthorWork> = {}
): AuthorWork => ({
	key: `key-${title}`,
	title,
	year: null,
	releaseDate: null,
	cover: null,
	series: null,
	kind: "book",
	asin: null,
	openLibrary: null,
	...change,
});

const inCulture = (title: string, position: string | null, year: number) =>
	workOf(title, { year, series: { name: "Culture", position } });

const banks: AuthorBibliography = {
	id: BANKS,
	name: AUTHOR,
	aliases: [],
	bio: "He wrote the Culture. ".repeat(20),
	image: "https://covers.openlibrary.org/a/id/1-M.jpg",
	source: "openLibrary",
	series: [
		{
			name: "Culture",
			works: [
				inCulture("Consider Phlebas", "1", 1987),
				inCulture("The Player of Games", "2", 1988),
				inCulture("Use of Weapons", "3", 1990),
			],
		},
	],
	standalone: [workOf("The Algebraist", { year: 2004 })],
	extras: [workOf("The Culture Box Set", { kind: "compilation" })],
};

const shelved = (title: string, audio: boolean) => ({
	title,
	author: AUTHOR,
	shelfmark: shelfmarkOf(AUTHOR, title),
	text: true,
	audio,
	pages: false,
});

const atPage: HubShared = hubSharedAs(adminAda, {
	route: AppRoute.Author({ params: { author: BANKS } }),
	shelf: Option.some({
		works: {
			[PHLEBAS]: shelved("Consider Phlebas", true),
			[GAMES]: shelved("The Player of Games", false),
		},
		syncs: {},
		copies: {},
	}),
	wanted: Option.some({ wants: {}, catalogue: {}, grabs: {}, watches: {} }),
});

const wantingIt = (hub: HubShared, title: string): HubShared => ({
	...hub,
	wanted: Option.some({
		wants: {
			[MINTED]: {
				title,
				author: AUTHOR,
				at: 0,
				state: "searching",
				note: "",
				offers: [],
				grabbed: [],
			},
		},
		catalogue: {},
		grabs: {},
		watches: {},
	}),
});

const BY_ID = AuthorTarget.ById({ id: BANKS });

const BY_NAME = AuthorTarget.ByName({ name: "iain banks" });

const pageStory = (hub = atPage, target: AuthorTarget = BY_ID) =>
	Effect.map(Story.make(AuthorPage, { target }), (s) =>
		s.given(INITIAL_AUTHOR_PAGE, undefined, [[HubKey, hub]])
	);

const pageScene = (
	hub = atPage,
	change: Partial<AuthorPageModel> = {},
	target: AuthorTarget = BY_ID
) =>
	Effect.map(HtmlScene.make(AuthorPage, { target }), (s) =>
		s.given({ ...INITIAL_AUTHOR_PAGE, ...change }, undefined, [[HubKey, hub]])
	);

const bookOf = (title: string) => ({
	key: `key-${title}`,
	title,
	author: AUTHOR,
});

const finding = (title: string) =>
	AuthorPageMessage.ClickedFindOffers({ book: bookOf(title) });

const succeeded = WantBookOutcome.Succeeded({
	commandId: "s:1",
	reply: undefined,
	receipt: RECEIPT,
});

const onDesk = (message: string) =>
	HubRequest.RequestedToast({
		message,
		action: Option.some({ label: "View on desk", href: "/desk" }),
	});

const toast = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

const NOT_SENT = toast("Not sent: the model could not be reached.");

const button = (name: string) => HtmlLocator.role("button", { name });

describe("finding offers on an author's page", () => {
	it.effect("mints a work, wants it and points to the desk", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks).send(
				AuthorPageMessage.PickedAuthorFormat({ format: "text" })
			);
			s.send(finding("The Algebraist")).expectExact(
				MintAuthorWork.make({ book: bookOf("The Algebraist"), format: "text" })
			);

			assert.lengthOf(s.model.asked, 1);

			s.keepPending(MintAuthorWork).send(finding("The Algebraist"));
			s.resolve(
				MintAuthorWork,
				AuthorPageMessage.MintedAuthorWork({
					work: MINTED,
					book: bookOf("The Algebraist"),
					format: "text",
				})
			)
				.expectExact(
					WantBook.make({
						input: {
							work: MINTED,
							title: "The Algebraist",
							author: AUTHOR,
							format: "text",
						},
					})
				)
				.resolve(WantBook, succeeded)
				.sent(
					HubKey,
					onDesk("Added “The Algebraist” — searching for the ebook")
				);

			assert.lengthOf(s.model.asked, 1);
		})
	);

	it.effect("wants the missing edition under the work on the shelf", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks)
				.send(finding("The Player of Games"))
				.expectExact(
					WantBook.make({
						input: {
							work: GAMES,
							title: "The Player of Games",
							author: AUTHOR,
							format: "audio",
						},
					})
				)
				.resolve(WantBook, succeeded)
				.sent(
					HubKey,
					onDesk("Added “The Player of Games” — searching for the audiobook")
				);
		})
	);

	it.effect("forgets what it asked for once the want is on the desk", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks)
				.send(finding("The Player of Games"))
				.resolve(WantBook, succeeded)
				.sent(
					HubKey,
					onDesk("Added “The Player of Games” — searching for the audiobook")
				);

			s.shared(HubKey, { ...atPage, rate: 2 }).expectNone();

			assert.lengthOf(s.model.asked, 1);

			s.shared(HubKey, wantingIt(atPage, "The Player of Games"))
				.expectExact(
					FocusIfLost.make({
						selector: '[id="author-work-key-The Player of Games"]',
					})
				)
				.resolve(FocusIfLost, Component.noop);

			assert.deepStrictEqual(s.model.asked, []);
		})
	);

	it.effect("frees the button when the want was not sent", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks)
				.send(finding("The Player of Games"))
				.resolve(
					WantBook,
					WantBookOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WantBookCommand).Unknown(),
					})
				)
				.sent(HubKey, NOT_SENT)
				.sent(HubKey, HubRequest.LostConnection());

			assert.deepStrictEqual(s.model.asked, []);
		})
	);

	it.effect.each([
		["before the wants have opened", { ...atPage, wanted: Option.none() }, 0],
		[
			"before the shelf has answered",
			{ ...atPage, shelf: Option.none(), hasAnswered: false },
			0,
		],
		[
			"on an empty shelf that has answered",
			{ ...atPage, shelf: Option.none(), hasAnswered: true },
			1,
		],
		["for a book already wanted", wantingIt(atPage, "The Algebraist"), 0],
	] as const)("knows what to do %s", ([, hub, asked]) =>
		Effect.gen(function* () {
			const s = yield* pageStory(hub);

			s.loaded("bibliography", banks).send(finding("The Algebraist"));

			assert.lengthOf(s.model.asked, asked);

			if (asked === 0) {
				s.expectNone();
			} else {
				s.resolve(
					MintAuthorWork,
					AuthorPageMessage.MintedAuthorWork({
						work: MINTED,
						book: bookOf("The Algebraist"),
						format: "both",
					})
				)
					.resolve(WantBook, succeeded)
					.sent(
						HubKey,
						onDesk("Added “The Algebraist” — searching for offers")
					);
			}
		})
	);

	it.effect("sends nothing offline, and says so", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks)
				.shared(HubKey, { ...atPage, isOnline: false })
				.send(finding("The Algebraist"))
				.sent(HubKey, toast("Can't reach the desk, so nothing was sent."))
				.expectNone();
		})
	);
});

describe("an author looked up by name", () => {
	it.effect("settles on the address of the author that was found", () =>
		Effect.gen(function* () {
			const s = yield* pageStory(atPage, BY_NAME);

			assert.deepStrictEqual(
				s.queryInfo.flatMap(({ args }) => (args === undefined ? [] : [args])),
				[{ name: "iain banks" }]
			);

			s.loaded("named", banks)
				.expectExact(
					Nav.Author.replace({ params: { author: BANKS } }).pipe(Command.asNoop)
				)
				.resolve(Router.Replace, "navigated");
		})
	);
});

describe("an author's page", () => {
	it.effect("groups the books, each with what can be done about it", () =>
		Effect.gen(function* () {
			const s = yield* pageScene(wantingIt(atPage, "Use of Weapons"));

			s.loaded("bibliography", banks)
				.expectMount(HideBrokenCover())
				.expectMount(ConfirmBackdrop())
				.expect(HtmlLocator.role("heading", { name: AUTHOR, level: 1 }))
				.toExist()
				.expect(HtmlLocator.role("region", { name: "Culture" }))
				.toExist()
				.expect(HtmlLocator.role("region", { name: "Standalone" }))
				.toExist()
				.expect(Locator.text("#1 · 1987"))
				.toExist()
				.expect(Locator.text("On shelf"))
				.toExist()
				.expect(HtmlLocator.role("link", { name: "Open: Consider Phlebas" }))
				.toHaveAttributes({ href: `/read/${PHLEBAS}` })
				.expect(Locator.text("Ebook on shelf"))
				.toExist()
				.expect(button("Find audiobook: The Player of Games"))
				.toBeDisabled(false)
				.expect(Locator.text("Wanted"))
				.toExist()
				.expect(button("Find offers: The Algebraist"))
				.toBeDisabled(false)
				.expect(Locator.text("The Culture Box Set"))
				.toBeAbsent()
				.expect(button("Compilations & extras (1)"))
				.toHaveAttributes({
					"aria-expanded": "false",
					"aria-controls": "author-extras",
				});
		})
	);

	it.effect("opens the extras and the whole biography", () =>
		Effect.gen(function* () {
			const s = yield* pageScene();

			s.loaded("bibliography", banks)
				.expectMount(HideBrokenCover())
				.expectMount(ConfirmBackdrop())
				.expect(button("Show more"))
				.toHaveAttributes({ "aria-expanded": "false" })
				.click(button("Show more"))
				.expect(button("Show less"))
				.toHaveAttributes({ "aria-expanded": "true" })
				.click(button("Compilations & extras (1)"))
				.expect(button("Compilations & extras (1)"))
				.toHaveAttributes({ "aria-expanded": "true" })
				.expect(button("Find offers: The Culture Box Set"))
				.toBeDisabled(false);
		})
	);

	it.effect("marks a book being added", () =>
		Effect.gen(function* () {
			const s = yield* pageScene(atPage, { asked: [bookOf("The Algebraist")] });

			s.loaded("bibliography", banks)
				.expectMount(HideBrokenCover())
				.expectMount(ConfirmBackdrop())
				.expect(button("Adding: The Algebraist"))
				.toHaveAttributes({ "aria-disabled": "true" });
		})
	);

	it.effect("asks for nothing offline and looks up when back online", () =>
		Effect.gen(function* () {
			const s = yield* pageScene({ ...atPage, isOnline: false });

			assert.isTrue(s.queryInfo.every(({ args }) => args === undefined));

			s.expect(Locator.className("banner-warn"))
				.toHaveText("Offline — connect to find offers.")
				.expect(Locator.text("Connect to look up this author."))
				.toExist()
				.shared(HubKey, atPage);

			assert.isTrue(s.queryInfo.some(({ args }) => args !== undefined));

			s.loaded("bibliography", banks)
				.expectMount(HideBrokenCover())
				.expectMount(ConfirmBackdrop())
				.shared(HubKey, { ...atPage, isOnline: false })
				.expect(button("Find offers: The Algebraist"))
				.toBeDisabled();
		})
	);

	it.effect("matches a shelved book kept under an author's alias", () =>
		Effect.gen(function* () {
			const s = yield* pageScene();

			const aliased: AuthorBibliography = {
				...banks,
				name: "Iain Banks",
				aliases: [AUTHOR],
			};

			s.loaded("bibliography", aliased)
				.expectMount(HideBrokenCover())
				.expectMount(ConfirmBackdrop())
				.expect(button("Find audiobook: The Player of Games"))
				.toExist()
				.click(button("Find audiobook: The Player of Games"))
				.expectExact(
					WantBook.make({
						input: {
							work: GAMES,
							title: "The Player of Games",
							author: "Iain Banks",
							format: "audio",
						},
					})
				)
				.resolve(WantBook, succeeded)
				.sent(
					HubKey,
					onDesk("Added “The Player of Games” — searching for the audiobook")
				);
		})
	);

	it.effect("cancels a pending mint if the connection drops in between", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();
			const book = bookOf("The Algebraist");

			s.loaded("bibliography", banks)
				.send(AuthorPageMessage.ClickedFindOffers({ book }))
				.expectExact(MintAuthorWork.make({ book, format: "both" }))
				.keepPending(MintAuthorWork)
				.shared(HubKey, { ...atPage, isOnline: false })
				.resolve(
					MintAuthorWork,
					AuthorPageMessage.MintedAuthorWork({
						work: MINTED,
						book,
						format: "both",
					})
				)
				.expectNone()
				.sent(HubKey, toast("Can't reach the desk, so nothing was sent."));

			assert.deepStrictEqual(s.model.asked, []);
		})
	);

	it.effect("is for admins, and asks nothing for a reader", () =>
		Effect.gen(function* () {
			const s = yield* pageScene(hubSharedAs(readerBea));

			s.expect(Locator.text("The desk is for admins")).toExist();

			assert.isTrue(s.queryInfo.every(({ args }) => args === undefined));
		})
	);

	it.effect("says when there is no such author, and leads to the desk", () =>
		Effect.gen(function* () {
			const s = yield* pageScene(atPage, {}, BY_NAME);

			s.loadFailed("named", AuthorProblem.Missing())
				.expect(
					HtmlLocator.role("heading", { name: "Author not found", level: 1 })
				)
				.toExist()
				.expect(HtmlLocator.role("link", { name: "Go to the desk" }))
				.toHaveAttributes({ href: "/desk" });
		})
	);

	it.effect("says why it could not be read, and can be asked again", () =>
		Effect.gen(function* () {
			const s = yield* pageScene();

			s.loadFailed(
				"bibliography",
				AuthorProblem.Failed({ reason: "No answer" })
			)
				.expect(HtmlLocator.role("alert"))
				.toHaveText("No answerTry again")
				.click(button("Try again"))
				.expectExact(ReadAuthorAgain.make({ target: BY_ID }), FocusPage.make())
				.resolve(ReadAuthorAgain, Component.noop)
				.resolve(FocusPage, Component.noop);
		})
	);
});

const watchingIt: HubShared = {
	...atPage,
	wanted: Option.some({
		wants: {},
		catalogue: {},
		grabs: {},
		watches: {
			[BANKS]: {
				name: AUTHOR,
				aliases: [],
				image: banks.image,
				watchedAt: 0,
				discovered: [],
			},
		},
	}),
};

const reply = { commandId: "s:1", reply: undefined, receipt: RECEIPT };

const UNWATCH = ConfirmAction.UnwatchAuthor({ author: BANKS, name: AUTHOR });

const watchButton = Locator.attr("id", "watch-author-btn");

describe("watching an author", () => {
	it.effect("sends what is already listed, so only later books are new", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks)
				.send(AuthorPageMessage.ClickedWatch())
				.expectExact(
					WatchAuthor.make({
						input: {
							author: BANKS,
							name: AUTHOR,
							aliases: [],
							image: banks.image,
							knownKeys: [
								"key-Consider Phlebas",
								"key-The Player of Games",
								"key-Use of Weapons",
								"key-The Algebraist",
								"key-The Culture Box Set",
							],
							knownTitles: [
								"consider phlebas",
								"the player of games",
								"use of weapons",
								"the algebraist",
								"the culture box set",
							],
						},
					})
				)
				.keepPending(WatchAuthor)
				.send(AuthorPageMessage.ClickedWatch());

			s.resolve(WatchAuthor, WatchAuthorOutcome.Succeeded(reply)).sent(
				HubKey,
				toast(`Watching ${AUTHOR} for new releases`)
			);

			assert.isTrue(Option.isSome(s.model.watching));

			s.shared(HubKey, watchingIt).expectNone();

			assert.isTrue(Option.isNone(s.model.watching));
		})
	);

	it.effect("asks before it stops, and returns to the button", () =>
		Effect.gen(function* () {
			const s = yield* pageStory(watchingIt);

			s.loaded("bibliography", banks)
				.send(AuthorPageMessage.ClickedStopWatching())
				.expectNone();

			assert.deepStrictEqual(s.model.confirm, Option.some(UNWATCH));

			s.send(AuthorPageMessage.CancelledConfirm())
				.expectExact(FocusOn.make({ id: "watch-author-btn" }))
				.resolve(FocusOn, Component.noop);

			assert.isTrue(Option.isNone(s.model.confirm));

			s.send(AuthorPageMessage.ClickedStopWatching())
				.send(AuthorPageMessage.ConfirmedAction())
				.expectExact(
					FocusOn.make({ id: "watch-author-btn" }),
					UnwatchAuthor.make({ input: { author: BANKS } })
				)
				.resolve(FocusOn, Component.noop)
				.resolve(UnwatchAuthor, UnwatchAuthorOutcome.Succeeded(reply))
				.sent(HubKey, toast(`Stopped watching ${AUTHOR}`))
				.shared(HubKey, atPage)
				.expectNone();

			assert.isTrue(Option.isNone(s.model.watching));
		})
	);

	it.effect("sends nothing when the connection dropped while it asked", () =>
		Effect.gen(function* () {
			const s = yield* pageStory(watchingIt);

			s.loaded("bibliography", banks)
				.send(AuthorPageMessage.ClickedStopWatching())
				.shared(HubKey, { ...watchingIt, isOnline: false })
				.send(AuthorPageMessage.ConfirmedAction())
				.expectExact(FocusOn.make({ id: "watch-author-btn" }))
				.sent(HubKey, toast("Can't reach the desk, so nothing was sent."))
				.resolve(FocusOn, Component.noop);

			assert.isTrue(Option.isNone(s.model.confirm));
			assert.isTrue(Option.isNone(s.model.watching));
		})
	);

	it.effect("sends nothing offline, and says so", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks)
				.shared(HubKey, { ...atPage, isOnline: false })
				.send(AuthorPageMessage.ClickedWatch())
				.sent(HubKey, toast("Can't reach the desk, so nothing was sent."))
				.expectNone();
		})
	);

	it.effect("frees the button when the watch was not sent", () =>
		Effect.gen(function* () {
			const s = yield* pageStory();

			s.loaded("bibliography", banks)
				.send(AuthorPageMessage.ClickedWatch())
				.resolve(
					WatchAuthor,
					WatchAuthorOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WatchAuthorCommand).Unknown(),
					})
				)
				.sent(HubKey, NOT_SENT)
				.sent(HubKey, HubRequest.LostConnection());

			assert.isTrue(Option.isNone(s.model.watching));
		})
	);

	it.effect("says nothing when another admin stopped watching first", () =>
		Effect.gen(function* () {
			const s = yield* pageStory(watchingIt);

			s.loaded("bibliography", banks)
				.send(AuthorPageMessage.ClickedStopWatching())
				.send(AuthorPageMessage.ConfirmedAction())
				.resolve(FocusOn, Component.noop)
				.resolve(
					UnwatchAuthor,
					UnwatchAuthorOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(UnwatchAuthorCommand).Rejected({
							rejection: new NotWatching(),
						}),
					})
				)
				.expectNone();

			assert.deepStrictEqual(s.current.sent, []);
			assert.isTrue(Option.isNone(s.model.watching));
		})
	);

	it.effect("is a button that says whether they are watched", () =>
		Effect.gen(function* () {
			const s = yield* pageScene();

			s.loaded("bibliography", banks)
				.expectMount(HideBrokenCover())
				.expectMount(ConfirmBackdrop())
				.expect(watchButton)
				.toHaveText("Watch author")
				.expect(watchButton)
				.toBeDisabled(false)
				.shared(HubKey, { ...atPage, isOnline: false })
				.expect(watchButton)
				.toBeDisabled()
				.shared(HubKey, { ...atPage, shelf: Option.none(), hasAnswered: false })
				.expect(watchButton)
				.toBeDisabled()
				.shared(HubKey, watchingIt)
				.expect(watchButton)
				.toHaveText("Watching")
				.click(watchButton)
				.expect(
					HtmlLocator.role("heading", { name: `Stop watching ${AUTHOR}?` })
				)
				.toExist();
		})
	);

	it.effect("is marked busy until the desk has answered", () =>
		Effect.gen(function* () {
			const s = yield* pageScene(atPage, {
				watching: Option.some({ author: BANKS, name: AUTHOR, isWatched: true }),
			});

			s.loaded("bibliography", banks)
				.expectMount(HideBrokenCover())
				.expectMount(ConfirmBackdrop())
				.expect(watchButton)
				.toHaveAttributes({ "aria-disabled": "true" })
				.click(watchButton)
				.expectNone();
		})
	);
});
