import { assert, describe, expect, it } from "@effect/vitest";
import { DismissAuthorRelease as DismissAuthorReleaseCommand } from "@prosody/domain/Acquisition/DismissAuthorRelease.command";
import type { DiscoveredWork } from "@prosody/domain/Acquisition/RecordAuthorReleases.command";
import { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import type { WatchedAuthor } from "@prosody/domain/Acquisition/Wanted.view";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import { shelfmarkOf } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { DeskPage } from "../src/Desk.ts";
import {
	DeskPageMessage,
	FocusOnDesk,
	INITIAL_DESK_PAGE,
	MintRelease,
} from "../src/DeskUpdate.ts";
import type { DeskPageModel } from "../src/DeskUpdate.ts";
import { FocusIfLost } from "../src/Dom.ts";
import { HubKey, HubRequest } from "../src/HubContract.ts";
import type { HubShared } from "../src/HubContract.ts";
import { ConfirmAction } from "../src/Model.ts";
import {
	DismissAuthorRelease,
	DismissAuthorReleaseOutcome,
	failureOf,
	UnwatchAuthor,
	UnwatchAuthorOutcome,
	WantBook,
	WantBookOutcome,
} from "../src/Prosody.ts";
import { AppRoute } from "../src/Route.ts";
import { ConfirmBackdrop } from "../src/Ui.ts";
import { OFFLINE_PROBLEM } from "../src/Wants.ts";
import {
	newReleasesOf,
	newReleasesSummaryOf,
	releasedOn,
} from "../src/Watched.ts";
import { hubSharedAs, RECEIPT } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const BANKS = AuthorId.make("ol-OL32312A");

const LECKIE = AuthorId.make("hc-200000");

const NAME = "Iain Banks";

const ALIAS = "Iain M. Banks";

const GAMES = WorkId.make("w-0000000000bb");

const MINTED = WorkId.make("w-0000000000cc");

const discovered = (
	title: string,
	change: Partial<DiscoveredWork> = {}
): DiscoveredWork => ({
	key: `key-${title}`,
	title,
	releaseDate: "2026-03-02",
	year: 2026,
	cover: null,
	series: null,
	timing: "outNow",
	seenAt: 0,
	...change,
});

const watched = (
	name: string,
	works: ReadonlyArray<DiscoveredWork>,
	aliases: ReadonlyArray<string> = []
): WatchedAuthor => ({
	name,
	aliases,
	image: null,
	watchedAt: Date.UTC(2026, 0, 5, 12),
	discovered: works,
});

const banksWith = (works: ReadonlyArray<DiscoveredWork>) =>
	watched(NAME, works, [ALIAS]);

const PLAYER_RELEASE = discovered("The Player of Games");

const ALGEBRAIST_RELEASE = discovered("The Algebraist", {
	releaseDate: "2026-04-01",
	series: { name: "Nebula", position: "2" },
});

const watches = {
	[BANKS]: banksWith([PLAYER_RELEASE, ALGEBRAIST_RELEASE]),
	[LECKIE]: watched("Ann Leckie", [
		discovered("Later Still", {
			releaseDate: null,
			year: 2028,
			timing: "upcoming",
		}),
		discovered("Radiant Star", {
			releaseDate: "2027-05-12",
			year: 2027,
			timing: "upcoming",
		}),
	]),
};

const deskWatching = (
	held: Readonly<Record<string, WatchedAuthor>>
): HubShared =>
	hubSharedAs(adminAda, {
		route: AppRoute.Desk(),
		hasAnswered: true,
		shelf: Option.some({
			works: {
				[GAMES]: {
					title: "The Player of Games",
					author: ALIAS,
					shelfmark: shelfmarkOf(ALIAS, "The Player of Games"),
					text: true,
					audio: false,
					pages: false,
				},
			},
			syncs: {},
			copies: {},
		}),
		wanted: Option.some({ wants: {}, catalogue: {}, grabs: {}, watches: held }),
	});

const atDesk = deskWatching(watches);

const afterAlgebraist = deskWatching({
	...watches,
	[BANKS]: banksWith([PLAYER_RELEASE]),
});

const offline: HubShared = { ...atDesk, isOnline: false };

const onWatching: DeskPageModel = {
	...INITIAL_DESK_PAGE,
	deskUi: { tab: "watching" },
};

const deskStory = (hub = atDesk, model = onWatching) =>
	Effect.map(Story.make(DeskPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]])
	);

const deskScene = (hub = atDesk, model = onWatching) =>
	Effect.map(HtmlScene.make(DeskPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]]).expectMount(ConfirmBackdrop())
	);

const releaseOf = (title: string) => ({ author: BANKS, key: `key-${title}` });

const ALGEBRAIST = releaseOf("The Algebraist");

const PLAYER = releaseOf("The Player of Games");

const reply = { commandId: "s:1", reply: undefined, receipt: RECEIPT };

