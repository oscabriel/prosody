import { assert, describe, it } from "@effect/vitest";
import {
	importOf,
	PersonalWorkId,
	workIdOfPersonal,
} from "@prosody/domain/Import/Import.id";
import type {
	ImportDisplayMeta,
	StagedImport,
} from "@prosody/domain/Import/ImportMeta";
import type { PersonalImportEntry } from "@prosody/domain/Import/Imports.view";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Effect, Option, Schema } from "effect";
import { Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";

import { savedLastRoom, saveLastRoom } from "../src/Appearance.ts";
import { prunePrivateCopies, savedCopiesFor } from "../src/DeviceCopies.ts";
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
import { ImportApiError } from "../src/ImportApi.ts";
import { creditOf, sourceNameOf } from "../src/ImportSource.ts";
import { App } from "../src/Main.ts";
import { AuthState, Book, DeviceCopy } from "../src/Model.ts";
import type { AuthUser, Flags, Me } from "../src/Model.ts";
import {
	cacheOf,
	isPrivateCache,
	privateCacheOf,
	recordOf,
} from "../src/OnDevice.ts";
import { clearPrivateDeviceData } from "../src/PrivateDevice.ts";
import { outcomeOfCall } from "../src/Prosody.ts";
import { RoomPage } from "../src/Room.ts";
import { isAlone, isPreparing } from "../src/Rooms.ts";
import { closing, hubChanged } from "../src/RoomUpdate.ts";
import { AppRoute } from "../src/Route.ts";
import { ShelfPage } from "../src/Shelf.ts";
import {
	booksOf,
	chipsOf,
	listedBooks,
	nightstandBooks,
} from "../src/ShelfBooks.ts";
import { entryOf, roomOf } from "../src/Steps.ts";
import {
	appTestLayers,
	CARL,
	flagsAs,
	hubModelAs,
	hubSharedAs,
	memoryStorage,
	navigationLog,
	RECEIPT,
	signedOutHubModel,
	textContents,
} from "./Fixtures.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";
import { adminAda, readerBea } from "./Readers.ts";

const ESSAY_WORK = PersonalWorkId.make("w-p0123456789ab");

const ESSAY_ID = workIdOfPersonal(ESSAY_WORK);

const POST_WORK = PersonalWorkId.make("w-pabcdef012345");

const POST_ID = workIdOfPersonal(POST_WORK);

const ADA_ID = ReaderId.make(adminAda.id);

const BEA_ID = ReaderId.make(readerBea.id);

const DeviceCopyJson = Schema.fromJsonString(DeviceCopy);

const ESSAY_ENTRY: PersonalImportEntry = {
	work: ESSAY_WORK,
	format: "markdown",
	kind: "article",
	status: "ready",
	revision: "rev-1",
	sections: 1,
	sentences: 12,
	bytes: 2048,
	error: null,
	createdAt: 1000,
	updatedAt: 1000,
};

const POST_ENTRY: PersonalImportEntry = {
	work: POST_WORK,
	format: "text",
	kind: "post",
	status: "importing",
	revision: null,
	sections: 0,
	sentences: 0,
	bytes: 512,
	error: null,
	createdAt: 2000,
	updatedAt: 2000,
};

const ESSAY_META: ImportDisplayMeta = {
	work: ESSAY_WORK,
	title: "On Walking Far",
	byline: "Clara Reed",
	source: "Field Notes",
	excerpt: "Walking clears the mind.",
	language: "en",
	format: "markdown",
	kind: "article",
	revision: "rev-1",
	sections: 1,
	sentences: 12,
	bytes: 2048,
	createdAt: 1000,
	updatedAt: 1000,
};

const STAGED_ESSAY: StagedImport = {
	uploadId: "up-1",
	work: ESSAY_WORK,
	importId: importOf(BEA_ID, ESSAY_WORK),
	format: "markdown",
	kind: "article",
	bytes: 64,
	digest: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
	preview: {
		title: "On Walking Far",
		byline: "Clara Reed",
		source: "Field Notes",
		excerpt: "Walking clears the mind.",
		language: "en",
		format: "markdown",
		kind: "article",
		sections: 1,
		sentences: 3,
	},
};

const SHARED_SHELF = {
	works: {
		[CARL]: {
			title: "Dungeon Crawler Carl",
			author: "Matt Dinniman",
			shelfmark: Shelfmark.make("dinniman/carl"),
			text: true,
			audio: true,
			pages: false,
		},
	},
	syncs: {
		[CARL]: { state: "synced" as const, note: "" },
	},
	copies: {},
};

const meAs = (user: Option.Option<AuthUser>): Me => ({
	user,
	session: Option.none(),
	setupRequired: false,
	localAuth: true,
	oidc: Option.none(),
});

const propsWith = (flags: Flags) =>
	Effect.map(Router.props(AppRoute), ({ route }) => ({ route, flags }));

const urlNow = Effect.map(Router.Router, (router) => router.location().url);

interface Named {
	readonly name: string;
}

const namesOf = (commands: ReadonlyArray<Named>) =>
	commands.map((command) => command.name);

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

const seededShelfOf = (overrides: Partial<HubModel> = {}) =>
	Html.component({
		name: "SeededShelf",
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
					model: hubModelAs(readerBea, {
						route: AppRoute.Shelf(),
						hasAnswered: true,
						shelf: Option.some(SHARED_SHELF),
						imports: Option.some({ items: {} }),
						...overrides,
					}),
				},
				view: (hub) =>
					appView(h, hub, {
						shelf: () => [ShelfPage(h, { key: "shelf", props: {} })],
						room: () => [],
						desk: () => [],
						author: () => [],
						account: () => [],
						auth: () => [],
					}),
			}),
	});

