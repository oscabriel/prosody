import { assert, describe, expect, it } from "@effect/vitest";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { OBLIGATION } from "@prosody/domain/Acquisition/ReleasePayload.command";
import type { GrabbedRelease } from "@prosody/domain/Acquisition/Wanted.view";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { DeskPage, DeskPageMessage } from "../src/Desk.ts";
import { FocusOnDesk, INITIAL_DESK_PAGE, MintWork } from "../src/DeskUpdate.ts";
import type { DeskPageModel } from "../src/DeskUpdate.ts";
import {
	activityOf,
	groupsOf,
	isReleasable,
	seedingOf,
} from "../src/Grabbed.ts";
import { HubKey, HubRequest } from "../src/HubContract.ts";
import type { HubShared } from "../src/HubContract.ts";
import { ConfirmAction } from "../src/Model.ts";
import {
	AbandonGrab,
	AbandonGrabOutcome,
	GrabRelease,
	GrabReleaseOutcome,
	ReleasePayload,
	ReleasePayloadOutcome,
	ResumeGrab,
	ResumeGrabOutcome,
	SearchAgain,
	SearchAgainOutcome,
	WantBook,
	WantBookOutcome,
	WithdrawWant,
	WithdrawWantOutcome,
} from "../src/Prosody.ts";
import { AppRoute } from "../src/Route.ts";
import { OFFLINE_PROBLEM } from "../src/Wants.ts";
import { hubSharedAs, RECEIPT } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const PIRANESI = WorkId.make("w-0123456789ab");

const grabOf = (n: number) => GrabId.make(`${PIRANESI}.${n}`);

const grabbed = (change: Partial<GrabbedRelease>): GrabbedRelease => ({
	work: PIRANESI,
	title: "Piranesi",
	author: "Susanna Clarke",
	release: {
		id: "1_guid",
		indexer: "An indexer",
		title: "Piranesi [ENG / EPUB]",
		kind: "text",
		bytes: 3_000_000,
		seeders: 12,
		published: "2021-05-05T00:00:00Z",
		page: null,
		link: null,
	},
	state: "arrived",
	percent: 100,
	note: "",
	seeded: 0,
	arrived: 0,
	shelf: null,
	...change,
});

const onTheShelf = {
	work: PIRANESI,
	shelfmark: Shelfmark.make("Susanna Clarke/Piranesi"),
};

const grabs = {
	[grabOf(1)]: grabbed({ state: "downloading", percent: 64, arrived: null }),
	[grabOf(2)]: grabbed({ state: "stalled", percent: 18, arrived: null }),
	[grabOf(3)]: grabbed({ seeded: 48, note: "It has no .epub file" }),
	[grabOf(4)]: grabbed({ seeded: 1 }),
	[grabOf(5)]: grabbed({ seeded: OBLIGATION.hours, shelf: onTheShelf }),
	[grabOf(6)]: grabbed({ seeded: 36, shelf: onTheShelf }),
};

const atDesk: HubShared = hubSharedAs(adminAda, {
	route: AppRoute.Desk(),
	wanted: Option.some({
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
		grabs,
		watches: {},
	}),
});

const offline: HubShared = { ...atDesk, isOnline: false };

const succeeded = { commandId: "s:1", reply: undefined, receipt: RECEIPT };

const toast = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

const deskStory = (model: DeskPageModel = INITIAL_DESK_PAGE, hub = atDesk) =>
	Effect.map(Story.make(DeskPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]])
	);

const asking = (action: ConfirmAction): DeskPageModel => ({
	...INITIAL_DESK_PAGE,
	confirm: Option.some(action),
});

const WITHDRAW = ConfirmAction.Withdraw({ work: PIRANESI, title: "Piranesi" });

const ABANDON = ConfirmAction.Abandon({ grab: grabOf(1), title: "Piranesi" });

const RELEASE = ConfirmAction.Release({ grab: grabOf(5), title: "Piranesi" });

