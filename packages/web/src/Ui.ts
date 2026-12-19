import { OBLIGATION } from "@prosody/domain/Acquisition/ReleasePayload.command";
import { COVER } from "@prosody/domain/Reading/Copy";
import { Effect, Match, Option, Queue, Stream } from "effect";
import { Mount } from "effect/ui";
import type { Component, View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { effectiveTheme, nextToggleTheme } from "./Appearance.ts";
import type { Appearance } from "./Appearance.ts";
import { activeKindIn, copyUrl } from "./Copy.ts";
import type { Kind } from "./Copy.ts";
import type {
	HubModel,
	HubShared,
	PanelBeside,
	ToastOver,
} from "./HubContract.ts";
import { deskIcon, moonIcon, shelfIcon, sunIcon, userIcon } from "./Icons.ts";
import { AuthState, Book, ConfirmAction } from "./Model.ts";
import type { AuthUser, Copying, Toast, ToastAction } from "./Model.ts";
import { percentOf, sizeIn } from "./OnDevice.ts";
import type { Room } from "./RoomContract.ts";
import { accountPath, deskPath, roomHref, shelfPath } from "./Route.ts";

export { PAGE_SELECTOR } from "./Dom.ts";

export const CONFIRM_DIALOG_ID = "confirm-dialog";

export const CONFIRM_CANCEL_ID = "confirm-cancel";

export const KEEP_BUTTON = "keep-button";

export type NavDestination = "shelf" | "desk" | "account" | "none";

export type BadgeTone = "neutral" | "ink" | "ok" | "warn" | "danger";

export type HeadingLevel = 1 | 2 | 3;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const LEADING_PUNCTUATION = /^[\s"'“”‘’«»([{—–-]+/u;

export const firstLetterOf = (title: string): string => {
	const cleaned = title.trim().replace(LEADING_PUNCTUATION, "");

	if (cleaned === "") {
		return "·";
	}

	const first = segmenter.segment(cleaned)[Symbol.iterator]().next();

	return first.done === true ? "·" : first.value.segment;
};

export const userIn = (hub: HubShared): Option.Option<AuthUser> =>
	AuthState.guards.SignedIn(hub.auth)
		? Option.some(hub.auth.user)
		: Option.none();

export const isAdminIn = (hub: HubShared): boolean =>
	Option.exists(userIn(hub), (user) => user.role === "admin");

export const showToast = (
	model: HubModel,
	message: string,
	action?: ToastAction
): HubModel => {
	const nextId = Option.match(model.toast, {
		onNone: () => 1,
		onSome: (current) => current.id + 1,
	});

	return {
		...model,
		toast: Option.some({
			id: nextId,
			message,
			action: Option.fromUndefinedOr(action),
			paused: false,
		}),
		announcement: message,
	};
};

const kindIn = (room: Room): Option.Option<Kind> =>
	Book.match(room.book, {
		Open: ({ contents }) => Option.some(activeKindIn(room, contents)),
		Opening: () => Option.none(),
		Unmade: () => Option.none(),
		Failed: () => Option.none(),
	});

const beneathKind = (room: Room, kind: Kind, hasCue: boolean): ToastOver => {
	if (kind === "audio") {
		return hasCue ? "footer-pill" : "stage";
	}

	if (kind === "pages") {
		return room.chromeHidden ? "nothing" : "pages";
	}

	const hasPill =
		hasCue || (!room.isPlaying && Option.isSome(room.returnChapter));

	if (kind === "synced") {
		if (!room.isPlaying && room.chromeHidden) {
			return "nothing";
		}

		return hasPill ? "dock-pill" : "dock";
	}

	return hasPill ? "footer-pill" : "footer";
};

export const beneathToast = (room: Room, hasCue = false): ToastOver =>
	Option.match(kindIn(room), {
		onNone: () => "nothing",
		onSome: (kind) => beneathKind(room, kind, hasCue),
	});

export const panelBesideToast = (room: Room): PanelBeside =>
	Option.match(room.openPanel, {
		onNone: () => "nothing",
		onSome: (panel) => (panel === "player" ? "sheet" : "panel"),
	});

const COVER_TRIES = 5;

const COVER_WAIT = 4000;

export const HideBrokenCover = Mount.makeStream(
	"HideBrokenCover",
	{},
	(node: HTMLElement) =>
		Stream.callback<Component.Noop>(() =>
			Effect.gen(function* () {
				const tries = { count: 0, timer: 0 };

				const again = () => {
					const src = node.getAttribute("src") ?? "";

					node.removeAttribute("src");
					node.setAttribute("src", src);
				};

				const show = () => {
					node.hidden = false;
				};

				const hide = () => {
					node.hidden = true;
					clearTimeout(tries.timer);

					if (tries.count < COVER_TRIES) {
						tries.timer = window.setTimeout(
							again,
							COVER_WAIT * 2 ** tries.count
						);
						tries.count += 1;
					}
				};

				if (
					node instanceof HTMLImageElement &&
					node.complete &&
					node.naturalWidth === 0
				) {
					hide();
				}

				yield* Effect.acquireRelease(
					Effect.sync(() => {
						node.addEventListener("error", hide);
						node.addEventListener("load", show);
					}),
					() =>
						Effect.sync(() => {
							clearTimeout(tries.timer);
							node.removeEventListener("error", hide);
							node.removeEventListener("load", show);
						})
				);
			})
		)
);

const pressesOn = (node: HTMLElement) =>
	Stream.callback<MouseEvent>((queue) => {
		const emit = (event: MouseEvent) => {
			Queue.offerUnsafe(queue, event);
		};

		return Effect.acquireRelease(
			Effect.sync(() => {
				node.addEventListener("pointerdown", emit);
				node.addEventListener("click", emit);
			}),
			() =>
				Effect.sync(() => {
					node.removeEventListener("pointerdown", emit);
					node.removeEventListener("click", emit);
				})
		);
	});

export const ConfirmBackdrop = Mount.makeStream(
	"ConfirmBackdrop",
	{},
	(node: HTMLElement) =>
		pressesOn(node).pipe(
			Stream.mapAccum(
				() => false,
				(startedOnBackdrop, event) =>
					event.type === "pointerdown"
						? ([event.target === node, []] as const)
						: ([
								false,
								startedOnBackdrop && event.target === node
									? (["backdrop"] as const)
									: [],
							] as const)
			)
		)
);

export interface ConfirmCopy {
	readonly title: string;
	readonly body: string;
	readonly confirmLabel: string;
}

export const confirmCopyOf = (action: ConfirmAction): ConfirmCopy =>
	ConfirmAction.match(action, {
		Realign: ({ title }) => ({
			title: `Align ${title} again?`,
			body: "You can keep reading or listening meanwhile, but the text does not follow the audio until the press finishes (usually a minute or two if it has already heard this audio).",
			confirmLabel: "Align again",
		}),
		Remake: ({ title }) => ({
			title: "Make reading copy again?",
			body: `This removes the current reading copy for ${title} until the press finishes making it again.`,
			confirmLabel: "Make again",
		}),
		RemoveCopy: ({ title, bytes }) => ({
			title: "Remove kept copy?",
			body: `${title} (${sizeIn(bytes)}) will be removed from this device. Your reading place stays saved.`,
			confirmLabel: "Remove",
		}),
		RemoveImport: ({ title }) => ({
			title: `Remove ${title}?`,
			body: "This revokes access immediately, removes it from your shelf and nightstand, clears its kept copy on this device and deletes the saved files on the host.",
			confirmLabel: "Remove",
		}),
		RemoveSpeech: ({ title }) => ({
			title: "Remove this narration?",
			body: `This deletes the voice made for ${title} from the host and from this device. The text and your place stay.`,
			confirmLabel: "Remove",
		}),
		Withdraw: ({ title }) => ({
			title: `Withdraw ${title}?`,
			body: "This removes the want from the desk. Any grabs already started will keep running.",
			confirmLabel: "Withdraw",
		}),
		Abandon: ({ title }) => ({
			title: `Abandon ${title}?`,
			body: "Prosody will stop following this grab. Any files already downloaded stay untouched in downloads.",
			confirmLabel: "Abandon",
		}),
		Release: ({ title }) => ({
			title: `Release ${title}?`,
			body: `Make sure your tracker counts all ${OBLIGATION.hours} seeded hours first. The files in downloads remain untouched.`,
			confirmLabel: "Release",
		}),
		UnwatchAuthor: ({ name }) => ({
			title: `Stop watching ${name}?`,
			body: "Their new releases leave the desk, and Prosody stops checking for more. Your wants and books stay as they are.",
			confirmLabel: "Stop watching",
		}),
		RevokeSession: ({ deviceName }) => ({
			title: `Sign out of ${deviceName}?`,
			body: "That device will need to sign in again before it can open the shelf. Books kept on it stay there.",
			confirmLabel: "Sign out",
		}),
		RevokeInvite: ({ role }) => ({
			title: "Revoke this invite?",
			body: `The link stops working at once, so nobody can use it to join as ${role === "admin" ? "an admin" : "a reader"}.`,
			confirmLabel: "Revoke",
		}),
		RemoveReader: ({ displayName }) => ({
			title: `Remove ${displayName}?`,
			body: `${displayName} will be signed out on every device and can no longer open Prosody.`,
			confirmLabel: "Remove",
		}),
	});

const NO_COPY: ConfirmCopy = { title: "", body: "", confirmLabel: "Confirm" };

export interface ConfirmDialogOptions<M> {
	readonly action: Option.Option<ConfirmAction>;
	readonly onConfirm: M;
	readonly onCancel: M;
}

export const confirmDialogView = <M>(
	h: Html.H<M>,
	options: ConfirmDialogOptions<M>
) => {
	const copy = Option.match(options.action, {
		onNone: () => NO_COPY,
		onSome: confirmCopyOf,
	});

	return h.dialog
		.id(CONFIRM_DIALOG_ID)
		.class("confirm-dialog")
		.attrs({
			"aria-labelledby": "confirm-title",
			"aria-describedby": "confirm-body",
		})
		.modal(Option.isSome(options.action))
		.on("cancel", () => options.onCancel)
		.onMount(ConfirmBackdrop().pipe(Mount.map(() => options.onCancel)))
		.children(
			h.div.class("confirm-dialog-panel").children(
				h.h2.class("dialog-title").id("confirm-title").children(copy.title),
				h.p.class("dialog-body").id("confirm-body").children(copy.body),
				h.div.class("dialog-actions").children(
					h.button
						.attr("type", "button")
						.class("btn btn-secondary")
						.id(CONFIRM_CANCEL_ID)
						.on("click", () => options.onCancel)
						.children("Cancel"),
					h.button
						.attr("type", "button")
						.class("btn btn-danger")
						.id("confirm-ok")
						.on("click", () => options.onConfirm)
						.children(copy.confirmLabel)
				)
			)
		);
};

export interface CoverOptions<C> {
	readonly work: string;
	readonly title: string;
	readonly hasCopy: boolean;
	readonly badges: C;
	readonly extraClass?: string | undefined;
}

export const coverView = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	options: CoverOptions<C>
) =>
	h.div
		.class(
			"cover-frame",
			options.extraClass !== undefined && options.extraClass !== ""
				? options.extraClass
				: undefined
		)
		.children(
			h.span
				.class("cover-initial")
				.attr("aria-hidden", "true")
				.children(firstLetterOf(options.title)),
			options.hasCopy &&
				h.img
					.key(options.work)
					.class("cover-img")
					.attrs({
						src: copyUrl(options.work, COVER),
						alt: "",
						loading: "lazy",
					})
					.onMount(HideBrokenCover()),
			options.badges.length > 0 &&
				h.div.class("cover-badges").children(options.badges)
		);

const BADGE_CLASS: Readonly<Record<BadgeTone, string>> = {
	neutral: "badge",
	ink: "badge badge-ink",
	ok: "badge badge-ok",
	warn: "badge badge-warn",
	danger: "badge badge-danger",
};

export const badgeView = <M>(
	h: Html.H<M>,
	label: string,
	tone: BadgeTone,
	dot: boolean
) =>
	h.span
		.class(BADGE_CLASS[tone])
		.children(dot && h.span.class("dot").attr("aria-hidden", "true"), label);

const headingView = <M>(h: Html.H<M>, level: HeadingLevel, title: string) =>
	Match.value(level).pipe(
		Match.when(1, () => h.h1.class("empty-title").children(title)),
		Match.when(2, () => h.h2.class("empty-title").children(title)),
		Match.when(3, () => h.h3.class("empty-title").children(title)),
		Match.exhaustive
	);

export interface EmptyStateOptions<C> {
	readonly level: HeadingLevel;
	readonly title: string;
	readonly body: string;
	readonly action: C;
}

export const emptyStateView = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	options: EmptyStateOptions<C>
) =>
	h.div
		.class("empty-state")
		.children(
			headingView(h, options.level, options.title),
			h.p.class("empty-body").children(options.body),
			options.action
		);