const seededRoomOf = (work: WorkId, overrides: Partial<HubModel> = {}) =>
	Html.component({
		name: "SeededRoom",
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
						route: AppRoute.Room({ params: { work } }),
						hasAnswered: true,
						shelf: Option.some(SHARED_SHELF),
						imports: Option.some({ items: { [ESSAY_WORK]: ESSAY_ENTRY } }),
						importMeta: { [ESSAY_WORK]: ESSAY_META },
						...overrides,
					}),
				},
				view: (hub) =>
					appView(h, hub, {
						shelf: () => [ShelfPage(h, { key: "shelf", props: {} })],
						room: (target) => [
							RoomPage(h, { key: `room:${target}`, props: { work: target } }),
						],
						desk: () => [],
						author: () => [],
						account: () => [],
						auth: () => [],
					}),
			}),
	});

describe("personal imports on the shelf", () => {
	it("joins imports with shared books, filters by kind and stays off the nightstand until opened", () => {
		const shared = hubSharedAs(readerBea, {
			shelf: Option.some(SHARED_SHELF),
			imports: Option.some({
				items: {
					[ESSAY_WORK]: ESSAY_ENTRY,
					[POST_WORK]: POST_ENTRY,
				},
			}),
			importMeta: { [ESSAY_WORK]: ESSAY_META },
		});

		const books = booksOf(shared);
		const essay = books.find((book) => book.id === ESSAY_ID);
		const post = books.find((book) => book.id === POST_ID);

		assert.strictEqual(books.length, 3);
		assert.isDefined(essay);
		assert.isTrue(essay.isPersonal);
		assert.isFalse(essay.hasCover);
		assert.strictEqual(essay.title, "On Walking Far");
		assert.strictEqual(essay.author, "Clara Reed");
		assert.strictEqual(essay.state, "ready");
		assert.deepStrictEqual(essay.importKind, Option.some("article"));
		assert.isDefined(post);
		assert.strictEqual(post.state, "copying");

		const chips = new Set(chipsOf(books, "all").map((chip) => chip.filter));

		assert.isTrue(chips.has("books"));
		assert.isTrue(chips.has("articles"));
		assert.isTrue(chips.has("posts"));
		assert.isTrue(chips.has("documents"));

		const articlesSift = {
			isOnline: true,
			shelfUi: {
				query: "",
				sort: "title" as const,
				filter: "articles" as const,
				showAllOffline: false,
			},
		};

		assert.deepStrictEqual(
			listedBooks(articlesSift, books).map((book) => book.id),
			[ESSAY_ID]
		);
		assert.deepStrictEqual(nightstandBooks(articlesSift, books), []);

		const libraryOnly = listedBooks(
			{
				isOnline: true,
				shelfUi: {
					query: "",
					sort: "title",
					filter: "books",
					showAllOffline: false,
				},
			},
			books
		);

		assert.deepStrictEqual(
			libraryOnly.map((book) => book.id),
			[CARL]
		);

		const byAuthor = listedBooks(
			{
				isOnline: true,
				shelfUi: {
					query: "Clara",
					sort: "title",
					filter: "all",
					showAllOffline: false,
				},
			},
			books
		);

		assert.deepStrictEqual(
			byAuthor.map((book) => book.id),
			[ESSAY_ID]
		);
	});
});