describe("the desk's two lists", () => {
	it.effect("opens on what is wanted, and turns to the grabs", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			assert.strictEqual(s.model.deskUi.tab, "wants");

			s.send(DeskPageMessage.SelectedDeskTab({ tab: "grabs" })).expectNone();

			assert.strictEqual(s.model.deskUi.tab, "grabs");

			s.send(DeskPageMessage.ClickedViewGrabs()).expectExact(
				FocusOnDesk.make({ id: "tab-grabs" })
			);

			s.resolve(FocusOnDesk, Component.noop);
		})
	);

	it.effect(
		"turns back to the wants when a book is asked for, and says so",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory({
					...INITIAL_DESK_PAGE,
					deskUi: { tab: "grabs" },
					desk: {
						...INITIAL_DESK_PAGE.desk,
						title: "The Odyssey",
						author: "Homer",
					},
				});

				s.send(DeskPageMessage.SubmittedWant())
					.sent(HubKey, toast("Added “The Odyssey” — searching for offers"))
					.expectExact(
						MintWork.make({
							title: "The Odyssey",
							author: "Homer",
							format: "both",
						})
					);

				assert.strictEqual(s.model.deskUi.tab, "wants");

				s.resolve(
					MintWork,
					DeskPageMessage.MintedWork({
						work: "w-000000000001",
						title: "The Odyssey",
						author: "Homer",
						format: "both",
					})
				).resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
			})
	);

	it.effect("stays on the grabs when the book could not be asked for", () =>
		Effect.gen(function* () {
			const s = yield* deskStory({
				...INITIAL_DESK_PAGE,
				deskUi: { tab: "grabs" },
			});

			s.send(DeskPageMessage.SubmittedWant()).expectExact(
				FocusOnDesk.make({ id: "want-title" })
			);

			assert.strictEqual(s.model.deskUi.tab, "grabs");
			assert.deepStrictEqual(s.current.sent, []);

			s.resolve(FocusOnDesk, Component.noop);
		})
	);
});

describe("the grabs on the desk", () => {
	it("puts those still at work above those shelved and seeding", () => {
		const { active, shelved } = groupsOf(grabs);

		expect(active.map(([grab]) => grab)).toStrictEqual([
			grabOf(5),
			grabOf(4),
			grabOf(3),
			grabOf(2),
			grabOf(1),
		]);
		expect(shelved.map(([grab]) => grab)).toStrictEqual([grabOf(6)]);
	});

	it("counts the downloads, the stalls and the payloads ready to release", () => {
		expect(activityOf(grabs)).toBe(
			"1 downloading · 1 stalled · 1 ready to release"
		);
		expect(activityOf({ [grabOf(4)]: grabbed({ seeded: 1 }) })).toBe("");
		expect(activityOf({})).toBe("");
	});

	it("can release a payload once its obligation is met", () => {
		expect(isReleasable(grabbed({ seeded: OBLIGATION.hours - 1 }))).toBeFalsy();
		expect(isReleasable(grabbed({ seeded: OBLIGATION.hours }))).toBeTruthy();
		expect(
			isReleasable(grabbed({ state: "downloading", seeded: OBLIGATION.hours }))
		).toBeFalsy();
	});

	it("takes the hours and the days of the obligation from the model", () => {
		const day = 24 * 60 * 60 * 1000;
		const arrived = Date.UTC(2026, 0, 1, 12);

		const owedBy = new Date(arrived + OBLIGATION.days * day).toLocaleDateString(
			"en-GB",
			{ day: "numeric", month: "long" }
		);

		expect(seedingOf(48, arrived)).toBe(
			`Seeded 48 of ${OBLIGATION.hours} hours, owed by ${owedBy}.`
		);
		expect(seedingOf(OBLIGATION.hours + 8, arrived)).toBe(
			`Seeded ${OBLIGATION.hours} of ${OBLIGATION.hours} hours. Check your tracker before releasing it.`
		);
	});
});

