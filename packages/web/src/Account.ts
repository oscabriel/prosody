import { Head } from "@effect/ui";
import type { View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Role } from "@prosody/domain/Reader.id";
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
	AccountSectionsDef,
	AccountSectionsMessage,
	clickedChangeRole,
	confirmedAction,
	copiedToastOf,
	CopyInviteLink,
	deviceNameIn,
	failedAccountQuery,
	INITIAL_ACCOUNT_SECTIONS,
	renamedDevice,
	revokedSession,
	roleToastOf,
	sessionsIn,
	ShareInviteLink,
	submittedDeviceName,
	submittedInvite,
} from "./AccountUpdate.ts";
import type { AccountSectionsModel } from "./AccountUpdate.ts";
import { HubKey, HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { ConfirmAction } from "./Model.ts";
import type { AuthSession, AuthUser, Invite } from "./Model.ts";
import { badgeView, confirmDialogView, isAdminIn, userIn } from "./Ui.ts";

export {
	AccountSectionsMessage,
	AccountSectionsModel,
	AccountSectionsProps,
} from "./AccountUpdate.ts";

type H = Html.H<AccountSectionsMessage>;

const dateOf = (at: number): string =>
	new Date(at).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});

const roleLabel = (role: Role): string =>
	role === "admin" ? "Admin" : "Reader";

const roleBadge = (h: H, role: Role) =>
	badgeView(h, roleLabel(role), role === "admin" ? "ink" : "neutral", false);

const pressedOf = (isPressed: boolean) => (isPressed ? "true" : "false");

const sectionView = <C extends View.Children<AccountSectionsMessage>>(
	h: H,
	options: {
		readonly id: string;
		readonly title: string;
		readonly lede: string;
		readonly content: C;
	}
) =>
	h.section
		.class("account-section")
		.attr("aria-labelledby", options.id)
		.children(
			h.h2
				.class("account-section-title")
				.id(options.id)
				.children(options.title),
			options.lede !== "" &&
				h.p.class("account-section-lede").children(options.lede),
			options.content
		);

const loadingView = (h: H, label: string) =>
	h.p.class("account-quiet").attr("role", "status").children(label);

const headerView = (h: H, hub: HubShared, user: AuthUser) =>
	h.div
		.class("page-header account-header")
		.children(
			h.div
				.class("account-header-text")
				.children(
					h.h1.class("page-title").children("Account"),
					h.p
						.class("account-identity")
						.children(
							h.span.class("account-identity-name").children(user.displayName),
							h.span
								.class("account-identity-handle")
								.children(`@${user.username}`),
							roleBadge(h, user.role)
						)
				),
			h.button
				.attr("type", "button")
				.class("btn btn-secondary")
				.disabled(!hub.isOnline)
				.on("click", AccountSectionsMessage.ClickedSignOut())
				.children("Sign out")
		);

const problemView = (h: H, model: AccountSectionsModel) =>
	Option.getOrUndefined(
		Option.map(model.problem, (problem) =>
			h.div
				.class("banner banner-danger")
				.attr("role", "alert")
				.children(h.span.children(problem))
		)
	);

const offlineView = (h: H, hub: HubShared) =>
	!hub.isOnline &&
	h.div
		.class("banner banner-warn")
		.attr("role", "status")
		.children(
			h.div
				.class("banner-lead")
				.children(
					h.span.class("dot").attr("aria-hidden", "true"),
					h.span.children(
						"Offline. Your account can be changed once Prosody answers."
					)
				)
		);

const deviceView = (h: H, hub: HubShared, deviceName: string) =>
	sectionView(h, {
		id: "account-device",
		title: "This device",
		lede: "The name your other devices see in their list.",
		content: [
			h.form
				.class("account-form")
				.attrs({ novalidate: "", "aria-label": "Rename this device" })
				.on("submit", AccountSectionsMessage.SubmittedDeviceName())
				.children(
					h.div.class("field-group").children(
						h.label
							.class("field-label")
							.attr("for", "device-name")
							.children("Device name"),
						h.input
							.id("device-name")
							.class("input")
							.attrs({
								name: "deviceName",
								maxlength: "64",
								autocomplete: "off",
							})
							.value(deviceName)
							.disabled(!hub.isOnline)
							.on("input", ({ value }) =>
								AccountSectionsMessage.ChangedDeviceName({ value })
							)
					),
					h.button
						.attr("type", "submit")
						.class("btn btn-primary")
						.disabled(!hub.isOnline)
						.children("Save")
				),
		],
	});