describe("account isolation and offline cache scoping", () => {
	it.effect(
		"returns only the signed-in reader's private kept copies and clears other accounts on switch or sign-out",
		() =>
			Effect.gen(function* () {
				const memoryCaches = installMemoryCaches();
				const store = memoryStorage();

				const previousStorage = Object.getOwnPropertyDescriptor(
					globalThis,
					"localStorage"
				);

				Object.defineProperty(globalThis, "localStorage", {
					value: store,
					configurable: true,
					writable: true,
				});

				try {
					const carlJson = yield* Schema.encodeEffect(DeviceCopyJson)({
						title: "Dungeon Crawler Carl",
						author: "Matt Dinniman",
						bytes: 100,
					});

					const adaJson = yield* Schema.encodeEffect(DeviceCopyJson)({
						title: "Ada Essay",
						author: "Clara Reed",
						bytes: 50,
					});

					const beaJson = yield* Schema.encodeEffect(DeviceCopyJson)({
						title: "Bea Post",
						author: "Bea",
						bytes: 40,
					});

					const sharedCache = yield* Effect.promise(
						async () => await caches.open(cacheOf(CARL))
					);

					yield* Effect.promise(async () => {
						await sharedCache.put(recordOf(CARL), new Response(carlJson));
					});

					const adaCache = yield* Effect.promise(
						async () => await caches.open(privateCacheOf(ADA_ID, ESSAY_WORK))
					);

					yield* Effect.promise(async () => {
						await adaCache.put(
							recordOf(ESSAY_WORK, ADA_ID),
							new Response(adaJson)
						);
					});

					const beaCache = yield* Effect.promise(
						async () => await caches.open(privateCacheOf(BEA_ID, POST_WORK))
					);

					yield* Effect.promise(async () => {
						await beaCache.put(
							recordOf(POST_WORK, BEA_ID),
							new Response(beaJson)
						);
					});

					const adaCopies = yield* savedCopiesFor(Option.some(ADA_ID));
					const beaCopies = yield* savedCopiesFor(Option.some(BEA_ID));
					const signedOutCopies = yield* savedCopiesFor(Option.none());

					assert.deepStrictEqual(Object.keys(adaCopies).toSorted(), [
						CARL,
						ESSAY_WORK,
					]);
					assert.deepStrictEqual(Object.keys(beaCopies).toSorted(), [
						CARL,
						POST_WORK,
					]);
					assert.deepStrictEqual(Object.keys(signedOutCopies), [CARL]);

					yield* saveLastRoom(ESSAY_ID);
					yield* clearPrivateDeviceData(BEA_ID);

					const afterSwitch = yield* Effect.promise(
						async () => await caches.keys()
					);

					assert.isFalse(
						afterSwitch.includes(privateCacheOf(ADA_ID, ESSAY_WORK))
					);
					assert.isTrue(
						afterSwitch.includes(privateCacheOf(BEA_ID, POST_WORK))
					);
					assert.isTrue(afterSwitch.includes(cacheOf(CARL)));
					assert.deepStrictEqual(yield* savedLastRoom, Option.none());

					yield* saveLastRoom(CARL);
					yield* clearPrivateDeviceData();

					const afterSignOut = yield* Effect.promise(
						async () => await caches.keys()
					);

					const appCache = yield* Effect.promise(
						async () => await caches.open("app")
					);

					const storedReader = yield* Effect.promise(
						async () => await appCache.match("/_prosody_active_reader")
					);

					assert.deepStrictEqual(afterSignOut.filter(isPrivateCache), []);
					assert.isTrue(afterSignOut.includes(cacheOf(CARL)));
					assert.isUndefined(storedReader);
					assert.deepStrictEqual(yield* savedLastRoom, Option.some(CARL));
				} finally {
					memoryCaches.restore();

					if (previousStorage === undefined) {
						Reflect.deleteProperty(globalThis, "localStorage");
					} else {
						Object.defineProperty(globalThis, "localStorage", previousStorage);
					}
				}
			})
	);

	it("clears imports, metadata and private copies on sign-out and cross-tab auth changes", () => {
		const model = hubModelAs(readerBea, {
			imports: Option.some({ items: { [ESSAY_WORK]: ESSAY_ENTRY } }),
			importMeta: { [ESSAY_WORK]: ESSAY_META },
			copies: {
				[CARL]: { title: "Carl", author: "Matt", bytes: 10 },
				[ESSAY_ID]: { title: "On Walking Far", author: "Clara", bytes: 5 },
			},
		});

		const signedOut = hubUpdate(
			model,
			HubMessage.ReceivedMe({ me: meAs(Option.none()) }),
			[]
		);

		assert.isTrue(AuthState.guards.SignedOut(signedOut.model.auth));
		assert.deepStrictEqual(signedOut.model.imports, Option.none());
		assert.deepStrictEqual(signedOut.model.importMeta, {});
		assert.deepStrictEqual(Object.keys(signedOut.model.copies), [CARL]);
		assert.isTrue(namesOf(signedOut.commands).includes("ClearPrivateData"));

		const otherTabOutOnline = hubUpdate(
			model,
			HubMessage.OtherTabChangedAuth({ reader: null }),
			[]
		);

		assert.deepStrictEqual(namesOf(otherTabOutOnline.commands), ["FetchMe"]);

		const otherTabOutOffline = hubUpdate(
			{
				...model,
				isOnline: false,
				copying: Option.some({
					work: ESSAY_ID,
					title: "On Walking Far",
					author: "Clara Reed",
					done: 1,
					of: 2,
					drops: 0,
					problem: null,
				}),
			},
			HubMessage.OtherTabChangedAuth({ reader: null }),
			[]
		);

		assert.deepStrictEqual(otherTabOutOffline.model.imports, Option.none());
		assert.deepStrictEqual(otherTabOutOffline.model.importMeta, {});
		assert.deepStrictEqual(otherTabOutOffline.model.copying, Option.none());
		assert.isTrue(
			namesOf(otherTabOutOffline.commands).includes("LeaveSignedOut")
		);

		const alreadySignedOut = hubUpdate(
			signedOutHubModel(),
			HubMessage.OtherTabChangedAuth({ reader: null }),
			[]
		);

		assert.deepStrictEqual(alreadySignedOut.commands, []);

		const otherTabSwitch = hubUpdate(
			model,
			HubMessage.OtherTabChangedAuth({ reader: adminAda.id }),
			[]
		);

		assert.deepStrictEqual(namesOf(otherTabSwitch.commands), ["FetchMe"]);
	});

	it.effect(
		"clears an interrupted private download after reload only when its reader loses the import",
		() =>
			Effect.gen(function* () {
				const { restore } = installMemoryCaches();

				try {
					const partial = privateCacheOf(BEA_ID, ESSAY_WORK);

					const retained = [
						privateCacheOf(BEA_ID, POST_WORK),
						privateCacheOf(ADA_ID, ESSAY_WORK),
						cacheOf(CARL),
					];

					yield* Effect.promise(async () => {
						await Promise.all(
							[partial, ...retained].map(async (name) => {
								const cache = await caches.open(name);
								await cache.put("/contents.json", new Response("{}"));
							})
						);
					});
					const copies = yield* savedCopiesFor(Option.some(BEA_ID));
					assert.deepStrictEqual(copies, {});

					const reloaded = hubModelAs(readerBea, {
						copies,
						copying: Option.none(),
					});

					const unloaded = hubUpdate(
						reloaded,
						HubMessage.ReceivedImports({ state: Option.none(), cursor: 0 }),
						[]
					);

					assert.deepStrictEqual(unloaded.commands, []);

					const removed = hubUpdate(
						reloaded,
						HubMessage.ReceivedImports({
							state: Option.some({ items: {} }),
							cursor: 1,
						}),
						[]
					);

					assert.deepStrictEqual(namesOf(removed.commands), [
						"PrunePrivateCopies",
					]);
					yield* prunePrivateCopies(BEA_ID, [POST_WORK]);
					assert.deepStrictEqual(
						yield* Effect.promise(async () => await caches.keys()),
						retained
					);
				} finally {
					restore();
				}
			})
	);

	it("drops a first download removed elsewhere and ignores a late completion", () => {
		const copy = { title: "On Walking Far", author: "Clara", bytes: 5 };

		const model = hubModelAs(readerBea, {
			imports: Option.some({ items: { [ESSAY_WORK]: ESSAY_ENTRY } }),
			importMeta: { [ESSAY_WORK]: ESSAY_META },
			copies: {},
			copying: Option.some({
				work: ESSAY_ID,
				title: copy.title,
				author: copy.author,
				done: 0,
				of: 0,
				drops: 0,
				problem: null,
			}),
		});

		const stopped = hubUpdate(model, HubMessage.StoppedCopy(), []);
		assert.deepStrictEqual(namesOf(stopped.commands), ["DropCopy"]);

		const completed = hubUpdate(
			stopped.model,
			HubMessage.KeptCopy({ work: ESSAY_ID, copy }),
			[]
		);

		assert.isUndefined(completed.model.copies[ESSAY_ID]);

		const afterStop = hubUpdate(
			completed.model,
			HubMessage.ReceivedImports({
				state: Option.some({ items: {} }),
				cursor: 1,
			}),
			[]
		);

		assert.deepStrictEqual(namesOf(afterStop.commands), ["PrunePrivateCopies"]);

		const removed = hubUpdate(
			model,
			HubMessage.ReceivedImports({
				state: Option.some({ items: {} }),
				cursor: 1,
			}),
			[]
		);

		assert.deepStrictEqual(removed.model.copying, Option.none());
		assert.deepStrictEqual(namesOf(removed.commands), ["PrunePrivateCopies"]);
		assert.isUndefined(removed.model.importMeta[ESSAY_WORK]);

		const late = hubUpdate(
			removed.model,
			HubMessage.KeptCopy({ work: ESSAY_ID, copy }),
			[]
		);

		assert.isUndefined(late.model.copies[ESSAY_ID]);
	});

	it("waits for removal confirmation before clearing metadata and prunes orphaned kept copies", () => {
		const model = hubModelAs(readerBea, {
			imports: Option.some({ items: { [ESSAY_WORK]: ESSAY_ENTRY } }),
			importMeta: { [ESSAY_WORK]: ESSAY_META },
			copies: {
				[CARL]: { title: "Carl", author: "Matt", bytes: 10 },
				[ESSAY_ID]: { title: "On Walking Far", author: "Clara", bytes: 5 },
			},
			copying: Option.some({
				work: ESSAY_ID,
				title: "On Walking Far",
				author: "Clara",
				done: 1,
				of: 2,
				drops: 0,
				problem: null,
			}),
		});

		const stamped = hubUpdate(
			model,
			HubMessage.StampedRemoveImport({ target: ESSAY_WORK, at: 5000 }),
			[]
		);

		assert.isDefined(stamped.model.importMeta[ESSAY_WORK]);
		assert.isDefined(stamped.model.copies[ESSAY_ID]);
		assert.deepStrictEqual(namesOf(stamped.commands), ["RemoveImport"]);

		const rejected = hubUpdate(
			stamped.model,
			HubMessage.RemovedImportAnswered({
				work: ESSAY_WORK,
				failure: Option.some("Rejected"),
			}),
			[]
		);

		assert.isDefined(rejected.model.importMeta[ESSAY_WORK]);
		assert.isDefined(rejected.model.copies[ESSAY_ID]);

		const accepted = hubUpdate(
			stamped.model,
			HubMessage.RemovedImportAnswered({
				work: ESSAY_WORK,
				failure: Option.none(),
			}),
			[]
		);

		assert.isUndefined(accepted.model.importMeta[ESSAY_WORK]);
		assert.isUndefined(accepted.model.copies[ESSAY_ID]);
		assert.deepStrictEqual(accepted.model.copying, Option.none());
		assert.deepStrictEqual(namesOf(accepted.commands), ["DropCopy"]);

		const pruned = hubUpdate(
			model,
			HubMessage.ReceivedImports({
				state: Option.some({ items: {} }),
				cursor: 1,
			}),
			[]
		);

		assert.deepStrictEqual(Object.keys(pruned.model.copies), [CARL]);
		assert.deepStrictEqual(pruned.model.copying, Option.none());
		assert.deepStrictEqual(namesOf(pruned.commands), ["PrunePrivateCopies"]);

		const lateMeta = hubUpdate(
			signedOutHubModel(),
			HubMessage.ReceivedImportMeta({ items: { [ESSAY_WORK]: ESSAY_META } }),
			[]
		);

		assert.deepStrictEqual(lateMeta.model.importMeta, {});
	});
});

