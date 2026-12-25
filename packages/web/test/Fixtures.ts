import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Effect, Layer, Option, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { HttpClientRequest } from "effect/http";
import { Query, Router } from "effect/ui";
import { TestHost } from "effect/ui/testing";

import { AccountCommands, AccountQueries } from "../src/AccountQueries.ts";
import { DEFAULT_APPEARANCE, DEFAULT_SHELF_LAYOUT } from "../src/Appearance.ts";
import { AuthApi } from "../src/AuthApi.ts";
import { AuthCommands, CheckInvite } from "../src/AuthCommands.ts";
import { CatalogueApi } from "../src/CatalogueApi.ts";
import { CatalogueQueries } from "../src/CatalogueQueries.ts";
import { CopyCommands, CopyFiles } from "../src/Copy.ts";
import {
	HardNavigation,
	HardNavigationCommands,
} from "../src/HardNavigation.ts";
import { hubShared } from "../src/Hub.ts";
import type { HubModel, HubShared } from "../src/HubContract.ts";
import { ImportApi, ImportCommands } from "../src/ImportApi.ts";
import { AuthState, Book } from "../src/Model.ts";
import type { AuthUser, Flags } from "../src/Model.ts";
import {
	AbandonGrab,
	CommandLedger,
	CorrectTitle,
	DismissAuthorRelease,
	FinishBook,
	GrabRelease,
	KeepPlace,
	OpenBook,
	outcomeOfCall,
	RealignNarration,
	ReaderClient,
	ReleasePayload,
	RemakeCopy,
	RemoveImport,
	ResumeGrab,
	SaveImport,
	SearchAgain,
	SetAside,
	UnwatchAuthor,
	WantBook,
	WatchAuthor,
	WithdrawWant,
} from "../src/Prosody.ts";
import type { RoomPageModel } from "../src/Room.ts";
import type { Room } from "../src/RoomContract.ts";
import { AppRoute } from "../src/Route.ts";
import { roomOf } from "../src/Steps.ts";
import { signedInAs } from "./Readers.ts";

export const SESSION = "s";

export const RECEIPT = { stream: "Reading/u-ada:w-alice", version: 7 };

export const ALICE = WorkId.make("w-alice");

export const CARL = WorkId.make("w-carl");

export const baseFlags: Flags = {
	session: SESSION,
	isOnline: true,
	reader: Option.none(),
	places: {},
	copies: {},
	unfinished: Option.none(),
	mayClearCopies: false,
	appearance: DEFAULT_APPEARANCE,
	shelfLayout: DEFAULT_SHELF_LAYOUT,
	systemDark: false,
	rate: 1,
	canShare: false,
};

export const flagsAs = (
	user: AuthUser,
	overrides: Partial<Flags> = {}
): Flags => ({
	...baseFlags,
	reader: Option.some(user),
	...overrides,
});

export const baseHubModel: HubModel = {
	session: SESSION,
	route: AppRoute.Shelf(),
	auth: AuthState.Checking(),
	savedReader: Option.none(),
	placesReader: Option.none(),
	isOnline: true,
	socketStale: false,
	places: {},
	copies: {},
	copying: Option.none(),
	mayClearCopies: false,
	appearance: DEFAULT_APPEARANCE,
	systemDark: false,
	rate: 1,
	shelfLayout: DEFAULT_SHELF_LAYOUT,
	shelf: Option.none(),
	hasAnswered: false,
	error: Option.none(),
	nightstand: Option.none(),
	wanted: Option.none(),
	imports: Option.none(),
	importMeta: {},
	canShare: false,
	roomAnswer: Option.none(),
	commandIds: { session: SESSION, sent: 0 },
	toast: Option.none(),
	announcement: "",
};

export const baseHubShared: HubShared = hubShared(baseHubModel);

export const hubModelAs = (
	user: AuthUser,
	overrides: Partial<HubModel> = {}
): HubModel => ({
	...baseHubModel,
	...signedInAs(user),
	savedReader: Option.some(user),
	...overrides,
});

export const hubSharedAs = (
	user: AuthUser,
	overrides: Partial<HubModel> = {}
): HubShared => hubShared(hubModelAs(user, overrides));

export const signedOutHubModel = (
	overrides: Partial<HubModel> = {}
): HubModel => ({
	...baseHubModel,
	auth: AuthState.SignedOut({
		setupRequired: false,
		localAuth: true,
		oidc: Option.none(),
	}),
	...overrides,
});