export const adminsOnlyView = <M>(h: Html.H<M>) =>
	emptyStateView(h, {
		level: 1,
		title: "The desk is for admins",
		body: "Ask an admin if there is a book you would like added to the library.",
		action: [
			h.a
				.class("btn btn-primary")
				.attr("href", shelfPath)
				.children("Go to the shelf"),
		],
	});

export const notFoundView = <M>(h: Html.H<M>, path: string) =>
	h.div
		.class("empty-state")
		.children(
			h.h1.class("empty-title").children("Page not found"),
			h.span.class("mono-path").children(path),
			h.p
				.class("empty-body")
				.children("That address does not match a book or screen in Prosody."),
			h.a
				.class("btn btn-primary")
				.attr("href", shelfPath)
				.children("Go to the shelf")
		);

export const NOT_FOUND_TITLE = "Page not found · Prosody";

export const offlineBannerView = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	message: string,
	action: C
) =>
	h.div
		.class("banner banner-warn")
		.attr("role", "status")
		.children(
			h.div
				.class("banner-lead")
				.children(
					h.span.class("dot").attr("aria-hidden", "true"),
					h.span.children(message)
				),
			action
		);

export const liveRegionView = <M>(h: Html.H<M>, announcement: string) =>
	h.div.class("sr-only").attr("aria-live", "polite").children(announcement);