describe("private reading room metadata", () => {
	it("keeps article paths and queries out of player credits and older offline copies", () => {
		const source = "https://www.river.example/walking?token=secret";

		const hub = hubSharedAs(readerBea, {
			importMeta: { [ESSAY_WORK]: { ...ESSAY_META, byline: null, source } },
			copies: {
				[ESSAY_ID]: { title: ESSAY_META.title, author: source, bytes: 5 },
			},
		});

		for (const model of [hub, { ...hub, importMeta: {} }]) {
			assert.deepStrictEqual(
				entryOf(model, ESSAY_ID),
				Option.some({ title: ESSAY_META.title, author: "river.example" })
			);
		}
	});

	it("leaves the room when another device removes its import", () => {
		const was = hubSharedAs(readerBea, {
			imports: Option.some({ items: { [ESSAY_WORK]: ESSAY_ENTRY } }),
		});

		const removed = { ...was, imports: Option.some({ items: {} }) };
		const room = roomOf(ESSAY_ID, false, 1);
		assert.deepStrictEqual(hubChanged(was, removed, room)[1], closing);
		assert.deepStrictEqual(
			hubChanged(was, { ...was, imports: Option.none() }, room)[1],
			[]
		);
	});

	it("resolves import title, byline and preparing state without shared shelf entries", () => {
		const hub = hubSharedAs(readerBea, {
			imports: Option.some({
				items: {
					[ESSAY_WORK]: ESSAY_ENTRY,
					[POST_WORK]: POST_ENTRY,
				},
			}),
			importMeta: { [ESSAY_WORK]: ESSAY_META },
		});

		assert.deepStrictEqual(
			entryOf(hub, ESSAY_ID),
			Option.some({
				title: "On Walking Far",
				author: "Clara Reed",
			})
		);
		assert.isFalse(
			isPreparing(hub, {
				...roomOf(ESSAY_ID, false, 1),
				book: Book.Unmade({ phase: "aligning" }),
			})
		);
		assert.isTrue(
			isPreparing(hub, {
				...roomOf(POST_ID, false, 1),
				book: Book.Unmade({ phase: "aligning" }),
			})
		);
		assert.isFalse(isAlone(hub, ESSAY_ID));
	});
});