const toast = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

const button = (name: string) => HtmlLocator.role("button", { name });

const UNWATCH = ConfirmAction.UnwatchAuthor({ author: BANKS, name: NAME });

const wantOf = (
	work: WorkId,
	title: string,
	format: "audio" | "both" | "text"
) => WantBook.make({ input: { work, title, author: NAME, format } });

describe("the new releases of watched authors", () => {
	it("puts what is out first, the newest on top, then what is nearest", () => {
		expect(newReleasesOf(watches).map(({ work }) => work.title)).toStrictEqual([
			"The Algebraist",
			"The Player of Games",
			"Radiant Star",
			"Later Still",
		]);
	});

	it("counts them for the wants, and says nothing of none", () => {
		expect(newReleasesSummaryOf(watches)).toBe(
			"4 new releases from watched authors"
		);
		expect(
			newReleasesSummaryOf({ [BANKS]: watched(NAME, [discovered("One")]) })
		).toBe("1 new release from watched authors");
		expect(newReleasesSummaryOf({ [BANKS]: watched(NAME, []) })).toBe("");
	});

	it("dates them by the day, or by the year when that is all there is", () => {
		expect(releasedOn({ releaseDate: "2027-05-12", year: 2027 })).toBe(
			"12 May 2027"
		);
		expect(releasedOn({ releaseDate: null, year: 2028 })).toBe("2028");
		expect(releasedOn({ releaseDate: "soon", year: null })).toBe("");
	});
});

describe("finding offers for a new release", () => {
	it.effect(
		"wants the book, then dismisses the release, and grabs nothing",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory();

				s.send(DeskPageMessage.ClickedFindRelease({ release: ALGEBRAIST }))
					.expectExact(
						MintRelease.make({ release: ALGEBRAIST, format: "both" })
					)
					.keepPending(MintRelease)
					.send(DeskPageMessage.ClickedFindRelease({ release: ALGEBRAIST }))
					.send(DeskPageMessage.ClickedDismissRelease({ release: ALGEBRAIST }));

				s.resolve(
					MintRelease,
					DeskPageMessage.MintedRelease({
						work: MINTED,
						release: ALGEBRAIST,
						format: "both",
					})
				)
					.expectExact(wantOf(MINTED, "The Algebraist", "both"))
					.resolve(WantBook, WantBookOutcome.Succeeded(reply))
					.sent(HubKey, toast("Added “The Algebraist” — searching for offers"))
					.expectExact(DismissAuthorRelease.make({ input: ALGEBRAIST }))
					.resolve(
						DismissAuthorRelease,
						DismissAuthorReleaseOutcome.Succeeded(reply)
					)
					.expectNone();

				assert.strictEqual(s.model.deskUi.tab, "watching");

				s.shared(HubKey, afterAlgebraist)
					.expectExact(FocusIfLost.make({ selector: "#tab-watching" }))
					.resolve(FocusIfLost, Component.noop);

				assert.deepStrictEqual(s.model.releases, { asked: [], dismissing: [] });
			})
	);

	it.effect(
		"wants the missing edition under the work shelved by an alias",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory();

				s.send(DeskPageMessage.ClickedFindRelease({ release: PLAYER }))
					.expectExact(wantOf(GAMES, "The Player of Games", "audio"))
					.resolve(WantBook, WantBookOutcome.Succeeded(reply))
					.sent(
						HubKey,
						toast("Added “The Player of Games” — searching for the audiobook")
					)
					.expectExact(DismissAuthorRelease.make({ input: PLAYER }))
					.resolve(
						DismissAuthorRelease,
						DismissAuthorReleaseOutcome.Succeeded(reply)
					);
			})
	);

	it.effect("keeps the release when the want was not sent", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(DeskPageMessage.ClickedFindRelease({ release: PLAYER }))
				.resolve(
					WantBook,
					WantBookOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WantBookCommand).Unknown(),
					})
				)
				.sent(HubKey, HubRequest.LostConnection())
				.expectNone();

			assert.deepStrictEqual(s.model.releases, { asked: [], dismissing: [] });
			assert.isTrue(Option.isSome(s.model.desk.problem));
		})
	);

	it.effect("wants nothing if the connection drops while it mints", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(DeskPageMessage.ClickedFindRelease({ release: ALGEBRAIST }))
				.keepPending(MintRelease)
				.shared(HubKey, offline)
				.resolve(
					MintRelease,
					DeskPageMessage.MintedRelease({
						work: MINTED,
						release: ALGEBRAIST,
						format: "both",
					})
				)
				.expectNone();

			assert.deepStrictEqual(s.model.releases, { asked: [], dismissing: [] });
			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some(OFFLINE_PROBLEM)
			);
		})
	);

	it.effect("waits for the shelf, so a held book is never wanted twice", () =>
		Effect.gen(function* () {
			const s = yield* deskStory({
				...atDesk,
				shelf: Option.none(),
				hasAnswered: false,
			});

			s.send(
				DeskPageMessage.ClickedFindRelease({ release: ALGEBRAIST })
			).expectNone();

			assert.deepStrictEqual(s.model.releases.asked, []);
		})
	);
});