export interface ToastOptions<R> {
	readonly toast: Option.Option<Toast>;
	readonly over: ToastOver;
	readonly panel: PanelBeside;
	readonly action: View.Part<"a", [], R>;
}

export const toastView = <M, R>(h: Html.H<M>, options: ToastOptions<R>) =>
	h.div
		.class("toast")
		.attrs({
			"data-over": options.over,
			"data-panel": options.panel,
			hidden: Option.isNone(options.toast) ? "" : undefined,
		})
		.children(
			Option.match(options.toast, {
				onNone: () => false,
				onSome: (toast) => [
					h.span.children(toast.message),
					Option.getOrUndefined(
						Option.map(toast.action, (action) =>
							options.action(
								h.a
									.class("toast-action")
									.attr("href", action.href)
									.children(action.label)
							)
						)
					),
				],
			})
		);

const shortTitleOf = (title: string): string =>
	title.length > 18 ? `${title.slice(0, 17).trimEnd()}…` : title;

const copyingPillView = <M>(h: Html.H<M>, copying: Copying) => {
	const hasTotal = copying.of > 0;
	const pct = percentOf(copying.done, copying.of);

	const title = hasTotal
		? `Keeping ${copying.title} on this device (${pct}%)`
		: `Keeping ${copying.title} on this device`;

	const wideLabel = hasTotal
		? `Keeping ${shortTitleOf(copying.title)} ${pct}%`
		: `Keeping ${shortTitleOf(copying.title)}…`;

	const narrowLabel = hasTotal ? `${pct}%` : "Keeping…";

	return h.a
		.class("topbar-pill")
		.attrs({ href: roomHref(copying.work), title })
		.children(
			h.span.class("dot").attr("aria-hidden", "true"),
			h.span.class("hide-narrow tabular").children(wideLabel),
			h.span.class("hide-wide tabular").children(narrowLabel)
		);
};

