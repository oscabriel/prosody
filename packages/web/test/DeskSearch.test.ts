import { assert, describe, it } from "@effect/vitest";
import { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import type { CatalogueSearchResult } from "@prosody/domain/Library/Catalogue";
import { shelfmarkOf } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest, UrlParams } from "effect/http";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { CatalogueApi, catalogueReasonOf } from "../src/CatalogueApi.ts";
import { DeskPage, DeskPageMessage } from "../src/Desk.ts";
import { BLANK_QUERY } from "../src/DeskSearch.ts";
import { FocusOnDesk, INITIAL_DESK_PAGE, MintWork } from "../src/DeskUpdate.ts";
import type { DeskPageModel } from "../src/DeskUpdate.ts";
import { HubKey, HubRequest } from "../src/HubContract.ts";
import type { HubShared } from "../src/HubContract.ts";
import type { DeskSearch } from "../src/Model.ts";
import { failureOf, WantBook, WantBookOutcome } from "../src/Prosody.ts";
import { AppRoute } from "../src/Route.ts";
import { OFFLINE_PROBLEM } from "../src/Wants.ts";
import { hubSharedAs, RECEIPT, stubHttpClient } from "./Fixtures.ts";
import type { Answer } from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

const SHELVED = WorkId.make("w-0000000000aa");

const MINTED = WorkId.make("w-0000000000cc");

const TITLE = "Project Hail Mary";

const AUTHOR = "Andy Weir";

const found: CatalogueSearchResult = {
	query: "hail mary",
	source: "openLibrary",
	books: [],
	authors: [],
};

const emptyDesk: HubShared = hubSharedAs(adminAda, {
	route: AppRoute.Desk(),
	shelf: Option.some({ works: {}, syncs: {}, copies: {} }),
	wanted: Option.some({ wants: {}, catalogue: {}, grabs: {} }),
});

const withEbook: HubShared = {
	...emptyDesk,
	shelf: Option.some({
		works: {
			[SHELVED]: {
				title: TITLE,
				author: AUTHOR,
				shelfmark: shelfmarkOf(AUTHOR, TITLE),
				text: true,
				audio: false,
				pages: false,
			},
		},
		syncs: {},
		copies: {},
	}),
};

const searching = (change: Partial<DeskSearch>): DeskPageModel => ({
	...INITIAL_DESK_PAGE,
	search: { ...INITIAL_DESK_PAGE.search, ...change },
});

const deskStory = (model: DeskPageModel = INITIAL_DESK_PAGE, hub = emptyDesk) =>
	Effect.map(Story.make(DeskPage, {}), (s) =>
		s.given(model, undefined, [[HubKey, hub]])
	);

const askedOf = (queries: ReadonlyArray<{ readonly args: unknown }>) =>
	queries.flatMap(({ args }) => (args === undefined ? [] : [args]));

const toast = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

const succeeded = { commandId: "s:1", reply: undefined, receipt: RECEIPT };

const findOffers = DeskPageMessage.ClickedFindOffers({
	key: "hail-mary",
	title: TITLE,
	author: AUTHOR,
});

const toSearchBox = FocusOnDesk.make({ id: "desk-search" });

