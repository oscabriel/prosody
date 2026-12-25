import { assert, describe, it } from "@effect/vitest";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import type { GrabbedRelease } from "@prosody/domain/Acquisition/Wanted.view";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Scene } from "effect/ui/testing";

import { AccountSections } from "../src/Account.ts";
import { INITIAL_ACCOUNT_SECTIONS } from "../src/AccountUpdate.ts";
import { AuthPage } from "../src/Auth.ts";
import { FocusAuthField } from "../src/AuthUpdate.ts";
import { DeskPage } from "../src/Desk.ts";
import { INITIAL_DESK_PAGE } from "../src/DeskUpdate.ts";
import { appView, Hub, hubShared } from "../src/Hub.ts";
import { AuthMode, HubKey } from "../src/HubContract.ts";
import type { HubModel, HubShared, RoomReport } from "../src/HubContract.ts";
import {
	AllocateRetryKey,
	ImportApiError,
	StagePdf,
} from "../src/ImportApi.ts";
import { App } from "../src/Main.ts";
import { AuthState, ConfirmAction } from "../src/Model.ts";
import type { AuthSession } from "../src/Model.ts";
import { draftOfShare, TakeShare } from "../src/Share.ts";
import { ShelfPage, ShelfPageMessage } from "../src/Shelf.ts";
import { ReadImportFile } from "../src/ShelfImport.ts";
import { ConfirmBackdrop } from "../src/Ui.ts";
import {
	baseFlags,
	baseHubModel,
	CARL,
	hubModelAs,
	routeAt,
	signedOutHubModel,
} from "./Fixtures.ts";
import { adminAda, readerBea } from "./Readers.ts";

const byId = (id: string) => Locator.attr("id", id);

const both = (first: Locator.Locator, second: Locator.Locator) =>
	Locator.and(first, second);

const shellAt = (path: string, model: HubModel) =>
	Effect.map(
		HtmlScene.make(App, { route: routeAt(path), flags: baseFlags }),
		(s) => s.givenChild(Hub, "hub", { ...model, route: routeAt(path) })
	);

const topnav = Locator.className("topnav");

const tabbar = Locator.className("tabbar");

const KITCHEN: AuthSession = {
	id: "s-kitchen",
	deviceName: "Kitchen tablet",
	createdAt: 1000,
	lastSeenAt: 2000,
	expiresAt: 9000,
	current: true,
};

const entry = (title: string, editions: ReadonlyArray<"text" | "audio">) => ({
	title,
	author: "Ursula K. Le Guin",
	shelfmark: Shelfmark.make(`Ursula K. Le Guin/${title}`),
	text: editions.includes("text"),
	audio: editions.includes("audio"),
	pages: false,
});

const shelvedHub = (change: Partial<HubModel> = {}): HubShared =>
	hubShared(
		hubModelAs(adminAda, {
			hasAnswered: true,
			shelf: Option.some({
				works: {
					"w-unpaired": entry("The Dispossessed", ["text", "audio"]),
					"w-unmade": entry("Invisible Cities", ["text"]),
				},
				syncs: {},
				copies: {},
			}),
			...change,
		})
	);

const signedOut = (oidc: boolean): HubShared =>
	hubShared(
		signedOutHubModel({
			auth: AuthState.SignedOut({
				setupRequired: false,
				localAuth: true,
				oidc: oidc ? Option.some({ displayName: "Pocket ID" }) : Option.none(),
			}),
		})
	);

const authScene = (mode: AuthMode, hub: HubShared = signedOut(false)) =>
	Effect.map(HtmlScene.make(AuthPage, { mode }), (s) =>
		s.shared(HubKey, hub).resolve(FocusAuthField, Component.noop)
	);

const LOGIN = AuthMode.Login({ redirect: "/", ssoFailed: false });

const deskScene = (hub: HubShared, confirm = Option.none<ConfirmAction>()) =>
	Effect.map(HtmlScene.make(DeskPage, {}), (s) =>
		s
			.given({ ...INITIAL_DESK_PAGE, confirm }, undefined, [[HubKey, hub]])
			.expectMount(ConfirmBackdrop())
	);

