import { assert, describe, expect, it } from "@effect/vitest";
import {
	ReleasePayload as ReleasePayloadCommand,
	StillObligated,
} from "@prosody/domain/Acquisition/ReleasePayload.command";
import { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import {
	CorrectTitle as CorrectTitleCommand,
	OnTheShelf,
} from "@prosody/domain/Library/CorrectTitle.command";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { DeskPage, DeskPageMessage } from "../src/Desk.ts";
import { FocusOnDesk, INITIAL_DESK_PAGE, MintWork } from "../src/DeskUpdate.ts";
import type { DeskPageModel } from "../src/DeskUpdate.ts";
import { hubUpdate } from "../src/Hub.ts";
import { HubKey, HubMessage, HubRequest } from "../src/HubContract.ts";
import type { HubShared } from "../src/HubContract.ts";
import { ConfirmAction } from "../src/Model.ts";
import type { WantedState } from "../src/Model.ts";
import {
	CorrectTitle,
	CorrectTitleOutcome,
	failureOf,
	GrabRelease,
	GrabReleaseOutcome,
	ReleasePayload,
	ReleasePayloadOutcome,
	WantBook,
	WantBookOutcome,
	WithdrawWant,
	WithdrawWantOutcome,
} from "../src/Prosody.ts";
import { AppRoute } from "../src/Route.ts";
import { refusalOf } from "../src/Wants.ts";
import { hubModelAs, hubSharedAs, RECEIPT } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const HAIL_MARY = WorkId.make("w-0123456789ab");

const wanted: typeof WantedState.Type = {
	wants: {
		[HAIL_MARY]: {
			title: "project hail mary",
			author: "weir",
			at: 0,
			state: "offered",
			note: "",
			offers: [],
			grabbed: [],
		},
	},
	catalogue: {
		[HAIL_MARY]: {
			title: "Project Hail Mary",
			author: "Andy Weir",
			description: { year: 2021, openLibrary: null, recording: null },
		},
	},
	grabs: {},
};

const atDesk: HubShared = hubSharedAs(adminAda, {
	route: AppRoute.Desk(),
	wanted: Option.some(wanted),
});

const offline: HubShared = { ...atDesk, isOnline: false };

const filled = (title: string, author: string): DeskPageModel => ({
	...INITIAL_DESK_PAGE,
	desk: { ...INITIAL_DESK_PAGE.desk, title, author },
});

const deskStory = (model: DeskPageModel = INITIAL_DESK_PAGE, hub = atDesk) =>
	Effect.map(Story.make(DeskPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]])
	);

const succeeded = { commandId: "s:1", reply: undefined, receipt: RECEIPT };

const toast = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

describe("wanting a book at the desk", () => {
	it.effect("makes the book a work id, and empties the form", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(filled(" Project Hail Mary ", "Andy Weir"));

			s.send(DeskPageMessage.SubmittedWant())
				.expectExact(
					MintWork.make({ title: "Project Hail Mary", author: "Andy Weir" })
				)
				.sent(
					HubKey,
					toast("Added “Project Hail Mary” — searching for offers")
				);

			assert.deepStrictEqual(s.model.desk, INITIAL_DESK_PAGE.desk);

			s.resolve(
				MintWork,
				DeskPageMessage.MintedWork({
					work: HAIL_MARY,
					title: "Project Hail Mary",
					author: "Andy Weir",
				})
			).resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
		})
	);

	it.effect("asks for both a title and an author", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(filled("Project Hail Mary", "  "));

			s.send(DeskPageMessage.SubmittedWant()).expectNone();

			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some("Give both a title and an author.")
			);
		})
	);

	it.effect("keeps the book in the form while the desk can't be reached", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(
				filled("Project Hail Mary", "Andy Weir"),
				offline
			);

			s.send(DeskPageMessage.SubmittedWant()).expectNone();

			assert.strictEqual(s.model.desk.title, "Project Hail Mary");
			assert.isTrue(Option.isSome(s.model.desk.problem));
		})
	);

	it.effect("sends the want under its new work id", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.MintedWork({
					work: HAIL_MARY,
					title: "Project Hail Mary",
					author: "Andy Weir",
				})
			).expectExact(
				WantBook.make({
					input: {
						work: HAIL_MARY,
						title: "Project Hail Mary",
						author: "Andy Weir",
					},
				})
			);

			s.resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
		})
	);

	it.effect("says so when the want is lost, and goes offline", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.ReceivedDeskOutcome({
					outcome: WantBookOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WantBookCommand).Unknown(),
					}),
				})
			).sent(HubKey, HubRequest.LostConnection());

			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some("Not sent: the model could not be reached.")
			);

			const hub = hubUpdate(
				hubModelAs(adminAda),
				HubMessage.LostConnection(),
				[]
			);

			assert.isFalse(hub.model.isOnline);
		})
	);

	it.effect("puts by what went wrong once something else is sent", () =>
		Effect.gen(function* () {
			const s = yield* deskStory({
				...INITIAL_DESK_PAGE,
				desk: {
					...INITIAL_DESK_PAGE.desk,
					problem: Option.some("Not sent: the model could not be reached."),
				},
				confirm: Option.some(
					ConfirmAction.Withdraw({
						work: HAIL_MARY,
						title: "Project Hail Mary",
					})
				),
			});

			s.send(DeskPageMessage.ConfirmedAction())
				.expectExact(
					FocusOnDesk.make({ id: "tab-wants" }),
					WithdrawWant.make({ input: { work: HAIL_MARY } })
				)
				.sent(HubKey, toast("Withdrew want"));

			assert.deepStrictEqual(s.model.desk.problem, Option.none());

			s.resolve(FocusOnDesk, Component.noop).resolve(
				WithdrawWant,
				WithdrawWantOutcome.Succeeded(succeeded)
			);
		})
	);
});

