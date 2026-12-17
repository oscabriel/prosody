import { assert, describe, expect, it } from "@effect/vitest";
import {
	GrabRelease as GrabReleaseCommand,
	IncompleteBook,
} from "@prosody/domain/Acquisition/GrabRelease.command";
import {
	ReleasePayload as ReleasePayloadCommand,
	StillObligated,
} from "@prosody/domain/Acquisition/ReleasePayload.command";
import {
	EmptySearch,
	WantBook as WantBookCommand,
} from "@prosody/domain/Acquisition/WantBook.command";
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
import { EMPTY_SEARCH, refusalOf, wantTitleOf } from "../src/Wants.ts";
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
	watches: {},
};

const EMMA = WorkId.make("w-00000000e44a");

const emmaWanted = (
	title: string,
	author: string
): typeof WantedState.Type => ({
	wants: {
		...wanted.wants,
		[EMMA]: {
			title,
			author,
			at: 0,
			state: "offered",
			note: "",
			offers: [],
			grabbed: [],
		},
	},
	catalogue: wanted.catalogue,
	grabs: {},
	watches: {},
});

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
					MintWork.make({
						title: "Project Hail Mary",
						author: "Andy Weir",
						format: "both",
					})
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
					format: "both",
				})
			).resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
		})
	);

	it.effect.each([
		{
			given: "title",
			form: filled("  Emma ", "   "),
			query: { title: "Emma", author: "" },
			added: "Added “Emma” — searching by title alone",
		},
		{
			given: "author",
			form: filled("", " Jane Austen  "),
			query: { title: "", author: "Jane Austen" },
			added: "Added “Jane Austen” — searching by author alone",
		},
	])(
		"searches by the $given alone, trimmed, and says so",
		({ form, query, added }) =>
			Effect.gen(function* () {
				const s = yield* deskStory(form);

				s.send(DeskPageMessage.SubmittedWant())
					.expectExact(MintWork.make({ ...query, format: "both" }))
					.sent(HubKey, toast(added));

				assert.deepStrictEqual(s.model.desk, INITIAL_DESK_PAGE.desk);

				s.resolve(
					MintWork,
					DeskPageMessage.MintedWork({ work: EMMA, ...query, format: "both" })
				)
					.expectExact(
						WantBook.make({
							input: { work: EMMA, ...query, format: "both" },
						})
					)
					.resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
			})
	);

	it.effect("sends nothing for a blank search, and points at the title", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(filled("  ", "\t"));

			s.send(DeskPageMessage.SubmittedWant()).expectExact(
				FocusOnDesk.make({ id: "want-title" })
			);

			assert.deepStrictEqual(s.model.desk.problem, Option.some(EMPTY_SEARCH));
			assert.deepStrictEqual(s.current.sent, []);

			s.resolve(FocusOnDesk, Component.noop);
		})
	);

	it.effect("says so when the desk refuses a blank search", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.ReceivedDeskOutcome({
					outcome: WantBookOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(WantBookCommand).Rejected({
							rejection: new EmptySearch({}),
						}),
					}),
				})
			);

			assert.deepStrictEqual(s.model.desk.problem, Option.some(EMPTY_SEARCH));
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
					format: "both",
				})
			).expectExact(
				WantBook.make({
					input: {
						work: HAIL_MARY,
						title: "Project Hail Mary",
						author: "Andy Weir",
						format: "both",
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
			Option.some({ wants: {}, catalogue: {}, grabs: {}, watches: {} })
		);
	});
});

describe("naming a want in the desk's messages", () => {
	it("uses the catalogue's title, else the want's title, else its author", () => {
		expect(wantTitleOf(Option.some(wanted), HAIL_MARY)).toBe(
			"Project Hail Mary"
		);
		expect(wantTitleOf(Option.some(emmaWanted("Emma", "")), EMMA)).toBe("Emma");
		expect(wantTitleOf(Option.some(emmaWanted("", "Jane Austen")), EMMA)).toBe(
			"Jane Austen"
		);
		expect(wantTitleOf(Option.none(), EMMA)).toBe("the book");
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

	it.effect.each([
		{ title: "Emma", author: "", field: "correct-author-w-00000000e44a" },
		{ title: "", author: "Jane Austen", field: "correct-title-w-00000000e44a" },
	])(
		"opens a want named by one alone at the field it lacks",
		({ title, author, field }) =>
			Effect.gen(function* () {
				const s = yield* deskStory(
					INITIAL_DESK_PAGE,
					hubSharedAs(adminAda, {
						route: AppRoute.Desk(),
						wanted: Option.some(emmaWanted(title, author)),
					})
				);

				s.send(DeskPageMessage.ClickedCorrect({ work: EMMA })).expectExact(
					FocusOnDesk.make({ id: field })
				);

				assert.deepStrictEqual(
					s.model.desk.correcting,
					Option.some({ work: EMMA, title, author })
				);

				s.resolve(FocusOnDesk, Component.noop);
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

	it.effect.each([
		{ given: "title", title: "Emma", author: "", missing: "author" },
		{ given: "author", title: "", author: "Jane Austen", missing: "title" },
	])(
		"is held back while a want named by its $given alone lacks its $missing",
		({ title, author, missing }) =>
			Effect.gen(function* () {
				const s = yield* deskStory(
					INITIAL_DESK_PAGE,
					hubSharedAs(adminAda, {
						route: AppRoute.Desk(),
						wanted: Option.some(emmaWanted(title, author)),
					})
				);

				s.send(
					DeskPageMessage.ClickedGrab({ work: EMMA, release: "1_guid" })
				).expectNone();

				assert.deepStrictEqual(
					s.model.desk.problem,
					Option.some(
						`To grab an offer, add the ${missing} with “Correct the title”.`
					)
				);
				assert.deepStrictEqual(s.current.sent, []);
			})
	);

	it.effect("is sent once a correction has named the want in full", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(
				INITIAL_DESK_PAGE,
				hubSharedAs(adminAda, {
					route: AppRoute.Desk(),
					wanted: Option.some(emmaWanted("Emma", "Jane Austen")),
				})
			);

			s.send(DeskPageMessage.ClickedGrab({ work: EMMA, release: "1_guid" }))
				.expectExact(
					GrabRelease.make({ input: { work: EMMA, release: "1_guid" } })
				)
				.sent(HubKey, toast("Grabbed Emma"))
				.resolve(GrabRelease, GrabReleaseOutcome.Succeeded(succeeded));
		})
	);

	it.effect("says why the desk refused to grab for an unnamed want", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.ReceivedDeskOutcome({
					outcome: GrabReleaseOutcome.Failed({
						commandId: "s:1",
						failure: failureOf(GrabReleaseCommand).Rejected({
							rejection: new IncompleteBook({}),
						}),
					}),
				})
			);

			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some(
					"Use “Correct the title” to add the missing title or author before grabbing."
				)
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
		expect(refusalOf(new EmptySearch({}))).toStrictEqual(
			Option.some(EMPTY_SEARCH)
		);
	});
});