const savedCommands: Array<string> = [];

const uploadKeys: Array<string | null> = [];

it.layer(
	appTestLayers({
		url: "/",
		reader: {
			perform: (command, commandId) => {
				savedCommands.push(command.tag);

				return outcomeOfCall(command, commandId, Effect.succeed(RECEIPT));
			},
		},
		imports: {
			upload: (input) =>
				Effect.sync(() => {
					uploadKeys.push(input.retryKey);

					return STAGED_ESSAY;
				}),
			metadata: Effect.succeed({}),
		},
	}),
	{ buildPerTest: true }
)("Add to Prosody flow on the shelf", (test) => {
	test.effect(
		"previews pasted Markdown, preserves draft on back, and saves",
		() =>
			Effect.gen(function* () {
				savedCommands.length = 0;
				uploadKeys.length = 0;

				const play = yield* HtmlPlay.make(seededShelfOf(), {});

				yield* play.click(
					HtmlLocator.role("button", { name: "Add to Prosody" })
				);
				yield* play
					.expect(HtmlLocator.role("heading", { name: "Add to Prosody" }))
					.toExist();

				yield* play.click(HtmlLocator.role("button", { name: "Text or file" }));
				yield* play.type(
					HtmlLocator.label("Text or Markdown"),
					"# On Walking Far\n\nWalking clears the mind."
				);
				yield* play.click(HtmlLocator.role("button", { name: "Preview" }));

				yield* play
					.expect(HtmlLocator.role("heading", { name: "Review before saving" }))
					.toExist();
				yield* play.expect(Locator.text("On Walking Far")).toExist();
				yield* play
					.expect(Locator.text("3 sentences · Private to you"))
					.toExist();

				yield* play.click(HtmlLocator.role("button", { name: "Back to edit" }));
				yield* play
					.expect(HtmlLocator.role("heading", { name: "Add to Prosody" }))
					.toExist();

				yield* play.click(HtmlLocator.role("button", { name: "Preview" }));
				yield* play.click(
					HtmlLocator.role("button", { name: "Save to shelf" })
				);

				yield* play
					.expect(HtmlLocator.role("heading", { name: "Review before saving" }))
					.toBeAbsent();

				assert.deepStrictEqual(savedCommands, ["SaveImport"]);
				assert.strictEqual(uploadKeys.length, 2);
				assert.strictEqual(uploadKeys[0], uploadKeys[1]);
				assert.isTrue((uploadKeys[0] ?? "").length >= 16);

				const remountedSameSession = yield* HtmlPlay.make(seededShelfOf(), {});

				yield* remountedSameSession.click(
					HtmlLocator.role("button", { name: "Add to Prosody" })
				);
				yield* remountedSameSession.click(
					HtmlLocator.role("button", { name: "Text or file" })
				);
				yield* remountedSameSession.type(
					HtmlLocator.label("Text or Markdown"),
					"Another essay after returning from a room."
				);
				yield* remountedSameSession.click(
					HtmlLocator.role("button", { name: "Preview" })
				);

				assert.strictEqual(uploadKeys.length, 3);
				assert.notStrictEqual(uploadKeys[2], uploadKeys[0]);
			})
	);
});