const themeLabelOf = (appearance: Appearance, systemDark: boolean): string =>
	Match.value(appearance.theme).pipe(
		Match.when(
			"auto",
			() =>
				`Theme: Auto (${effectiveTheme(appearance.theme, systemDark) === "dark" ? "Ink" : "Paper"})`
		),
		Match.when("dark", () => "Theme: Ink"),
		Match.when("light", () => "Theme: Paper"),
		Match.when("sepia", () => "Theme: Sepia"),
		Match.exhaustive
	);

export const toggledAppearance = (hub: HubShared): Appearance => ({
	...hub.appearance,
	theme: nextToggleTheme(hub.appearance.theme, hub.systemDark),
});

export const themeButtonView = <M>(h: Html.H<M>, hub: HubShared) => {
	const { appearance, systemDark } = hub;
	const label = themeLabelOf(appearance, systemDark);

	return h.button
		.attrs({
			type: "button",
			"aria-label": `${label}. Activate to switch.`,
			title: label,
		})
		.class("icon-btn")
		.children(
			effectiveTheme(appearance.theme, systemDark) === "dark"
				? sunIcon(h)
				: moonIcon(h)
		);
};

const navLink = <M>(
	h: Html.H<M>,
	className: string,
	href: string,
	isActive: boolean
) =>
	h.a
		.class(className)
		.attrs({ href, "aria-current": isActive ? "page" : undefined });