const atDesk = hubShared(hubModelAs(adminAda, { route: routeAt("/desk") }));

const wantingDesk = hubShared(
	hubModelAs(adminAda, {
		route: routeAt("/desk"),
		wanted: Option.some({
			wants: {
				"w-0123456789ab": {
					title: "piranesi",
					author: "clarke",
					at: 0,
					state: "offered",
					note: "",
					offers: [],
					grabbed: [],
				},
			},
			catalogue: {},
			grabs: {},
			watches: {},
		}),
	})
);

const dialog = byId("confirm-dialog");

const WITHDRAW = ConfirmAction.Withdraw({
	work: WorkId.make("w-0123456789ab"),
	title: "Piranesi",
});

const roomToast = (report: RoomReport) =>
	Effect.map(
		Scene.make(
			Hub,
			{ route: routeAt("/read/w-carl"), flags: baseFlags },
			{
				elements: Html.vocabulary,
				view: (hub, h) =>
					appView(h, hub, {
						auth: () => [],
						shelf: () => [],
						desk: () => [],
						author: () => [],
						account: () => [],
						room: () => [],
					}),
			}
		),
		(s) =>
			s
				.given(hubModelAs(adminAda, { route: routeAt("/read/w-carl") }))
				.collected([report])
	);

describe("the shell", () => {
	it.effect("keeps the top bar, its navigation and the main region", () =>
		Effect.gen(function* () {
			const s = yield* shellAt("/", hubModelAs(adminAda));

			s.expect(both(Locator.tag("header"), Locator.className("topbar")))
				.toExist()
				.expect(Locator.className("wordmark"))
				.toHaveAttributes({ href: "/" })
				.expect(both(Locator.tag("nav"), topnav))
				.toHaveAttributes({ "aria-label": "Primary" })
				.expect(Locator.inside(topnav, Locator.text("The shelf")))
				.toHaveAttributes({ href: "/", "aria-current": "page" })
				.expect(Locator.inside(topnav, Locator.text("The desk")))
				.toHaveAttributes({ href: "/desk", "aria-current": false })
				.expect(both(Locator.tag("main"), byId("main")))
				.toHaveAttributes({ class: "app-main" })
				.expect(both(Locator.tag("nav"), tabbar))
				.toHaveAttributes({ "aria-label": "Primary" })
				.expect(Locator.inside(tabbar, Locator.className("tabbar-link")))
				.toHaveCount(3)
				.expect(Locator.className("account-link"))
				.toHaveAttributes({
					href: "/account",
					"aria-label": "Account: Ada",
					title: "Signed in as Ada",
				})
				.expect(Locator.className("account-link-name"))
				.toHaveAttributes({ class: "account-link-name hide-narrow" })
				.expect(
					HtmlLocator.role("button", {
						name: "Theme: Auto (Paper). Activate to switch.",
					})
				)
				.toHaveAttributes({ class: "icon-btn", title: "Theme: Auto (Paper)" });
		})
	);

	it.effect("narrows the main region and marks the desk on the desk", () =>
		Effect.gen(function* () {
			const s = yield* shellAt("/desk", hubModelAs(adminAda));

			s.expect(byId("main"))
				.toHaveAttributes({ class: "app-main narrow" })
				.expect(Locator.className("topbar-inner"))
				.toHaveAttributes({ class: "topbar-inner narrow" })
				.expect(Locator.inside(topnav, Locator.text("The desk")))
				.toHaveAttributes({ "aria-current": "page" })
				.expect(Locator.inside(tabbar, Locator.text("Desk")))
				.toExist();
		})
	);

	it.effect("leaves the desk out for a reader", () =>
		Effect.gen(function* () {
			const s = yield* shellAt("/", hubModelAs(readerBea));

			s.expect(Locator.inside(topnav, Locator.text("The desk")))
				.toBeAbsent()
				.expect(Locator.inside(tabbar, Locator.className("tabbar-link")))
				.toHaveCount(2);
		})
	);

	it.effect("keeps an empty toast hidden over the tab bar", () =>
		Effect.gen(function* () {
			const s = yield* shellAt("/", hubModelAs(adminAda));

			s.expect(Locator.className("toast")).toHaveAttributes({
				"data-over": "tabbar",
				"data-panel": "nothing",
				hidden: "",
			});
		})
	);

	it.effect("shows a toast with its action and announces it", () =>
		Effect.gen(function* () {
			const s = yield* shellAt(
				"/",
				hubModelAs(adminAda, {
					toast: Option.some({
						id: 1,
						message: "Finished Carl",
						action: Option.some({ label: "Open again", href: "/read/w-carl" }),
						paused: false,
					}),
					announcement: "Finished Carl",
				})
			);

			s.expect(Locator.className("toast"))
				.toHaveAttributes({ hidden: false, "data-over": "tabbar" })
				.expect(Locator.className("toast-action"))
				.toHaveAttributes({ href: "/read/w-carl" })
				.expect(
					both(
						Locator.className("sr-only"),
						Locator.attr("aria-live", "polite")
					)
				)
				.toHaveText("Finished Carl");
		})
	);

	it.effect("places the toast over what the room shows beneath it", () =>
		Effect.gen(function* () {
			const overDock = yield* roomToast({
				isListening: false,
				toastOver: "dock",
				panelBeside: "sheet",
			});

			overDock
				.expect(Locator.className("toast"))
				.toHaveAttributes({ "data-over": "dock", "data-panel": "sheet" });

			const overPages = yield* roomToast({
				isListening: false,
				toastOver: "pages",
				panelBeside: "panel",
			});

			overPages
				.expect(Locator.className("toast"))
				.toHaveAttributes({ "data-over": "pages", "data-panel": "panel" });
		})
	);

	it.effect("shows the book being kept in the top bar", () =>
		Effect.gen(function* () {
			const s = yield* shellAt(
				"/",
				hubModelAs(adminAda, {
					copying: Option.some({
						work: CARL,
						title: "Carl",
						author: "Matt",
						done: 50,
						of: 100,
						drops: 0,
						problem: null,
					}),
				})
			);

			s.expect(Locator.className("topbar-pill")).toHaveAttributes({
				href: "/read/w-carl",
				title: "Keeping Carl on this device (50%)",
			});
		})
	);

	it.effect("holds a busy status while Prosody is asked", () =>
		Effect.gen(function* () {
			const s = yield* shellAt("/", baseHubModel);

			s.expect(Locator.className("auth-checking"))
				.toHaveAttributes({ role: "status", "aria-busy": "true" })
				.expect(both(Locator.tag("main"), byId("main")))
				.toHaveAttributes({ class: "auth-main" })
				.expect(Locator.className("topbar"))
				.toBeAbsent();
		})
	);

	it.effect("names a page that is not found inside the shell", () =>
		Effect.gen(function* () {
			const s = yield* shellAt("/nowhere/here", hubModelAs(adminAda));

			s.expect(HtmlLocator.role("heading", { name: "Page not found" }))
				.toExist()
				.expect(Locator.className("mono-path"))
				.toHaveText("/nowhere/here")
				.expect(Locator.className("topbar"))
				.toExist();
		})
	);
});