it.layer(
	appTestLayers({
		url: "/",
		imports: {
			upload: () =>
				Effect.fail(
					new ImportApiError({
						reason: "The text is too large to import",
						status: 413,
					})
				),
		},
	}),
	{ buildPerTest: true }
)("Add to Prosody upload failure", (test) => {
	test.effect("shows the error alert and preserves the user's draft", () =>
		Effect.gen(function* () {
			const play = yield* HtmlPlay.make(seededShelfOf(), {});

			yield* play.click(HtmlLocator.role("button", { name: "Add to Prosody" }));
			yield* play.click(HtmlLocator.role("button", { name: "Text or file" }));
			yield* play.type(
				HtmlLocator.label("Text or Markdown"),
				"Draft paragraph worth keeping."
			);
			yield* play.click(HtmlLocator.role("button", { name: "Preview" }));

			yield* play
				.expect(HtmlLocator.role("alert"))
				.toHaveText("The text is too large to import");
			yield* play
				.expect(HtmlLocator.role("heading", { name: "Add to Prosody" }))
				.toExist();
		})
	);
});

const ARTICLE_LINK = "https://www.river.example/walking?token=1";

const STAGED_ARTICLE: StagedImport = {
	...STAGED_ESSAY,
	format: "html",
	preview: {
		...STAGED_ESSAY.preview,
		source: ARTICLE_LINK,
		format: "html",
		images: 2,
		missingImages: 1,
	},
};