export const accountLinkView = <M>(
	h: Html.H<M>,
	hub: HubShared,
	active: NavDestination
) =>
	Option.getOrUndefined(
		Option.map(userIn(hub), (user) =>
			navLink(h, "account-link", accountPath, active === "account")
				.attrs({
					"aria-label": `Account: ${user.displayName}`,
					title: `Signed in as ${user.displayName}`,
				})
				.children(
					userIcon(h, 18),
					h.span
						.class("account-link-name hide-narrow")
						.children(user.displayName)
				)
		)
	);

export interface ShellOptions<C, R> {
	readonly hub: HubShared;
	readonly active: NavDestination;
	readonly narrow: boolean;
	readonly themeButton: View.Part<"button", [], R>;
	readonly content: C;
}

export const shellView = <M, C extends View.Children<M>, R>(
	h: Html.H<M>,
	options: ShellOptions<C, R>
) => {
	const { hub, active, narrow } = options;
	const hasDesk = isAdminIn(hub);
	const hasAccount = Option.isSome(userIn(hub));

	return h.div.children(
		h.header.class("topbar").children(
			h.div.class(narrow ? "topbar-inner narrow" : "topbar-inner").children(
				h.div.class("topbar-left").children(
					h.a.class("wordmark").attr("href", shelfPath).children("Prosody"),
					h.nav
						.class("topnav")
						.attr("aria-label", "Primary")
						.children(
							navLink(h, "topnav-link", shelfPath, active === "shelf").children(
								"The shelf"
							),
							hasDesk &&
								navLink(h, "topnav-link", deskPath, active === "desk").children(
									"The desk"
								)
						)
				),
				h.div.class("topbar-right").children(
					Option.getOrUndefined(
						Option.map(
							Option.filter(hub.copying, (copying) => copying.problem === null),
							(copying) => copyingPillView(h, copying)
						)
					),
					options.themeButton(themeButtonView(h, hub)),
					accountLinkView(h, hub, active)
				)
			)
		),
		h.main
			.class(narrow ? "app-main narrow" : "app-main")
			.id("main")
			.children(options.content),
		h.nav
			.class("tabbar")
			.attr("aria-label", "Primary")
			.children(
				navLink(h, "tabbar-link", shelfPath, active === "shelf").children(
					shelfIcon(h),
					h.span.children("Shelf")
				),
				hasDesk &&
					navLink(h, "tabbar-link", deskPath, active === "desk").children(
						deskIcon(h),
						h.span.children("Desk")
					),
				hasAccount &&
					navLink(h, "tabbar-link", accountPath, active === "account").children(
						userIcon(h),
						h.span.children("Account")
					)
			)
	);
};

export const authShellView = <
	M,
	B extends View.Children<M>,
	C extends View.Children<M>,
>(
	h: Html.H<M>,
	themeButton: B,
	content: C
) =>
	h.div
		.class("auth-page")
		.children(
			h.header
				.class("auth-header")
				.children(
					h.a.class("wordmark").attr("href", shelfPath).children("Prosody"),
					themeButton
				),
			h.main.class("auth-main").id("main").children(content)
		);

export const checkingView = <M, B extends View.Children<M>>(
	h: Html.H<M>,
	themeButton: B
) =>
	authShellView(h, themeButton, [
		h.div
			.class("auth-checking")
			.attrs({ role: "status", "aria-busy": "true" })
			.children(h.span.class("sr-only").children("Opening Prosody")),
	]);