describe("the sign-in forms", () => {
	it.effect("name the password form and its fields", () =>
		Effect.gen(function* () {
			const s = yield* authScene(LOGIN);

			s.expect(HtmlLocator.role("form", { name: "Sign in with a password" }))
				.toHaveAttributes({ class: "auth-form", novalidate: "" })
				.expect(byId("auth-username"))
				.toHaveAttributes({
					name: "username",
					type: "text",
					autocomplete: "username",
					autocapitalize: "none",
					spellcheck: "false",
					autofocus: "",
					"aria-invalid": "false",
					"aria-describedby": false,
				})
				.expect(byId("auth-password"))
				.toHaveAttributes({
					type: "password",
					autocomplete: "current-password",
					"aria-invalid": "false",
				})
				.expect(HtmlLocator.role("button", { name: "Show password" }))
				.toHaveAttributes({
					"aria-controls": "auth-password",
					"aria-pressed": "false",
					class: "input-reveal",
				})
				.expect(HtmlLocator.role("button", { name: "Sign in" }))
				.toHaveAttributes({ type: "submit", "aria-busy": "false" })
				.expect(both(Locator.tag("main"), byId("main")))
				.toHaveAttributes({ class: "auth-main" });
		})
	);

	it.effect("mark the field at fault and describe it with an alert", () =>
		Effect.gen(function* () {
			const s = yield* authScene(LOGIN);

			s.type(byId("auth-username"), "bea")
				.submit(HtmlLocator.role("form", { name: "Sign in with a password" }))
				.resolve(FocusAuthField, Component.noop)
				.expect(byId("auth-password"))
				.toHaveAttributes({
					"aria-invalid": "true",
					"aria-describedby": "auth-password-note",
				})
				.expect(byId("auth-password-note"))
				.toHaveAttributes({ class: "field-error", role: "alert" })
				.expect(byId("auth-username"))
				.toHaveAttributes({ "aria-invalid": "false" })
				.expect(Locator.className("banner-danger"))
				.toBeAbsent();
		})
	);

	it.effect("show the password as text when asked", () =>
		Effect.gen(function* () {
			const s = yield* authScene(LOGIN);

			s.click(HtmlLocator.role("button", { name: "Show password" }))
				.resolve(FocusAuthField, Component.noop)
				.expect(byId("auth-password"))
				.toHaveAttributes({ type: "text" })
				.expect(HtmlLocator.role("button", { name: "Show password" }))
				.toHaveAttributes({ "aria-pressed": "true" });
		})
	);

	it.effect("describe the new account's fields with their hints", () =>
		Effect.gen(function* () {
			const s = yield* authScene(AuthMode.Setup());

			s.expect(HtmlLocator.role("form", { name: "Make the first account" }))
				.toHaveAttributes({ novalidate: "" })
				.expect(byId("auth-display-name"))
				.toHaveAttributes({
					autocomplete: "name",
					autofocus: "",
					"aria-describedby": "auth-display-name-note",
				})
				.expect(byId("auth-display-name-note"))
				.toHaveAttributes({ class: "field-hint" })
				.expect(byId("auth-password"))
				.toHaveAttributes({ autocomplete: "new-password", required: "" });
		})
	);

	it.effect("warn offline and keep the forms from being sent", () =>
		Effect.gen(function* () {
			const s = yield* authScene(LOGIN, {
				...signedOut(true),
				isOnline: false,
			});

			s.expect(
				both(Locator.className("banner-warn"), Locator.attr("role", "status"))
			)
				.toHaveText("You are offline. Signing in needs Prosody to answer.")
				.expect(HtmlLocator.role("button", { name: "Sign in" }))
				.toBeDisabled()
				.expect(HtmlLocator.role("button", { name: "Sign in with Pocket ID" }))
				.toHaveAttributes({ type: "button", disabled: "" });
		})
	);
});