const capturedLinks: Array<string> = [];

const capturedKeys: Array<string> = [];

it.layer(
	appTestLayers({
		url: "/",
		reader: {
			perform: (command, commandId) => {
				savedCommands.push(command.tag);

				return outcomeOfCall(command, commandId, Effect.succeed(RECEIPT));
			},
		},
		imports: {
			capture: ({ url, retryKey }) =>
				Effect.suspend(() => {
					capturedLinks.push(url);
					capturedKeys.push(retryKey);

					return url.includes("locked")
						? Effect.fail(
								new ImportApiError({
									reason: "That page asks for an account or a subscription.",
									status: 422,
								})
							)
						: Effect.succeed(STAGED_ARTICLE);
				}),
		},
	}),
	{ buildPerTest: true }
)("saving an article from a link", (test) => {
	test.effect("previews the article and its source before saving", () =>
		Effect.gen(function* () {
			savedCommands.length = 0;
			capturedLinks.length = 0;

			const play = yield* HtmlPlay.make(seededShelfOf(), {});

			yield* play.click(HtmlLocator.role("button", { name: "Add to Prosody" }));
			yield* play.click(HtmlLocator.role("button", { name: "Preview" }));
			yield* play
				.expect(HtmlLocator.role("alert"))
				.toHaveText("Paste a link first.");

			yield* play.type(
				HtmlLocator.label("Article link"),
				"www.river.example/walking?token=1"
			);
			yield* play.click(HtmlLocator.role("button", { name: "Preview" }));

			assert.deepStrictEqual(capturedLinks, [ARTICLE_LINK]);

			yield* play
				.expect(HtmlLocator.role("heading", { name: "Review before saving" }))
				.toExist();
			yield* play
				.expect(HtmlLocator.role("link", { name: "river.example" }))
				.toExist();
			yield* play
				.expect(Locator.text("3 sentences · 2 images · Private to you"))
				.toExist();
			yield* play
				.expect(
					Locator.text(
						"1 image could not be saved. Any caption or description is kept."
					)
				)
				.toExist();
			assert.deepStrictEqual(savedCommands, []);

			yield* play.click(HtmlLocator.role("button", { name: "Save to shelf" }));

			assert.deepStrictEqual(savedCommands, ["SaveImport"]);
		})
	);

	test.effect("offers pasting when a link fails and keeps its address", () =>
		Effect.gen(function* () {
			capturedKeys.length = 0;

			const play = yield* HtmlPlay.make(seededShelfOf(), {});

			yield* play.click(HtmlLocator.role("button", { name: "Add to Prosody" }));
			yield* play.type(
				HtmlLocator.label("Article link"),
				"https://locked.example/a"
			);
			yield* play.click(HtmlLocator.role("button", { name: "Preview" }));
			yield* play
				.expect(HtmlLocator.role("alert"))
				.toHaveText("That page asks for an account or a subscription.");

			yield* play.click(HtmlLocator.role("button", { name: "Preview" }));

			assert.strictEqual(capturedKeys.length, 2);
			assert.strictEqual(capturedKeys[0], capturedKeys[1]);

			yield* play.click(
				HtmlLocator.role("button", { name: "Paste the text instead" })
			);
			yield* play.expect(HtmlLocator.label("Text or Markdown")).toExist();
			yield* play
				.expect(HtmlLocator.label("Source (optional)"))
				.toHaveValue("https://locked.example/a");
			yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
		})
	);
});

describe("naming where an import came from", () => {
	it("shows the site for a link and leaves other sources as written", () => {
		const source = "https://www.river.example/walking?token=secret";

		assert.strictEqual(sourceNameOf(source), "river.example");
		assert.strictEqual(sourceNameOf("Field Notes"), "Field Notes");
		assert.isNull(sourceNameOf(null));
		assert.strictEqual(creditOf({ byline: null, source }), "river.example");
		assert.strictEqual(
			creditOf({ byline: "Clara Reed", source }),
			"Clara Reed"
		);
	});
});

const removedCommands: Array<string> = [];