describe("the desk", () => {
	it("is empty when nothing was ever wanted", () => {
		const { model } = hubUpdate(
			hubModelAs(adminAda, { route: AppRoute.Desk() }),
			HubMessage.ReceivedWanted({ state: Option.none(), cursor: 0 }),
			[]
		);

		expect(model.wanted).toStrictEqual(
			Option.some({ wants: {}, catalogue: {}, grabs: {} })
		);
	});
});

describe("correcting a title at the desk", () => {
	it.effect(
		"opens on the work as the catalogues name it, and sends what you change",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory();

				s.send(DeskPageMessage.ClickedCorrect({ work: HAIL_MARY })).expectExact(
					FocusOnDesk.make({ id: `correct-title-${HAIL_MARY}` })
				);

				assert.deepStrictEqual(
					s.model.desk.correcting,
					Option.some({
						work: HAIL_MARY,
						title: "Project Hail Mary",
						author: "Andy Weir",
					})
				);

				s.resolve(FocusOnDesk, Component.noop)
					.send(
						DeskPageMessage.ChangedCorrectTitle({ value: "Project Hail Mary " })
					)
					.send(DeskPageMessage.SubmittedCorrection())
					.expectExact(
						CorrectTitle.make({
							input: {
								work: HAIL_MARY,
								title: "Project Hail Mary",
								author: "Andy Weir",
							},
						}),
						FocusOnDesk.make({ id: `correct-${HAIL_MARY}` })
					)
					.sent(HubKey, toast("Title updated"));

				assert.deepStrictEqual(s.model.desk.correcting, Option.none());

				s.resolve(
					CorrectTitle,
					CorrectTitleOutcome.Succeeded(succeeded)
				).resolve(FocusOnDesk, Component.noop);
			})
	);

	it.effect(
		"keeps the correction in the form while the desk can't be reached",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory(INITIAL_DESK_PAGE, offline);

				s.send(DeskPageMessage.ClickedCorrect({ work: HAIL_MARY })).resolve(
					FocusOnDesk,
					Component.noop
				);

				const opened = s.model.desk.correcting;

				s.send(DeskPageMessage.SubmittedCorrection()).expectNone();

				assert.deepStrictEqual(s.model.desk.correcting, opened);
				assert.isTrue(Option.isSome(s.model.desk.problem));
			})
	);

	it.effect("says a shelved book keeps its title", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.ReceivedDeskOutcome({
					outcome: CorrectTitleOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(CorrectTitleCommand).Rejected({
							rejection: new OnTheShelf({}),
						}),
					}),
				})
			);

			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some("It is on the shelf, so its title stays.")
			);
		})
	);
});

describe("a grab at the desk", () => {
	it.effect("is sent for one of a want's offers", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.ClickedGrab({ work: HAIL_MARY, release: "1_guid" })
			)
				.expectExact(
					GrabRelease.make({ input: { work: HAIL_MARY, release: "1_guid" } })
				)
				.sent(HubKey, toast("Grabbed Project Hail Mary"))
				.resolve(GrabRelease, GrabReleaseOutcome.Succeeded(succeeded));
		})
	);

	it.effect(
		"is not released while it owes hours of seeding, and the desk says how many",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory();

				s.send(
					DeskPageMessage.ClickedGrabMove({
						grab: `${HAIL_MARY}.1`,
						move: "release",
					})
				)
					.expectExact(ReleasePayload)
					.sent(HubKey, toast("Released payload"))
					.resolve(
						ReleasePayload,
						ReleasePayloadOutcome.Failed({
							commandId: "s:1",
							failure: failureOf(ReleasePayloadCommand).Rejected({
								rejection: new StillObligated({ hours: 42 }),
							}),
						})
					);

				assert.deepStrictEqual(
					s.model.desk.problem,
					Option.some("Not released: it owes 42 more hours of seeding.")
				);
			})
	);

	it("names only the refusals the desk can explain", () => {
		expect(refusalOf(new StillObligated({ hours: 3 }))).toStrictEqual(
			Option.some("Not released: it owes 3 more hours of seeding.")
		);
		expect(refusalOf(new OnTheShelf({}))).toStrictEqual(
			Option.some("It is on the shelf, so its title stays.")
		);
	});
});
