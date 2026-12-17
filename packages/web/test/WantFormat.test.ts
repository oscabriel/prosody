import { assert, describe, expect, it } from "@effect/vitest";
import type { WantedBook } from "@prosody/domain/Acquisition/Wanted.view";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { DeskPage, DeskPageMessage } from "../src/Desk.ts";
import { FocusOnDesk, INITIAL_DESK_PAGE, MintWork } from "../src/DeskUpdate.ts";
import type { DeskPageModel } from "../src/DeskUpdate.ts";
import { HubKey, HubRequest } from "../src/HubContract.ts";
import type { HubShared } from "../src/HubContract.ts";
import type { ShelfState, WantedState } from "../src/Model.ts";
import {
	SearchAgain,
	SearchAgainOutcome,
	WantBook,
	WantBookOutcome,
} from "../src/Prosody.ts";
import { AppRoute } from "../src/Route.ts";
import { formatNoteOf, ownedOf, wantStatusOf } from "../src/WantStatus.ts";
import { hubSharedAs, RECEIPT } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const PIRANESI = WorkId.make("w-0123456789ab");

const wantedBook = (change: Partial<WantedBook> = {}): WantedBook => ({
	title: "Piranesi",
	author: "Susanna Clarke",
	at: 0,
	state: "offered",
	note: "",
	offers: [],
	grabbed: [],
	...change,
});

const wantedWith = (book: WantedBook): typeof WantedState.Type => ({
	wants: { [PIRANESI]: book },
	catalogue: {},
	grabs: {},
	watches: {},
});

const shelfWith = (
	editions: Partial<Record<"text" | "audio" | "pages", boolean>>
): typeof ShelfState.Type => ({
	works: {
		[PIRANESI]: {
			title: "Piranesi",
			author: "Susanna Clarke",
			shelfmark: Shelfmark.make("Susanna Clarke/Piranesi"),
			text: false,
			audio: false,
			pages: false,
			...editions,
		},
	},
	syncs: {},
	copies: {},
});

const hubWith = (
	book: WantedBook,
	shelf: Option.Option<typeof ShelfState.Type> = Option.none()
): HubShared =>
	hubSharedAs(adminAda, {
		route: AppRoute.Desk(),
		wanted: Option.some(wantedWith(book)),
		shelf,
	});

const succeeded = { commandId: "s:1", reply: undefined, receipt: RECEIPT };

const toast = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

const deskStory = (hub: HubShared, model: DeskPageModel = INITIAL_DESK_PAGE) =>
	Effect.map(Story.make(DeskPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]])
	);

describe("what a want has on the shelf", () => {
	it("joins what the want records, the shelf holds and the desk shelved", () => {
		const book = wantedBook({ format: "both", shelved: ["text"] });

		expect(ownedOf(hubWith(book), PIRANESI, book)).toStrictEqual(["text"]);
		expect(
			ownedOf(
				hubWith(wantedBook(), Option.some(shelfWith({ audio: true }))),
				PIRANESI,
				wantedBook()
			)
		).toStrictEqual(["audio"]);
		expect(
			ownedOf(
				hubWith(book, Option.some(shelfWith({ audio: true }))),
				PIRANESI,
				book
			)
		).toStrictEqual(["text", "audio"]);
	});

	it("counts an ebook added to the holder after the audiobook arrived", () => {
		const book = wantedBook({ holder: PIRANESI, shelved: ["audio"] });
		const hub = hubWith(book, Option.some(shelfWith({ text: true })));
		expect(ownedOf(hub, "w-other", book)).toStrictEqual(["text", "audio"]);
	});

	it("does not count pages as an edition", () => {
		expect(
			ownedOf(
				hubWith(wantedBook(), Option.some(shelfWith({ pages: true }))),
				PIRANESI,
				wantedBook()
			)
		).toStrictEqual([]);
	});

	it("counts an edition the desk grabbed onto the shelf", () => {
		const hub = hubSharedAs(adminAda, {
			route: AppRoute.Desk(),
			wanted: Option.some({
				...wantedWith(wantedBook()),
				grabs: {
					[`${PIRANESI}.1`]: {
						work: PIRANESI,
						title: "Piranesi",
						author: "Susanna Clarke",
						release: {
							id: "1_guid",
							indexer: "An indexer",
							title: "Piranesi [ENG / M4B]",
							kind: "audio",
							bytes: 300_000_000,
							seeders: 4,
							published: "2021-05-05T00:00:00Z",
							page: null,
							link: null,
						},
						state: "arrived",
						percent: 100,
						note: "",
						seeded: 0,
						arrived: 0,
						shelf: {
							work: PIRANESI,
							shelfmark: Shelfmark.make("Susanna Clarke/Piranesi"),
						},
					},
				},
			}),
		});

		expect(ownedOf(hub, PIRANESI, wantedBook())).toStrictEqual(["audio"]);
	});
});

describe("the status of a want", () => {
	it.each([
		{ format: "both", owned: [], status: "wanted" },
		{ format: "both", owned: ["text"], status: "needsAudio" },
		{ format: "both", owned: ["audio"], status: "needsText" },
		{ format: "both", owned: ["text", "audio"], status: "fulfilled" },
		{ format: "text", owned: [], status: "wanted" },
		{ format: "text", owned: ["audio"], status: "wanted" },
		{ format: "text", owned: ["text"], status: "fulfilled" },
		{ format: "audio", owned: ["audio"], status: "fulfilled" },
	] as const)(
		"is $status for $format with $owned on the shelf",
		({ format, owned, status }) => {
			expect(wantStatusOf(format, owned)).toBe(status);
		}
	);

	it("says what is wanted and what is already on the shelf", () => {
		expect(formatNoteOf("both", [])).toBe("Wants the ebook and the audiobook");
		expect(formatNoteOf("both", ["text"])).toBe(
			"Wants the ebook and the audiobook · ebook on the shelf"
		);
		expect(formatNoteOf("audio", [])).toBe("Wants the audiobook");
	});
});