describe("dismissing a new release", () => {
	it.effect("sends it once, and frees the button if it fails", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(DeskPageMessage.ClickedDismissRelease({ release: ALGEBRAIST }))
				.expectExact(DismissAuthorRelease.make({ input: ALGEBRAIST }))
				.keepPending(DismissAuthorRelease)
				.send(DeskPageMessage.ClickedDismissRelease({ release: ALGEBRAIST }))
				.resolve(
					DismissAuthorRelease,
					DismissAuthorReleaseOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(DismissAuthorReleaseCommand).Unknown(),
					})
				)
				.sent(HubKey, HubRequest.LostConnection());

			assert.deepStrictEqual(s.model.releases, { asked: [], dismissing: [] });
		})
	);
});

describe("the watched authors on the desk", () => {
	it.effect("asks before it stops watching, and returns to the tab", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(DeskPageMessage.RequestedConfirm({ action: UNWATCH }))
				.expectNone()
				.send(DeskPageMessage.ConfirmedAction())
				.expectExact(
					FocusOnDesk.make({ id: "tab-watching" }),
					UnwatchAuthor.make({ input: { author: BANKS } })
				)
				.sent(HubKey, toast(`Stopped watching ${NAME}`))
				.resolve(FocusOnDesk, Component.noop)
				.resolve(UnwatchAuthor, UnwatchAuthorOutcome.Succeeded(reply));
		})
	);

	it.effect("sends nothing when the connection dropped while it asked", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(offline, {
				...onWatching,
				confirm: Option.some(UNWATCH),
			});

			s.send(DeskPageMessage.ConfirmedAction())
				.expectExact(FocusOnDesk.make({ id: "tab-watching" }))
				.resolve(FocusOnDesk, Component.noop);

			assert.deepStrictEqual(s.current.sent, []);
			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some(OFFLINE_PROBLEM)
			);
		})
	);

	it.effect.each([
		["finds offers", DeskPageMessage.ClickedFindRelease({ release: PLAYER })],
		["dismisses", DeskPageMessage.ClickedDismissRelease({ release: PLAYER })],
	] as const)("%s only while the desk answers", ([, message]) =>
		Effect.gen(function* () {
			const s = yield* deskStory(offline);

			s.send(message).expectNone();

			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some(OFFLINE_PROBLEM)
			);
		})
	);
});

describe("the Watching tab", () => {
	it.effect("is announced from the wants, and opened from there", () =>
		Effect.gen(function* () {
			const s = yield* deskScene(atDesk, INITIAL_DESK_PAGE);

			s.expect(Locator.className("activity-strip"))
				.toHaveText("4 new releases from watched authorsView →")
				.click(button("View new releases"))
				.expectExact(FocusOnDesk.make({ id: "tab-watching" }))
				.resolve(FocusOnDesk, Component.noop)
				.expect(Locator.className("activity-strip"))
				.toBeAbsent()
				.expect(HtmlLocator.role("tab", { name: "Watching (2)" }))
				.toHaveAttributes({
					"aria-selected": "true",
					"aria-controls": "panel-watching",
				});
		})
	);

	it.effect("lists the releases and the authors, each with its moves", () =>
		Effect.gen(function* () {
			const s = yield* deskScene();

			s.expect(HtmlLocator.role("region", { name: "New releases" }))
				.toExist()
				.expect(HtmlLocator.role("region", { name: "Watched authors" }))
				.toExist()
				.expect(Locator.text("Nebula #2 · 1 April 2026"))
				.toExist()
				.expect(Locator.text("Watching since 5 January 2026"))
				.toExist()
				.expect(button("Find audiobook: The Player of Games"))
				.toBeDisabled(false)
				.expect(button("Dismiss: Radiant Star"))
				.toBeDisabled(false)
				.click(button(`Stop watching: ${NAME}`))
				.expect(HtmlLocator.role("heading", { name: `Stop watching ${NAME}?` }))
				.toExist();
		})
	);

	it.effect("can do nothing offline", () =>
		Effect.gen(function* () {
			const s = yield* deskScene(offline);

			s.expect(button("Find offers: The Algebraist"))
				.toBeDisabled()
				.expect(button("Dismiss: The Algebraist"))
				.toBeDisabled()
				.expect(button(`Stop watching: ${NAME}`))
				.toBeDisabled();
		})
	);

	it.effect("says how to watch an author when none is", () =>
		Effect.gen(function* () {
			const s = yield* deskScene(deskWatching({}));

			s.expect(Locator.text("Not watching anyone yet")).toExist();
		})
	);
});