describe("the confirm dialog", () => {
	it.effect("stays closed until something asks", () =>
		Effect.gen(function* () {
			const s = yield* deskScene(atDesk);

			assert.strictEqual(HtmlLocator.dialogState(s.get(dialog)), "closed");
		})
	);

	it.effect("opens as a modal with Cancel first and the action last", () =>
		Effect.gen(function* () {
			const s = yield* deskScene(atDesk, Option.some(WITHDRAW));

			assert.strictEqual(HtmlLocator.dialogState(s.get(dialog)), "modal");

			s.expect(dialog)
				.toHaveAttributes({
					class: "confirm-dialog",
					"aria-labelledby": "confirm-title",
					"aria-describedby": "confirm-body",
				})
				.expect(byId("confirm-title"))
				.toHaveAttributes({ class: "dialog-title" })
				.expect(byId("confirm-body"))
				.toHaveAttributes({ class: "dialog-body" })
				.expect(byId("confirm-cancel"))
				.toHaveAttributes({ type: "button", class: "btn btn-secondary" })
				.expect(byId("confirm-ok"))
				.toHaveAttributes({ type: "button", class: "btn btn-danger" });

			assert.deepStrictEqual(
				s
					.all(Locator.inside(dialog, Locator.tag("button")))
					.map((button) => Locator.textOf(button) === "Cancel"),
				[true, false]
			);
		})
	);

	it.effect("closes on Escape and on Cancel", () =>
		Effect.gen(function* () {
			const s = yield* deskScene(wantingDesk, Option.some(WITHDRAW));

			s.fire(dialog, "cancel");

			assert.strictEqual(HtmlLocator.dialogState(s.get(dialog)), "closed");

			s.click(HtmlLocator.role("button", { name: "Withdraw" }));

			assert.strictEqual(HtmlLocator.dialogState(s.get(dialog)), "modal");

			s.click(byId("confirm-cancel"));

			assert.strictEqual(HtmlLocator.dialogState(s.get(dialog)), "closed");
		})
	);
});

