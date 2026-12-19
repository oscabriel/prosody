import { Role } from "@prosody/domain/Reader.id";
import { Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import {
	CreateInvite,
	CreatedInvite,
	Invites,
	RemoveUser,
	RenameSession,
	RevokeInvite,
	RevokeSession,
	Sessions,
	UpdateUserRole,
	Users,
} from "./AccountQueries.ts";
import { FocusPage } from "./Dom.ts";
import { HubKey, HubRequest } from "./HubContract.ts";
import { AuthSession, AuthState, AuthUser, ConfirmAction } from "./Model.ts";

export const AccountSectionsProps = Schema.Struct({
	isOnline: Schema.Boolean,
	isAdmin: Schema.Boolean,
});

export type AccountSectionsProps = typeof AccountSectionsProps.Type;

export const AccountSectionsModel = Schema.Struct({
	deviceName: Schema.Option(Schema.String),
	inviteRole: Role,
	inviteNote: Schema.String,
	created: Schema.Option(Schema.String),
	isCreating: Schema.Boolean,
	problem: Schema.Option(Schema.String),
	hasAnswered: Schema.Boolean,
	confirm: Schema.Option(ConfirmAction),
});

export type AccountSectionsModel = typeof AccountSectionsModel.Type;

export const INITIAL_ACCOUNT_SECTIONS: AccountSectionsModel =
	AccountSectionsModel.make({
		deviceName: Option.none(),
		inviteRole: "reader",
		inviteNote: "",
		created: Option.none(),
		isCreating: false,
		problem: Option.none(),
		hasAnswered: false,
		confirm: Option.none(),
	});

export const AccountSectionsMessage = UiSchema.TaggedEnum({
	LoadedAccount: {},
	FailedAccountQuery: { reason: Schema.String },
	FailedAccount: { reason: Schema.String },
	ChangedDeviceName: { value: Schema.String },
	SubmittedDeviceName: {},
	RenamedDevice: { session: AuthSession },
	SelectedInviteRole: { role: Role },
	ChangedInviteNote: { value: Schema.String },
	SubmittedInvite: {},
	CreatedInvite: { created: CreatedInvite },
	ClickedCopyInvite: { url: Schema.String },
	CopiedInvite: { isCopied: Schema.Boolean },
	ClickedShareInvite: { url: Schema.String },
	ClickedChangeRole: { id: Schema.String, role: Role },
	ChangedRole: { user: AuthUser },
	RevokedSession: { id: Schema.String, isCurrent: Schema.Boolean },
	RevokedInvite: { id: Schema.String },
	RemovedReader: { id: Schema.String },
	ClickedSignOut: {},
	RequestedConfirm: { action: ConfirmAction },
	ConfirmedAction: {},
	CancelledConfirm: {},
});

export type AccountSectionsMessage = typeof AccountSectionsMessage.Type;

export const CopyInviteLink = Command.make(
	"CopyInviteLink",
	{ args: { url: Schema.String } },
	({ url }) =>
		Effect.tryPromise({
			try: async () => {
				await navigator.clipboard.writeText(url);
			},
			catch: () => "not copied",
		}).pipe(
			Effect.as(AccountSectionsMessage.CopiedInvite({ isCopied: true })),
			Effect.orElseSucceed(() =>
				AccountSectionsMessage.CopiedInvite({ isCopied: false })
			)
		)
);

export const ShareInviteLink = Command.make(
	"ShareInviteLink",
	{ args: { url: Schema.String } },
	({ url }) =>
		Effect.tryPromise({
			try: async () => {
				await navigator.share({ title: "An invite to Prosody", url });
			},
			catch: () => "not shared",
		}).pipe(Effect.ignore, Effect.as(Component.noop))
);

const loadedOrFailed = <A>(
	result: AsyncResult.AsyncResult<A, string>
): AccountSectionsMessage | undefined =>
	AsyncResult.isSuccess(result)
		? AccountSectionsMessage.LoadedAccount()
		: Option.getOrUndefined(
				Option.map(AsyncResult.error(result), (reason) =>
					AccountSectionsMessage.FailedAccountQuery({ reason })
				)
			);

const failedOrQuiet = <A>(
	result: AsyncResult.AsyncResult<A, string>
): AccountSectionsMessage | undefined =>
	Option.getOrUndefined(
		Option.map(AsyncResult.error(result), (reason) =>
			AccountSectionsMessage.FailedAccountQuery({ reason })
		)
	);

const isListed = (props: AccountSectionsProps, model: AccountSectionsModel) =>
	props.isOnline || model.hasAnswered;

export const AccountSectionsDef = Html.component({
	name: "AccountSections",
	props: AccountSectionsProps,
	model: AccountSectionsModel,
	message: AccountSectionsMessage,
	reads: { hub: HubKey },
	queries: {
		sessions: {
			query: Sessions,
			args: ({ props, model }) => (isListed(props, model) ? {} : undefined),
			onChange: loadedOrFailed,
		},
		invites: {
			query: Invites,
			args: ({ props, model }) =>
				props.isAdmin && isListed(props, model) ? {} : undefined,
			onChange: failedOrQuiet,
		},
		users: {
			query: Users,
			args: ({ props, model }) =>
				props.isAdmin && isListed(props, model) ? {} : undefined,
			onChange: failedOrQuiet,
		},
	},
	restore: false,
});

export const sessionsIn = (
	result: AsyncResult.AsyncResult<ReadonlyArray<AuthSession>, string>
): Option.Option<ReadonlyArray<AuthSession>> => AsyncResult.value(result);

export const currentSessionOf = (
	sessions: Option.Option<ReadonlyArray<AuthSession>>,
	auth: AuthState
): Option.Option<AuthSession> =>
	Option.orElse(
		Option.flatMap(sessions, (listed) =>
			Option.fromUndefinedOr(listed.find((session) => session.current))
		),
		() => (AuthState.guards.SignedIn(auth) ? auth.session : Option.none())
	);

export const deviceNameIn = (
	model: AccountSectionsModel,
	sessions: Option.Option<ReadonlyArray<AuthSession>>,
	auth: AuthState
): string =>
	Option.getOrElse(model.deviceName, () =>
		Option.match(currentSessionOf(sessions, auth), {
			onNone: () => "",
			onSome: (session) => session.deviceName,
		})
	);

const OFFLINE_PROBLEM = "Can't reach Prosody while offline.";

const withProblem = (
	model: AccountSectionsModel,
	problem: string
): AccountSectionsModel => ({ ...model, problem: Option.some(problem) });

const toastOf = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

const failedWith = (reason: string) =>
	AccountSectionsMessage.FailedAccount({ reason });

export const failedAccountQuery = AccountSectionsDef.update(
	"FailedAccountQuery",
	($, { reason }) => ($.props.isOnline ? withProblem($.model, reason) : $.model)
);

export const submittedDeviceName = AccountSectionsDef.update(
	"SubmittedDeviceName",
	($) => {
		const deviceName = deviceNameIn(
			$.model,
			sessionsIn($.queries.sessions),
			$.reads.hub.auth
		).trim();

		if (deviceName === "") {
			return withProblem($.model, "A device needs a name.");
		}

		return $.props.isOnline
			? $.run(
					RenameSession.make({ deviceName }).pipe(
						Command.match({
							onSuccess: (session) =>
								AccountSectionsMessage.RenamedDevice({ session }),
							onFailure: failedWith,
						})
					)
				)
			: withProblem($.model, OFFLINE_PROBLEM);
	}
);

export const renamedDevice = AccountSectionsDef.update(
	"RenamedDevice",
	($, { session }) =>
		$.evolve({ deviceName: Option.none(), problem: Option.none() })
			.send(HubKey, HubRequest.RenamedSession({ session }))
			.send(HubKey, toastOf("Device renamed"))
);

export const submittedInvite = AccountSectionsDef.update(
	"SubmittedInvite",
	($) => {
		if ($.model.isCreating) {
			return $.model;
		}

		return $.props.isOnline
			? $.evolve({
					isCreating: true,
					created: Option.none(),
					problem: Option.none(),
				}).run(
					CreateInvite.make({
						role: $.model.inviteRole,
						note: $.model.inviteNote.trim(),
					}).pipe(
						Command.match({
							onSuccess: (created) =>
								AccountSectionsMessage.CreatedInvite({ created }),
							onFailure: failedWith,
						})
					)
				)
			: withProblem($.model, OFFLINE_PROBLEM);
	}
);

export const clickedChangeRole = AccountSectionsDef.update(
	"ClickedChangeRole",
	($, { id, role }) =>
		$.props.isOnline
			? $.run(
					UpdateUserRole.make({ id, role }).pipe(
						Command.match({
							onSuccess: (user) => AccountSectionsMessage.ChangedRole({ user }),
							onFailure: failedWith,
						})
					)
				)
			: withProblem($.model, OFFLINE_PROBLEM)
);

export const revokedSession = AccountSectionsDef.update(
	"RevokedSession",
	($, { isCurrent }) =>
		isCurrent
			? $.send(HubKey, HubRequest.SignedOutHere())
			: $.send(HubKey, toastOf("Signed out of that device"))
);

const revokingSession = (id: string) =>
	AccountSectionsDef.update(($) => {
		const isCurrent = Option.exists(
			currentSessionOf(sessionsIn($.queries.sessions), $.reads.hub.auth),
			(session) => session.id === id
		);

		return $.run(
			RevokeSession.make({ id }).pipe(
				Command.match({
					onSuccess: () =>
						AccountSectionsMessage.RevokedSession({ id, isCurrent }),
					onFailure: failedWith,
				})
			)
		);
	});

const revokingInvite = (id: string) =>
	AccountSectionsDef.update(($) =>
		$.run(
			RevokeInvite.make({ id }).pipe(
				Command.match({
					onSuccess: () => AccountSectionsMessage.RevokedInvite({ id }),
					onFailure: failedWith,
				})
			)
		)
	);

const removingReader = (id: string) =>
	AccountSectionsDef.update(($) =>
		$.run(
			RemoveUser.make({ id }).pipe(
				Command.match({
					onSuccess: () => AccountSectionsMessage.RemovedReader({ id }),
					onFailure: failedWith,
				})
			)
		)
	);

const closingConfirm = AccountSectionsDef.update(($) =>
	$.evolve({ confirm: Option.none() }).run(FocusPage.make())
);

export const confirmedAction = AccountSectionsDef.update(
	"ConfirmedAction",
	($) =>
		Option.match($.model.confirm, {
			onNone: () => $.model,
			onSome: (action) =>
				ConfirmAction.match(action, {
					RevokeSession: ({ id }) =>
						$.combine(closingConfirm, revokingSession(id)),
					RevokeInvite: ({ id }) =>
						$.combine(closingConfirm, revokingInvite(id)),
					RemoveReader: ({ id }) =>
						$.combine(closingConfirm, removingReader(id)),
					UnwatchAuthor: () => $.evolve({ confirm: Option.none() }),
					Realign: () => $.evolve({ confirm: Option.none() }),
					Remake: () => $.evolve({ confirm: Option.none() }),
					RemoveCopy: () => $.evolve({ confirm: Option.none() }),
					RemoveImport: () => $.evolve({ confirm: Option.none() }),
					RemoveSpeech: () => $.evolve({ confirm: Option.none() }),
					Withdraw: () => $.evolve({ confirm: Option.none() }),
					Abandon: () => $.evolve({ confirm: Option.none() }),
					Release: () => $.evolve({ confirm: Option.none() }),
				}),
		})
);

export const roleToastOf = (user: AuthUser): string =>
	user.role === "admin"
		? `${user.displayName} is now an admin`
		: `${user.displayName} is now a reader`;

export const copiedToastOf = (isCopied: boolean): string =>
	isCopied
		? "Invite link copied"
		: "Could not copy the link. Select it and copy it by hand.";