export const routeAt = (path: string): AppRoute =>
	Option.getOrElse(AppRoute.parse(path), () =>
		AppRoute.NotFound({ params: { "*": path.replace(/^\//u, "") } })
	);

export const audioContents = (overrides: Partial<Contents> = {}): Contents => ({
	audio: "audio.m4b",
	sections: [],
	chapters: [],
	cover: null,
	pictures: [],
	headings: [],
	assets: [],
	synced: true,
	...overrides,
});

export const textContents = (overrides: Partial<Contents> = {}): Contents =>
	audioContents({
		audio: null,
		sections: [{ path: "OEBPS/ch1.xhtml", title: "One", sentences: 2 }],
		...overrides,
	});

export interface OpenRoomOptions {
	readonly contents?: Contents;
	readonly timeline?: Timeline;
	readonly room?: Partial<Room>;
}

export const openRoomFixture = (
	work: WorkId = CARL,
	options: OpenRoomOptions = {}
): Room => ({
	...roomOf(work, false, 1),
	book: Book.Open({
		contents: options.contents ?? audioContents(),
		timeline: options.timeline ?? [],
	}),
	...options.room,
});

export const roomPageModel = (
	room: Room,
	seen: Option.Option<HubShared> = Option.none()
): RoomPageModel => ({ room, seen });

export interface ReaderLog {
	readonly sent: Array<string>;
}

export const readerLog = (): ReaderLog => ({ sent: [] });

export type ReaderClientService = Parameters<typeof ReaderClient.of>[0];

export const stubReaderClient = (
	overrides: Partial<ReaderClientService> = {},
	log: ReaderLog = readerLog()
) =>
	Layer.succeed(
		ReaderClient,
		ReaderClient.of({
			perform: (command, commandId) => {
				log.sent.push(commandId);

				return outcomeOfCall(command, commandId, Effect.succeed(RECEIPT));
			},
			watch: () => Stream.never,
			...overrides,
		})
	);

export const domainCommandsWith = <E, R>(
	reader: Layer.Layer<ReaderClient, E, R>
) =>
	Layer.mergeAll(
		WantBook.layer,
		WithdrawWant.layer,
		SearchAgain.layer,
		CorrectTitle.layer,
		GrabRelease.layer,
		ResumeGrab.layer,
		AbandonGrab.layer,
		ReleasePayload.layer,
		WatchAuthor.layer,
		UnwatchAuthor.layer,
		DismissAuthorRelease.layer,
		RealignNarration.layer,
		RemakeCopy.layer,
		SaveImport.layer,
		RemoveImport.layer,
		KeepPlace.layer,
		OpenBook.layer,
		FinishBook.layer,
		SetAside.layer
	).pipe(Layer.provideMerge(Layer.mergeAll(reader, CommandLedger.layer)));

export type AuthApiService = Parameters<typeof AuthApi.of>[0];

const notStubbed = (operation: string) =>
	Effect.die(`AuthApi.${operation} is not stubbed`);

export const stubAuthApi = (overrides: Partial<AuthApiService> = {}) =>
	Layer.succeed(
		AuthApi,
		AuthApi.of({
			me: notStubbed("me"),
			setup: () => notStubbed("setup"),
			login: () => notStubbed("login"),
			register: () => notStubbed("register"),
			logout: Effect.void,
			sessions: Effect.succeed([]),
			renameSession: () => notStubbed("renameSession"),
			revokeSession: () => Effect.void,
			invites: Effect.succeed([]),
			createInvite: () => notStubbed("createInvite"),
			revokeInvite: () => Effect.void,
			checkInvite: () => notStubbed("checkInvite"),
			users: Effect.succeed([]),
			updateRole: () => notStubbed("updateRole"),
			removeUser: () => Effect.void,
			...overrides,
		})
	);

export type CatalogueApiService = Parameters<typeof CatalogueApi.of>[0];

export const stubCatalogueApi = (
	overrides: Partial<CatalogueApiService> = {}
) =>
	Layer.succeed(
		CatalogueApi,
		CatalogueApi.of({
			search: () => Effect.die("CatalogueApi.search is not stubbed"),
			author: () => Effect.die("CatalogueApi.author is not stubbed"),
			resolveAuthor: () =>
				Effect.die("CatalogueApi.resolveAuthor is not stubbed"),
			...overrides,
		})
	);

export type ImportApiService = Parameters<typeof ImportApi.of>[0];

export const stubImportApi = (overrides: Partial<ImportApiService> = {}) =>
	Layer.succeed(
		ImportApi,
		ImportApi.of({
			upload: () => Effect.die("ImportApi.upload is not stubbed"),
			uploadPdf: () => Effect.die("ImportApi.uploadPdf is not stubbed"),
			capture: () => Effect.die("ImportApi.capture is not stubbed"),
			metadata: Effect.succeed({}),
			...overrides,
		})
	);

export type CopyFilesService = Parameters<typeof CopyFiles.of>[0];

export const stubCopyFiles = (overrides: Partial<CopyFilesService> = {}) =>
	Layer.succeed(
		CopyFiles,
		CopyFiles.of({
			open: () => Effect.succeedNone,
			section: () => Effect.succeed(""),
			...overrides,
		})
	);

export interface NavigationLog {
	readonly loads: Array<string>;
	readonly reloads: Array<"reload">;
}

export const navigationLog = (): NavigationLog => ({ loads: [], reloads: [] });

export const stubHardNavigation = (log: NavigationLog = navigationLog()) =>
	Layer.succeed(
		HardNavigation,
		HardNavigation.of({
			load: (href) =>
				Effect.sync(() => {
					log.loads.push(href);
				}),
			reload: Effect.sync(() => {
				log.reloads.push("reload");
			}),
		})
	);

export type Answer = (request: HttpClientRequest.HttpClientRequest) => Response;

export const answerOk: Answer = () => new Response(null, { status: 200 });

export const stubHttpClient = (answer: Answer = answerOk) =>
	Layer.succeed(
		HttpClient.HttpClient,
		HttpClient.make((request) =>
			Effect.sync(() => HttpClientResponse.fromWeb(request, answer(request)))
		)
	);

export const memoryStorage = (
	entries: Record<string, string> = {}
): Storage => {
	const items = new Map(Object.entries(entries));

	return {
		get length() {
			return items.size;
		},
		key: (index) => [...items.keys()][index] ?? null,
		getItem: (key) => items.get(key) ?? null,
		setItem: (key, value) => {
			items.set(key, value);
		},
		removeItem: (key) => {
			items.delete(key);
		},
		clear: () => {
			items.clear();
		},
	};
};

export const withStorage = (storage: Storage = memoryStorage()) =>
	Layer.effectDiscard(
		Effect.acquireRelease(
			Effect.sync(() => {
				const before = Object.getOwnPropertyDescriptor(
					globalThis,
					"localStorage"
				);

				Object.defineProperty(globalThis, "localStorage", {
					value: storage,
					configurable: true,
					writable: true,
				});

				return before;
			}),
			(before) =>
				Effect.sync(() => {
					if (before === undefined) {
						Reflect.deleteProperty(globalThis, "localStorage");
					} else {
						Object.defineProperty(globalThis, "localStorage", before);
					}
				})
		)
	);

export interface AppTestOptions {
	readonly url?: string;
	readonly reader?: Partial<ReaderClientService>;
	readonly readerLog?: ReaderLog;
	readonly auth?: Partial<AuthApiService>;
	readonly catalogue?: Partial<CatalogueApiService>;
	readonly imports?: Partial<ImportApiService>;
	readonly copies?: Partial<CopyFilesService>;
	readonly navigation?: NavigationLog;
	readonly http?: Answer;
	readonly storage?: Storage;
}

export const appServices = (options: AppTestOptions = {}) =>
	Layer.mergeAll(
		stubAuthApi(options.auth),
		stubCatalogueApi(options.catalogue),
		stubImportApi(options.imports),
		stubCopyFiles(options.copies),
		stubHardNavigation(options.navigation),
		stubHttpClient(options.http)
	);

export const appCommands = (options: AppTestOptions = {}) =>
	Layer.mergeAll(
		domainCommandsWith(stubReaderClient(options.reader, options.readerLog)),
		AuthCommands,
		CheckInvite.layer,
		AccountQueries,
		AccountCommands,
		CatalogueQueries,
		ImportCommands,
		CopyCommands,
		HardNavigationCommands
	).pipe(Layer.provideMerge(appServices(options)));

export const appTestLayers = (options: AppTestOptions = {}) =>
	Layer.mergeAll(
		appCommands(options),
		Router.memory({ routes: AppRoute, url: options.url ?? "/" }),
		Query.layer({}),
		withStorage(options.storage)
	).pipe(Layer.provideMerge(TestHost.layer()));