it.layer(
	appTestLayers({
		url: `/read/${ESSAY_WORK}`,
		reader: {
			perform: (command, commandId) => {
				removedCommands.push(command.tag);

				return outcomeOfCall(command, commandId, Effect.succeed(RECEIPT));
			},
		},
		copies: {
			open: () =>
				Effect.succeedSome({ contents: textContents(), timeline: [] }),
			section: () => Effect.succeed('<p><span id="ps-1">Hello.</span></p>'),
		},
	}),
	{ buildPerTest: true }
)("opening and removing a personal import", (test) => {
	test.effect(
		"shows private menu options, removes on confirmation, and returns to shelf",
		() =>
			Effect.gen(function* () {
				removedCommands.length = 0;

				const play = yield* HtmlPlay.make(seededRoomOf(ESSAY_ID), {});

				yield* play.expect(Locator.attr("id", "room-main")).toExist();
				yield* play.expect(Locator.text("On Walking Far")).toExist();

				yield* play.click(HtmlLocator.role("button", { name: "Book menu" }));
				yield* play
					.expect(HtmlLocator.role("button", { name: "Remake copy" }))
					.toBeAbsent();
				yield* play.click(
					HtmlLocator.role("button", { name: "Remove from shelf…" })
				);

				yield* play
					.expect(
						HtmlLocator.role("heading", { name: "Remove On Walking Far?" })
					)
					.toExist();
				yield* play.click(HtmlLocator.role("button", { name: "Remove" }));

				assert.isTrue(removedCommands.includes("RemoveImport"));
				assert.strictEqual(yield* urlNow, "/");
			})
	);
});

const failedRemoveCommands: Array<string> = [];

const FAILED_ENTRY: PersonalImportEntry = {
	...ESSAY_ENTRY,
	status: "failed",
	revision: null,
	error: "its text has no sentences to read",
};

it.layer(
	appTestLayers({
		url: `/read/${ESSAY_WORK}`,
		reader: {
			perform: (command, commandId) => {
				failedRemoveCommands.push(command.tag);

				return outcomeOfCall(command, commandId, Effect.succeed(RECEIPT));
			},
		},
		copies: {
			open: () => Effect.succeedNone,
		},
	}),
	{ buildPerTest: true }
)("a failed personal import in the reading room", (test) => {
	test.effect(
		"opens from the shelf, omits realign, shows failure details and removes on confirmation",
		() =>
			Effect.gen(function* () {
				failedRemoveCommands.length = 0;

				const shared = hubSharedAs(adminAda, {
					imports: Option.some({ items: { [ESSAY_WORK]: FAILED_ENTRY } }),
					importMeta: { [ESSAY_WORK]: ESSAY_META },
				});

				const card = booksOf(shared).find((book) => book.id === ESSAY_ID);

				assert.isDefined(card);
				assert.isTrue(card.opens);

				const play = yield* HtmlPlay.make(
					seededRoomOf(ESSAY_ID, {
						imports: Option.some({ items: { [ESSAY_WORK]: FAILED_ENTRY } }),
					}),
					{}
				);

				yield* play.expect(Locator.text("Import failed")).toExist();
				yield* play
					.expect(Locator.text("its text has no sentences to read"))
					.toExist();
				yield* play
					.expect(HtmlLocator.role("button", { name: "Align it again" }))
					.toBeAbsent();
				yield* play.click(
					HtmlLocator.role("button", { name: "Remove from shelf…" })
				);
				yield* play.click(HtmlLocator.role("button", { name: "Remove" }));

				assert.isTrue(failedRemoveCommands.includes("RemoveImport"));
				assert.strictEqual(yield* urlNow, "/");
			})
	);
});

const offlinePrivate = { navigation: navigationLog(), meCalls: 0 };

it.layer(
	appTestLayers({
		url: `/read/${ESSAY_WORK}`,
		navigation: offlinePrivate.navigation,
		auth: {
			me: Effect.sync(() => {
				offlinePrivate.meCalls += 1;

				return meAs(Option.some(readerBea));
			}),
		},
		copies: {
			open: () =>
				Effect.succeedSome({ contents: textContents(), timeline: [] }),
			section: () => Effect.succeed('<p><span id="ps-1">Offline.</span></p>'),
		},
	}),
	{ buildPerTest: true }
)("an offline cold launch in a kept personal import", (test) => {
	test.effect(
		"opens the kept private copy as the saved reader without asking",
		() =>
			Effect.gen(function* () {
				offlinePrivate.meCalls = 0;
				yield* TestHost.setOnline(false);

				const play = yield* HtmlPlay.make(
					App,
					propsWith(
						flagsAs(readerBea, {
							isOnline: false,
							copies: {
								[WorkId.make(ESSAY_WORK)]: {
									title: "On Walking Far",
									author: "Clara Reed",
									bytes: 2048,
								},
							},
						})
					)
				);

				yield* play.expect(Locator.attr("id", "room-main")).toExist();
				yield* play.expect(Locator.text("On Walking Far")).toExist();
				yield* play
					.expect(HtmlLocator.role("heading", { name: "Sign in" }))
					.toBeAbsent();

				assert.strictEqual(yield* urlNow, `/read/${ESSAY_WORK}`);
				assert.strictEqual(offlinePrivate.meCalls, 0);
			})
	);
});