const sessionView = (h: H, hub: HubShared, session: AuthSession) =>
	h.li
		.key(session.id)
		.class("account-row")
		.children(
			h.div
				.class("account-row-main")
				.children(
					h.div
						.class("account-row-title")
						.children(
							h.span.children(session.deviceName),
							session.current && badgeView(h, "This device", "ok", true)
						),
					h.p
						.class("account-row-meta tabular")
						.children(
							`Last seen ${dateOf(session.lastSeenAt)} · Signed in ${dateOf(session.createdAt)}`
						)
				),
			!session.current &&
				h.button
					.attr("type", "button")
					.class("btn btn-danger-ghost btn-sm")
					.disabled(!hub.isOnline)
					.on(
						"click",
						AccountSectionsMessage.RequestedConfirm({
							action: ConfirmAction.RevokeSession({
								id: session.id,
								deviceName: session.deviceName,
							}),
						})
					)
					.children("Sign out")
		);

const sessionsView = (
	h: H,
	hub: HubShared,
	sessions: Option.Option<ReadonlyArray<AuthSession>>
) =>
	sectionView(h, {
		id: "account-sessions",
		title: "Signed-in devices",
		lede: "Sign out of a device you no longer use. Books kept on it stay there.",
		content: [
			Option.match(sessions, {
				onNone: () =>
					loadingView(
						h,
						hub.isOnline
							? "Loading devices…"
							: "Devices show here once Prosody answers."
					),
				onSome: (listed) =>
					h.ul
						.class("account-list")
						.children(listed.map((session) => sessionView(h, hub, session))),
			}),
		],
	});

const roleOptionView = (h: H, model: AccountSectionsModel, role: Role) =>
	h.button
		.attrs({
			type: "button",
			"aria-pressed": pressedOf(model.inviteRole === role),
		})
		.class("segmented-btn")
		.on("click", AccountSectionsMessage.SelectedInviteRole({ role }))
		.children(roleLabel(role));

const createdView = (h: H, hub: HubShared, url: string) =>
	h.div
		.class("invite-link")
		.attr("role", "status")
		.children(
			h.label
				.class("field-label")
				.attr("for", "invite-url")
				.children("Invite link"),
			h.div
				.class("invite-link-row")
				.children(
					h.input
						.id("invite-url")
						.class("input invite-link-url")
						.attrs({ readonly: "", spellcheck: "false" })
						.value(url),
					h.button
						.attr("type", "button")
						.class("btn btn-secondary")
						.on("click", AccountSectionsMessage.ClickedCopyInvite({ url }))
						.children("Copy link"),
					hub.canShare &&
						h.button
							.attr("type", "button")
							.class("btn btn-secondary")
							.on("click", AccountSectionsMessage.ClickedShareInvite({ url }))
							.children("Share…")
				),
			h.p
				.class("field-hint")
				.children(
					"Anyone with this link can make one account, so send it privately. Prosody shows it only this once."
				)
		);