describe("wanting a book in one format", () => {
	it.effect(
		"sends the picked format, says what it searches for, and goes back to both",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory(hubWith(wantedBook()), {
					...INITIAL_DESK_PAGE,
					desk: {
						...INITIAL_DESK_PAGE.desk,
						title: "Piranesi",
						author: "Susanna Clarke",
					},
				});

				s.send(DeskPageMessage.PickedWantFormat({ format: "audio" }));

				assert.strictEqual(s.model.desk.format, "audio");

				s.send(DeskPageMessage.SubmittedWant())
					.expectExact(
						MintWork.make({
							title: "Piranesi",
							author: "Susanna Clarke",
							format: "audio",
						})
					)
					.sent(
						HubKey,
						toast("Added “Piranesi” — searching for the audiobook")
					);

				assert.strictEqual(s.model.desk.format, "both");

				s.resolve(
					MintWork,
					DeskPageMessage.MintedWork({
						work: PIRANESI,
						title: "Piranesi",
						author: "Susanna Clarke",
						format: "audio",
					})
				)
					.expectExact(
						WantBook.make({
							input: {
								work: PIRANESI,
								title: "Piranesi",
								author: "Susanna Clarke",
								format: "audio",
							},
						})
					)
					.resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
			})
	);
});

describe("changing the format of a want", () => {
	it.effect(
		"opens on the want's format, and searches again in the new one",
		() =>
			Effect.gen(function* () {
				const s = yield* deskStory(
					hubWith(wantedBook({ format: "text", shelved: ["text"] }))
				);

				s.send(
					DeskPageMessage.ClickedChangeFormat({ work: PIRANESI })
				).expectExact(FocusOnDesk.make({ id: `reformat-${PIRANESI}-text` }));

				assert.deepStrictEqual(
					s.model.desk.reformatting,
					Option.some({ work: PIRANESI, format: "text" })
				);

				s.resolve(FocusOnDesk, Component.noop)
					.send(DeskPageMessage.PickedFormat({ format: "both" }))
					.send(DeskPageMessage.SubmittedFormat())
					.expectExact(
						SearchAgain.make({ input: { work: PIRANESI, format: "both" } }),
						FocusOnDesk.make({ id: `format-${PIRANESI}` })
					)
					.sent(
						HubKey,
						toast("Requesting the ebook and the audiobook of Piranesi")
					);

				assert.deepStrictEqual(s.model.desk.reformatting, Option.none());

				s.resolve(SearchAgain, SearchAgainOutcome.Succeeded(succeeded)).resolve(
					FocusOnDesk,
					Component.noop
				);
			})
	);

	it.effect("sends nothing when the format stays the same", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(hubWith(wantedBook()), {
				...INITIAL_DESK_PAGE,
				desk: {
					...INITIAL_DESK_PAGE.desk,
					reformatting: Option.some({ work: PIRANESI, format: "both" }),
				},
			});

			s.send(DeskPageMessage.SubmittedFormat()).expectExact(
				FocusOnDesk.make({ id: `format-${PIRANESI}` })
			);

			assert.deepStrictEqual(s.model.desk.reformatting, Option.none());
			assert.deepStrictEqual(s.current.sent, []);

			s.resolve(FocusOnDesk, Component.noop);
		})
	);

	it.effect(
		"keeps the change in the form while the desk can't be reached",
		() =>
			Effect.gen(function* () {
				const changing = Option.some({
					work: PIRANESI,
					format: "audio" as const,
				});

				const s = yield* deskStory(
					{ ...hubWith(wantedBook()), isOnline: false },
					{
						...INITIAL_DESK_PAGE,
						desk: { ...INITIAL_DESK_PAGE.desk, reformatting: changing },
					}
				);

				s.send(DeskPageMessage.SubmittedFormat()).expectNone();

				assert.deepStrictEqual(s.model.desk.reformatting, changing);
				assert.isTrue(Option.isSome(s.model.desk.problem));
			})
	);

	it.effect("closes and returns to its button when cancelled", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(hubWith(wantedBook()), {
				...INITIAL_DESK_PAGE,
				desk: {
					...INITIAL_DESK_PAGE.desk,
					reformatting: Option.some({ work: PIRANESI, format: "audio" }),
				},
			});

			s.send(DeskPageMessage.ClickedCancelFormat()).expectExact(
				FocusOnDesk.make({ id: `format-${PIRANESI}` })
			);

			assert.deepStrictEqual(s.model.desk.reformatting, Option.none());

			s.resolve(FocusOnDesk, Component.noop);
		})
	);

	it.effect("leaves the format as it is when searching again", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(hubWith(wantedBook({ format: "audio" })));

			s.send(DeskPageMessage.ClickedSearchAgain({ work: PIRANESI }))
				.expectExact(SearchAgain.make({ input: { work: PIRANESI } }))
				.sent(HubKey, toast("Searching again for Piranesi"))
				.resolve(SearchAgain, SearchAgainOutcome.Succeeded(succeeded));
		})
	);
});