describe("the shelf", () => {
	it.effect("keeps its search, sort, layout and filters", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ShelfPage, {});

			s.shared(HubKey, shelvedHub())
				.resolve(TakeShare, Component.noop)
				.expect(byId("shelf-search"))
				.toHaveAttributes({
					type: "search",
					class: "input input-compact",
					"aria-keyshortcuts": "/",
					autocomplete: "off",
				})
				.expect(HtmlLocator.label("Search books by title or author"))
				.toExist()
				.expect(byId("shelf-sort"))
				.toHaveAttributes({ "aria-label": "Sort books" })
				.expect(HtmlLocator.role("group", { name: "Library view" }))
				.toHaveAttributes({ class: "segmented" })
				.expect(HtmlLocator.role("button", { name: "Grid view" }))
				.toHaveAttributes({ "aria-pressed": "true", "aria-keyshortcuts": "G" })
				.expect(HtmlLocator.role("button", { name: "List view" }))
				.toHaveAttributes({ "aria-pressed": "false", "aria-keyshortcuts": "L" })
				.expect(HtmlLocator.role("group", { name: "Filter library" }))
				.toHaveAttributes({ class: "chips" })
				.expect(both(Locator.tag("ol"), Locator.className("book-grid")))
				.toExist()
				.expect(Locator.className("book-list"))
				.toBeAbsent();
		})
	);

	it.effect("lists the books as rows in the list layout", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ShelfPage, {});

			s.shared(HubKey, shelvedHub({ shelfLayout: "list" }))
				.resolve(TakeShare, Component.noop)
				.expect(both(Locator.tag("ol"), Locator.className("book-list")))
				.toExist()
				.expect(Locator.className("book-grid"))
				.toBeAbsent()
				.expect(HtmlLocator.role("button", { name: "List view" }))
				.toHaveAttributes({ "aria-pressed": "true" });
		})
	);

	it.effect("names the nightstand and every work under their headings", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ShelfPage, {});

			s.shared(
				HubKey,
				shelvedHub({
					nightstand: Option.some({
						works: {
							"w-unpaired": {
								stage: "reading",
								at: 3000,
								device: "studio",
								progress: null,
							},
						},
					}),
				})
			)
				.resolve(TakeShare, Component.noop)
				.expect(byId("nightstand-heading"))
				.toHaveText("On the nightstand")
				.expect(HtmlLocator.role("region", { name: "On the nightstand" }))
				.toHaveAttributes({ "aria-labelledby": "nightstand-heading" })
				.expect(byId("library-heading"))
				.toHaveText("Every work")
				.expect(HtmlLocator.role("region", { name: "Every work" }))
				.toHaveAttributes({ "aria-labelledby": "library-heading" });
		})
	);

	it.effect("leaves the nightstand out when nothing is being read", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ShelfPage, {});

			s.shared(HubKey, shelvedHub())
				.resolve(TakeShare, Component.noop)
				.expect(byId("nightstand-heading"))
				.toBeAbsent()
				.expect(byId("library-heading"))
				.toExist();
		})
	);

	it.effect("opens what another app shared, ready to preview", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ShelfPage, {});

			const draft = Option.getOrThrow(
				draftOfShare("#title=An+essay&text=https%3A%2F%2Fexample.com%2Fessay")
			);

			s.shared(HubKey, shelvedHub())
				.resolve(TakeShare, ShelfPageMessage.ReceivedShare({ draft }))
				.expectMount(ConfirmBackdrop())
				.expect(HtmlLocator.role("dialog", { name: "Add to Prosody" }))
				.toExist()
				.expect(HtmlLocator.label("Article link"))
				.toHaveValue("https://example.com/essay");
		})
	);

	it.effect("previews a chosen PDF and lets go of it again", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ShelfPage, {});
			const file = new File(["%PDF-1.4"], "rivers.pdf");

			const draft = Option.getOrThrow(draftOfShare("#text=A+note"));

			s.shared(HubKey, shelvedHub())
				.resolve(TakeShare, ShelfPageMessage.ReceivedShare({ draft }))
				.expectMount(ConfirmBackdrop())
				.mounted(ReadImportFile(), ShelfPageMessage.ChosePdf({ file }))
				.expect(Locator.text("rivers.pdf · 1\u00A0MB"))
				.toExist()
				.submit(HtmlLocator.role("form", { name: "Save a PDF" }))
				.resolve(AllocateRetryKey, "key-1")
				.expect(HtmlLocator.role("button", { name: "Reading the PDF…" }))
				.toExist()
				.fail(
					StagePdf,
					new ImportApiError({ reason: "It may be a scan.", status: 400 })
				)
				.expect(HtmlLocator.role("alert"))
				.toHaveText("It may be a scan.")
				.click(HtmlLocator.role("button", { name: "Remove" }))
				.expectMount(ReadImportFile())
				.expect(Locator.text("rivers.pdf · 1\u00A0MB"))
				.toBeAbsent();
		})
	);

	it.effect("marks the shelf busy while it opens", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(ShelfPage, {});

			s.shared(HubKey, hubShared(hubModelAs(adminAda)))
				.resolve(TakeShare, Component.noop)
				.expect(HtmlLocator.label("Opening the shelf"))
				.toHaveAttributes({ "aria-busy": "true" });
		})
	);
});