describe("the search box", () => {
	it.effect("asks the catalogue only once it is submitted", () =>
		Effect.gen(function* () {
			const s = yield* deskStory();

			s.send(
				DeskPageMessage.ChangedDeskQuery({ value: "  hail mary " })
			).expectNone();

			assert.deepStrictEqual(askedOf(s.queryInfo), []);

			s.send(DeskPageMessage.SubmittedDeskQuery()).expectNone();

			assert.deepStrictEqual(askedOf(s.queryInfo), [{ q: "hail mary" }]);
			assert.strictEqual(s.model.search.query, "hail mary");

			s.loaded("catalogue", found);
		})
	);

	it.effect("refuses a blank search and goes back to the box", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(searching({ query: "   " }));

			s.send(DeskPageMessage.SubmittedDeskQuery()).expectExact(toSearchBox);

			assert.deepStrictEqual(s.model.desk.problem, Option.some(BLANK_QUERY));
			assert.deepStrictEqual(askedOf(s.queryInfo), []);

			s.resolve(FocusOnDesk, Component.noop).send(
				DeskPageMessage.ChangedDeskQuery({ value: "d" })
			);

			assert.deepStrictEqual(s.model.desk.problem, Option.none());
		})
	);

	it.effect("is emptied with its results, and takes the focus back", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(
				searching({ query: "dune", submitted: "dune" })
			);

			s.loaded("catalogue", found);

			s.send(DeskPageMessage.ClearedDeskQuery()).expectExact(toSearchBox);

			assert.deepStrictEqual(s.model.search, INITIAL_DESK_PAGE.search);
			assert.deepStrictEqual(askedOf(s.queryInfo), []);

			s.resolve(FocusOnDesk, Component.noop);
		})
	);

	it.effect("searches for the books of an author it found", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(
				searching({ query: "weir", submitted: "weir" })
			);

			s.loaded("catalogue", found);

			s.send(DeskPageMessage.ClickedAuthorHit({ name: AUTHOR })).expectExact(
				toSearchBox
			);

			assert.strictEqual(s.model.search.query, AUTHOR);
			assert.deepStrictEqual(askedOf(s.queryInfo), [{ q: AUTHOR }]);

			s.resolve(FocusOnDesk, Component.noop).loaded("catalogue", found);
		})
	);
});

describe("finding offers for a book in the results", () => {
	it.effect("mints a work and wants it by its catalogued name", () =>
		Effect.gen(function* () {
			const s = yield* deskStory({
				...searching({ format: "audio" }),
				deskUi: { tab: "grabs" },
			});

			s.send(findOffers)
				.expectExact(
					MintWork.make({ title: TITLE, author: AUTHOR, format: "audio" })
				)
				.sent(HubKey, toast(`Added “${TITLE}” — searching for the audiobook`));

			assert.strictEqual(s.model.deskUi.tab, "wants");

			s.resolve(
				MintWork,
				DeskPageMessage.MintedWork({
					work: MINTED,
					title: TITLE,
					author: AUTHOR,
					format: "audio",
				})
			)
				.expectExact(
					WantBook.make({
						input: {
							work: MINTED,
							title: TITLE,
							author: AUTHOR,
							format: "audio",
						},
					})
				)
				.resolve(WantBook, WantBookOutcome.Succeeded(succeeded));

			s.send(findOffers).expectNone();
		})
	);

	it.effect("wants only the missing edition, under the work on the shelf", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(INITIAL_DESK_PAGE, withEbook);

			s.send(findOffers)
				.expectExact(
					WantBook.make({
						input: {
							work: SHELVED,
							title: TITLE,
							author: AUTHOR,
							format: "audio",
						},
					})
				)
				.sent(HubKey, toast(`Added “${TITLE}” — searching for the audiobook`))
				.resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
		})
	);

	it.effect("can be tried again after the want was not sent", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(INITIAL_DESK_PAGE, withEbook);

			s.send(findOffers).sent(
				HubKey,
				toast(`Added “${TITLE}” — searching for the audiobook`)
			);

			assert.deepStrictEqual(s.model.search.asked, ["hail-mary"]);

			s.resolve(
				WantBook,
				WantBookOutcome.Failed({
					commandId: "s:1",
					failure: failureOf(WantBookCommand).Unknown(),
				})
			).sent(HubKey, HubRequest.LostConnection());

			assert.deepStrictEqual(s.model.search.asked, []);
			assert.isTrue(Option.isSome(s.model.desk.problem));
		})
	);

	it.effect("waits until the desk and the shelf have opened", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(INITIAL_DESK_PAGE, {
				...emptyDesk,
				shelf: Option.none(),
				hasAnswered: false,
			});

			s.send(findOffers).expectNone();

			assert.deepStrictEqual(s.model, INITIAL_DESK_PAGE);
		})
	);

	it.effect("allows the first book when the shelf answered empty", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(INITIAL_DESK_PAGE, {
				...emptyDesk,
				shelf: Option.none(),
				hasAnswered: true,
			});

			s.send(findOffers)
				.expectExact(
					MintWork.make({ title: TITLE, author: AUTHOR, format: "both" })
				)
				.sent(HubKey, toast(`Added “${TITLE}” — searching for offers`))
				.resolve(
					MintWork,
					DeskPageMessage.MintedWork({
						work: MINTED,
						title: TITLE,
						author: AUTHOR,
						format: "both",
					})
				)
				.resolve(WantBook, WantBookOutcome.Succeeded(succeeded));
		})
	);

	it.effect("keeps pending books disabled across resubmitted searches", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(searching({ query: "hail mary" }), withEbook);

			s.send(findOffers)
				.sent(HubKey, toast(`Added “${TITLE}” — searching for the audiobook`))
				.resolve(WantBook, WantBookOutcome.Succeeded(succeeded));

			assert.deepStrictEqual(s.model.search.asked, ["hail-mary"]);

			s.send(DeskPageMessage.SubmittedDeskQuery())
				.expectNone()
				.loaded("catalogue", found);
			s.send(findOffers).expectNone();
		})
	);

	it.effect("goes to a want already on the desk", () =>
		Effect.gen(function* () {
			const s = yield* deskStory({
				...INITIAL_DESK_PAGE,
				deskUi: { tab: "grabs" },
			});

			s.send(DeskPageMessage.ClickedViewWant({ work: SHELVED })).expectExact(
				FocusOnDesk.make({ id: `want-${SHELVED}` })
			);

			assert.strictEqual(s.model.deskUi.tab, "wants");

			s.resolve(FocusOnDesk, Component.noop);
		})
	);
});