const inviteFormView = (h: H, hub: HubShared, model: AccountSectionsModel) =>
	sectionView(h, {
		id: "account-invite",
		title: "Invite someone",
		lede: "Readers have their own places and nightstand. Admins can also run the desk and manage accounts.",
		content: [
			h.form
				.class("account-form invite-form")
				.attrs({ novalidate: "", "aria-label": "Create an invite" })
				.on("submit", AccountSectionsMessage.SubmittedInvite())
				.children(
					h.div.class("field-group invite-role").children(
						h.span.class("field-label").id("invite-role").children("Role"),
						h.div
							.class("segmented")
							.attrs({ role: "group", "aria-labelledby": "invite-role" })
							.children(
								roleOptionView(h, model, "reader"),
								roleOptionView(h, model, "admin")
							)
					),
					h.div.class("field-group").children(
						h.label
							.class("field-label")
							.attr("for", "invite-note")
							.children("Note (optional)"),
						h.input
							.id("invite-note")
							.class("input")
							.attrs({
								name: "note",
								placeholder: "e.g. For Sam",
								maxlength: "200",
								autocomplete: "off",
							})
							.value(model.inviteNote)
							.disabled(!hub.isOnline)
							.on("input", ({ value }) =>
								AccountSectionsMessage.ChangedInviteNote({ value })
							)
					),
					h.button
						.attrs({
							type: "submit",
							"aria-busy": model.isCreating ? "true" : "false",
						})
						.class("btn btn-primary")
						.disabled(!hub.isOnline || model.isCreating)
						.children(model.isCreating ? "Creating…" : "Create invite")
				),
			Option.getOrUndefined(
				Option.map(model.created, (url) => createdView(h, hub, url))
			),
		],
	});

const inviteRowView = (h: H, hub: HubShared, invite: Invite) =>
	h.li
		.key(invite.id)
		.class("account-row")
		.children(
			h.div
				.class("account-row-main")
				.children(
					h.div
						.class("account-row-title")
						.children(
							roleBadge(h, invite.role),
							h.span
								.class(invite.note === "" ? "account-quiet" : "")
								.children(invite.note === "" ? "No note" : invite.note)
						),
					h.p
						.class("account-row-meta tabular")
						.children(
							`Made ${dateOf(invite.createdAt)} · Expires ${dateOf(invite.expiresAt)}`
						)
				),
			h.button
				.attr("type", "button")
				.class("btn btn-danger-ghost btn-sm")
				.disabled(!hub.isOnline)
				.on(
					"click",
					AccountSectionsMessage.RequestedConfirm({
						action: ConfirmAction.RevokeInvite({
							id: invite.id,
							role: invite.role,
						}),
					})
				)
				.children("Revoke")
		);

const invitesView = (
	h: H,
	hub: HubShared,
	invites: Option.Option<ReadonlyArray<Invite>>
) =>
	sectionView(h, {
		id: "account-invites",
		title: "Pending invites",
		lede: "",
		content: [
			Option.match(invites, {
				onNone: () => loadingView(h, "Loading invites…"),
				onSome: (listed) =>
					listed.length === 0
						? loadingView(h, "No invites are waiting.")
						: h.ul
								.class("account-list")
								.children(
									listed.map((invite) => inviteRowView(h, hub, invite))
								),
			}),
		],
	});

const readerRowView = (
	h: H,
	hub: HubShared,
	reader: AuthUser,
	self: AuthUser
) => {
	const isSelf = reader.id === self.id;
	const next: Role = reader.role === "admin" ? "reader" : "admin";

	return h.li
		.key(reader.id)
		.class("account-row")
		.children(
			h.div
				.class("account-row-main")
				.children(
					h.div
						.class("account-row-title")
						.children(
							h.span.children(reader.displayName),
							roleBadge(h, reader.role),
							isSelf && badgeView(h, "You", "ok", false)
						),
					h.p
						.class("account-row-meta")
						.children(
							`@${reader.username} · Joined ${dateOf(reader.createdAt)}`
						)
				),
			!isSelf &&
				h.div.class("account-row-actions").children(
					h.button
						.attr("type", "button")
						.class("btn btn-secondary btn-sm")
						.disabled(!hub.isOnline)
						.on(
							"click",
							AccountSectionsMessage.ClickedChangeRole({
								id: reader.id,
								role: next,
							})
						)
						.children(next === "admin" ? "Make admin" : "Make reader"),
					h.button
						.attr("type", "button")
						.class("btn btn-danger-ghost btn-sm")
						.disabled(!hub.isOnline)
						.on(
							"click",
							AccountSectionsMessage.RequestedConfirm({
								action: ConfirmAction.RemoveReader({
									id: reader.id,
									displayName: reader.displayName,
								}),
							})
						)
						.children("Remove")
				)
		);
};