describe("what the desk asks before it acts", () => {
	it.effect("asks before withdrawing a want, and withdraws on yes", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.RequestedConfirm({ action: WITHDRAW })
			).expectNone();

			assert.deepStrictEqual(s.model.confirm, Option.some(WITHDRAW));

			s.send(DeskPageMessage.ConfirmedAction())
				.expectExact(
					FocusOnDesk.make({ id: "tab-wants" }),
					WithdrawWant.make({ input: { work: PIRANESI } })
				)
				.sent(HubKey, toast("Withdrew want"));

			assert.isTrue(Option.isNone(s.model.confirm));

			s.resolve(FocusOnDesk, Component.noop).resolve(
				WithdrawWant,
				WithdrawWantOutcome.Succeeded(succeeded)
			);
		})
	);

	it.effect("sends nothing when the connection dropped while it asked", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(asking(WITHDRAW), offline);

			s.send(DeskPageMessage.ConfirmedAction()).expectExact(
				FocusOnDesk.make({ id: "tab-wants" })
			);

			assert.deepStrictEqual(s.current.sent, []);
			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some(OFFLINE_PROBLEM)
			);
			assert.strictEqual(
				OFFLINE_PROBLEM,
				"Can't reach the desk, so nothing was sent."
			);

			s.resolve(FocusOnDesk, Component.noop);
		})
	);

	it.effect.each([
		["searches again", DeskPageMessage.ClickedSearchAgain({ work: PIRANESI })],
		["grabs", DeskPageMessage.ClickedGrab({ work: PIRANESI, release: "r-1" })],
		[
			"resumes",
			DeskPageMessage.ClickedGrabMove({ grab: grabOf(1), move: "resume" }),
		],
	] as const)("%s only while the desk answers", ([, message]) =>
		Effect.gen(function* () {
			const s = yield* deskStory(INITIAL_DESK_PAGE, offline);

			s.send(message).expectNone();

			assert.deepStrictEqual(s.current.sent, []);
			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some(OFFLINE_PROBLEM)
			);
		})
	);

	it.effect("sends nothing when the answer is no", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(asking(ABANDON));

			s.send(DeskPageMessage.CancelledConfirm()).expectNone();

			assert.isTrue(Option.isNone(s.model.confirm));
		})
	);

	it.effect("asks before abandoning a grab", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(asking(ABANDON));

			s.send(DeskPageMessage.ConfirmedAction())
				.expectExact(
					FocusOnDesk.make({ id: "tab-wants" }),
					AbandonGrab.make({ input: { grab: grabOf(1) } })
				)
				.sent(HubKey, toast("Abandoned grab"))
				.resolve(FocusOnDesk, Component.noop)
				.resolve(AbandonGrab, AbandonGrabOutcome.Succeeded(succeeded));
		})
	);

	it.effect("asks before releasing a payload, and goes back to the grabs", () =>
		Effect.gen(function* () {
			const s = yield* deskStory({
				...asking(RELEASE),
				deskUi: { tab: "grabs" },
			});

			s.send(DeskPageMessage.ConfirmedAction())
				.expectExact(
					FocusOnDesk.make({ id: "tab-grabs" }),
					ReleasePayload.make({ input: { grab: grabOf(5) } })
				)
				.sent(HubKey, toast("Released payload"))
				.resolve(FocusOnDesk, Component.noop)
				.resolve(ReleasePayload, ReleasePayloadOutcome.Succeeded(succeeded));
		})
	);
});

describe("what the desk says it did", () => {
	it.effect("names the book it searches for again", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(DeskPageMessage.ClickedSearchAgain({ work: PIRANESI }))
				.expectExact(SearchAgain)
				.sent(HubKey, toast("Searching again for Piranesi"))
				.resolve(SearchAgain, SearchAgainOutcome.Succeeded(succeeded));
		})
	);

	it.effect("names the book it grabs and the grab it resumes", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(DeskPageMessage.ClickedGrab({ work: PIRANESI, release: "1_guid" }))
				.sent(HubKey, toast("Grabbed Piranesi"))
				.resolve(GrabRelease, GrabReleaseOutcome.Succeeded(succeeded))
				.send(
					DeskPageMessage.ClickedGrabMove({ grab: grabOf(2), move: "resume" })
				)
				.sent(HubKey, toast("Resumed Piranesi"))
				.resolve(ResumeGrab, ResumeGrabOutcome.Succeeded(succeeded));
		})
	);
});

describe("leaving a correction", () => {
	it.effect(
		"goes to the title when it opens, and back to its button when put by",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory();

				s.send(DeskPageMessage.ClickedCorrect({ work: PIRANESI }))
					.expectExact(FocusOnDesk.make({ id: `correct-title-${PIRANESI}` }))
					.resolve(FocusOnDesk, Component.noop)
					.send(DeskPageMessage.ClickedCancelCorrection())
					.expectExact(FocusOnDesk.make({ id: `correct-${PIRANESI}` }));

				assert.deepStrictEqual(s.model.desk.correcting, Option.none());

				s.resolve(FocusOnDesk, Component.noop);
			})
	);
});