describe("the search box offline", () => {
	const offline: HubShared = { ...emptyDesk, isOnline: false };

	it.effect("keeps what was typed and asks nothing", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(searching({ query: "dune" }), offline);

			s.send(DeskPageMessage.SubmittedDeskQuery()).expectNone();

			assert.deepStrictEqual(askedOf(s.queryInfo), []);
			assert.strictEqual(s.model.search.query, "dune");
			assert.isTrue(Option.isSome(s.model.desk.problem));
		})
	);

	it.effect("sends no want", () =>
		Effect.gen(function* () {
			const s = yield* deskStory(INITIAL_DESK_PAGE, offline);

			s.send(findOffers).expectNone();

			assert.deepStrictEqual(s.current.sent, []);
			assert.deepStrictEqual(s.model.search.asked, []);
			assert.deepStrictEqual(
				s.model.desk.problem,
				Option.some(OFFLINE_PROBLEM)
			);
		})
	);
});

const atAnAddress = Layer.effect(
	HttpClient.HttpClient,
	Effect.map(
		HttpClient.HttpClient,
		HttpClient.mapRequest(HttpClientRequest.prependUrl("https://example.com"))
	)
);

const searchWith = (answer: Answer, query = "hail mary") =>
	Effect.gen(function* () {
		const api = yield* CatalogueApi;

		return yield* Effect.mapError(api.search(query), catalogueReasonOf);
	}).pipe(
		Effect.provide([
			CatalogueApi.layer.pipe(
				Layer.provide(atAnAddress),
				Layer.provide(stubHttpClient(answer))
			),
		])
	);

describe("asking the server's catalogue", () => {
	it.effect("sends the query whole, and reads the answer", () =>
		Effect.gen(function* () {
			const urls: Array<string> = [];

			const answer = yield* searchWith((request) => {
				urls.push(`${request.url}?${UrlParams.toString(request.urlParams)}`);

				return Response.json(found);
			}, "q&a: dune");

			assert.deepStrictEqual(answer, found);
			assert.deepStrictEqual(urls, [
				"https://example.com/catalogue/search?q=q%26a%3A+dune",
			]);
		})
	);

	it.effect("gives the server's own reason when it refuses", () =>
		Effect.gen(function* () {
			const reason = yield* Effect.flip(
				searchWith(() =>
					Response.json({ error: "No catalogue answered" }, { status: 502 })
				)
			);

			assert.strictEqual(reason, "No catalogue answered");
		})
	);

	it.effect("says it did not answer when the reply makes no sense", () =>
		Effect.gen(function* () {
			const reason = yield* Effect.flip(
				searchWith(() => new Response("<html>", { status: 504 }))
			);

			assert.strictEqual(
				reason,
				"The catalogue did not answer. Check your connection and try again."
			);
		})
	);
});