const readersView = (
	h: H,
	hub: HubShared,
	users: Option.Option<ReadonlyArray<AuthUser>>,
	self: AuthUser
) =>
	sectionView(h, {
		id: "account-readers",
		title: "Readers",
		lede: "Everyone who can open this Prosody.",
		content: [
			Option.match(users, {
				onNone: () => loadingView(h, "Loading readers…"),
				onSome: (listed) =>
					h.ul
						.class("account-list")
						.children(
							listed.map((reader) => readerRowView(h, hub, reader, self))
						),
			}),
		],
	});

const toastOf = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

export const AccountSections = AccountSectionsDef.make({
	init: () => INITIAL_ACCOUNT_SECTIONS,
	update: {
		LoadedAccount: ($) =>
			$.model.hasAnswered ? $.model : $.evolve({ hasAnswered: true }),
		FailedAccountQuery: failedAccountQuery,
		FailedAccount: ($, { reason }) =>
			$.evolve({ isCreating: false, problem: Option.some(reason) }),
		ChangedDeviceName: ($, { value }) =>
			$.evolve({ deviceName: Option.some(value), problem: Option.none() }),
		SubmittedDeviceName: submittedDeviceName,
		RenamedDevice: renamedDevice,
		SelectedInviteRole: ($, { role }) => $.evolve({ inviteRole: role }),
		ChangedInviteNote: ($, { value }) => $.evolve({ inviteNote: value }),
		SubmittedInvite: submittedInvite,
		CreatedInvite: ($, { created }) =>
			$.evolve({
				isCreating: false,
				inviteNote: "",
				created: Option.some(created.url),
			}),
		ClickedCopyInvite: ($, { url }) => $.run(CopyInviteLink.make({ url })),
		CopiedInvite: ($, { isCopied }) =>
			$.send(HubKey, toastOf(copiedToastOf(isCopied))),
		ClickedShareInvite: ($, { url }) => $.run(ShareInviteLink.make({ url })),
		ClickedChangeRole: clickedChangeRole,
		ChangedRole: ($, { user }) => $.send(HubKey, toastOf(roleToastOf(user))),
		RevokedSession: revokedSession,
		RevokedInvite: ($) => $.send(HubKey, toastOf("Invite revoked")),
		RemovedReader: ($) => $.send(HubKey, toastOf("Reader removed")),
		ClickedSignOut: ($) => $.send(HubKey, HubRequest.RequestedSignOut()),
		RequestedConfirm: ($, { action }) =>
			$.evolve({ confirm: Option.some(action) }),
		ConfirmedAction: confirmedAction,
		CancelledConfirm: ($) => $.evolve({ confirm: Option.none() }),
	},
	view: (h, model) => {
		const { hub } = h.reads;
		const sessions = sessionsIn(h.queries.sessions);

		return Option.match(userIn(hub), {
			onNone: () => h.div,
			onSome: (user) =>
				h.div.class("account-page").children(
					headerView(h, hub, user),
					offlineView(h, hub),
					problemView(h, model),
					deviceView(h, hub, deviceNameIn(model, sessions, hub.auth)),
					sessionsView(h, hub, sessions),
					h.props.isAdmin && [
						inviteFormView(h, hub, model),
						invitesView(h, hub, AsyncResult.value(h.queries.invites)),
						readersView(h, hub, AsyncResult.value(h.queries.users), user),
					],
					confirmDialogView(h, {
						action: model.confirm,
						onConfirm: AccountSectionsMessage.ConfirmedAction(),
						onCancel: AccountSectionsMessage.CancelledConfirm(),
					})
				),
		});
	},
});

export const AccountPageProps = Schema.Struct({});

export type AccountPageProps = typeof AccountPageProps.Type;

export const AccountPageEvents = Schema.Never;

export const AccountPage = Html.component({
	name: "AccountPage",
	props: AccountPageProps,
	model: Schema.Null,
	message: Schema.Never,
	events: AccountPageEvents,
	reads: { hub: HubKey },
	restore: false,
}).make({
	init: () => null,
	update: ($) => $.model,
	head: () => [Head.title("Account · Prosody")],
	view: (h) =>
		AccountSections(h, {
			props: {
				isOnline: h.reads.hub.isOnline,
				isAdmin: isAdminIn(h.reads.hub),
			},
		}),
});