describe("the desk", () => {
	it.effect("keeps its tabs and panels tied together", () =>
		Effect.gen(function* () {
			const s = yield* deskScene(atDesk);

			s.expect(byId("tab-wants"))
				.toHaveAttributes({
					role: "tab",
					"aria-controls": "panel-wants",
					"aria-selected": "true",
				})
				.expect(byId("tab-grabs"))
				.toHaveAttributes({
					role: "tab",
					"aria-controls": "panel-grabs",
					"aria-selected": "false",
				})
				.expect(byId("panel-wants"))
				.toHaveAttributes({
					role: "tabpanel",
					"aria-labelledby": "tab-wants",
					hidden: false,
				})
				.expect(byId("panel-grabs"))
				.toHaveAttributes({
					role: "tabpanel",
					"aria-labelledby": "tab-grabs",
					hidden: "",
				})
				.expect(HtmlLocator.role("tablist", { name: "Desk sections" }))
				.toExist()
				.expect(HtmlLocator.role("search", { name: "Find a book" }))
				.toHaveAttributes({ class: "desk-search", novalidate: "" })
				.expect(byId("desk-search"))
				.toHaveAttributes({
					type: "search",
					name: "q",
					autocomplete: "off",
					maxlength: "200",
				})
				.expect(byId("desk-manual-form"))
				.toHaveAttributes({ hidden: "" })
				.expect(byId("want-title"))
				.toBeAbsent();
		})
	);

	it.effect("keeps its two fields behind a button", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(DeskPage, {});

			s.given(
				{
					...INITIAL_DESK_PAGE,
					search: { ...INITIAL_DESK_PAGE.search, isManualOpen: true },
				},
				undefined,
				[[HubKey, atDesk]]
			)
				.expectMount(ConfirmBackdrop())
				.expect(
					HtmlLocator.role("button", {
						name: "Enter title and author manually",
					})
				)
				.toHaveAttributes({
					"aria-expanded": "true",
					"aria-controls": "desk-manual-form",
				})
				.expect(byId("desk-manual-form"))
				.toHaveAttributes({ hidden: false })
				.expect(HtmlLocator.role("form", { name: "Ask for a book" }))
				.toHaveAttributes({ class: "desk-form", novalidate: "" })
				.expect(byId("want-title"))
				.toHaveAttributes({ name: "title", autocomplete: "off" })
				.expect(byId("want-author"))
				.toHaveAttributes({ name: "author", autocomplete: "off" });
		})
	);
});

const PIRANESI = WorkId.make("w-0123456789ab");

const grabbed = (
	shelf: GrabbedRelease["shelf"],
	state: GrabbedRelease["state"]
): GrabbedRelease => ({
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
	state,
	percent: 100,
	note: "",
	seeded: 1,
	arrived: 0,
	shelf,
});

const grabbingDesk = hubShared(
	hubModelAs(adminAda, {
		route: routeAt("/desk"),
		wanted: Option.some({
			wants: {},
			catalogue: {},
			grabs: {
				[GrabId.make(`${PIRANESI}.1`)]: grabbed(null, "downloading"),
				[GrabId.make(`${PIRANESI}.2`)]: grabbed(
					{
						work: PIRANESI,
						shelfmark: Shelfmark.make("Susanna Clarke/Piranesi"),
					},
					"arrived"
				),
			},
			watches: {},
		}),
	})
);

describe("the desk's grabs", () => {
	it.effect("group them under named headings", () =>
		Effect.gen(function* () {
			const s = yield* HtmlScene.make(DeskPage, {});

			s.given({ ...INITIAL_DESK_PAGE, deskUi: { tab: "grabs" } }, undefined, [
				[HubKey, grabbingDesk],
			])
				.expectMount(ConfirmBackdrop())
				.expect(byId("tab-grabs"))
				.toHaveAttributes({ "aria-selected": "true" })
				.expect(byId("panel-wants"))
				.toHaveAttributes({ hidden: "" })
				.expect(byId("panel-grabs"))
				.toHaveAttributes({ hidden: false })
				.expect(byId("grabs-active"))
				.toHaveText("Active & needing action")
				.expect(HtmlLocator.role("region", { name: "Active & needing action" }))
				.toHaveAttributes({
					class: "grab-group",
					"aria-labelledby": "grabs-active",
				})
				.expect(byId("grabs-shelved"))
				.toHaveText("On the shelf")
				.expect(HtmlLocator.role("region", { name: "On the shelf" }))
				.toHaveAttributes({
					class: "grab-group",
					"aria-labelledby": "grabs-shelved",
				});
		})
	);
});

describe("the account page", () => {
	it.effect("keeps its sections, the device form and the dialog", () =>
		Effect.gen(function* () {
			const hub = hubShared(
				hubModelAs(adminAda, {
					route: routeAt("/account"),
					auth: AuthState.SignedIn({
						user: adminAda,
						session: Option.some(KITCHEN),
					}),
				})
			);

			const s = yield* HtmlScene.make(AccountSections, {
				isOnline: true,
				isAdmin: true,
			});

			s.given(
				INITIAL_ACCOUNT_SECTIONS,
				{ sessions: [KITCHEN], invites: [], users: [adminAda, readerBea] },
				[[HubKey, hub]]
			)
				.expectMount(ConfirmBackdrop())
				.expect(Locator.className("account-page"))
				.toExist()
				.expect(byId("account-device"))
				.toHaveText("This device")
				.expect(HtmlLocator.role("region", { name: "This device" }))
				.toHaveAttributes({ class: "account-section" })
				.expect(HtmlLocator.role("form", { name: "Rename this device" }))
				.toHaveAttributes({ class: "account-form", novalidate: "" })
				.expect(byId("device-name"))
				.toHaveAttributes({ name: "deviceName", maxlength: "64" })
				.expect(byId("device-name"))
				.toHaveValue("Kitchen tablet")
				.expect(byId("account-sessions"))
				.toExist()
				.expect(byId("account-invite"))
				.toExist()
				.expect(byId("account-invites"))
				.toExist()
				.expect(byId("account-readers"))
				.toExist()
				.expect(dialog)
				.toHaveAttributes({ class: "confirm-dialog" });
		})
	);
});
