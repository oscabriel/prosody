import { Command, Query } from "@effect/ui";
import { Role } from "@prosody/domain/Reader.id";
import { Effect, Layer, Schema } from "effect";

import { AuthApi, reasonOf } from "./AuthApi.ts";
import { AuthSession, AuthUser, Invite } from "./Model.ts";

export const AccountTag = Query.Tag("account");

export class Sessions extends Query.Service<Sessions>()("account/Sessions", {
	success: Schema.Array(AuthSession),
	error: Schema.String,
	staleTime: 0,
	tags: [AccountTag],
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return () => api.sessions.pipe(Effect.mapError(reasonOf));
		})
	);
}

export class Invites extends Query.Service<Invites>()("account/Invites", {
	success: Schema.Array(Invite),
	error: Schema.String,
	staleTime: 0,
	tags: [AccountTag],
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return () => api.invites.pipe(Effect.mapError(reasonOf));
		})
	);
}

export class Users extends Query.Service<Users>()("account/Users", {
	success: Schema.Array(AuthUser),
	error: Schema.String,
	staleTime: 0,
	tags: [AccountTag],
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return () => api.users.pipe(Effect.mapError(reasonOf));
		})
	);
}

export class RenameSession extends Command.Service<RenameSession>()(
	"account/RenameSession",
	{
		args: { deviceName: Schema.String },
		success: AuthSession,
		error: Schema.String,
		invalidates: () => [AccountTag],
		optimistic: ({ deviceName }) => [
			Sessions.patch({}, (sessions) =>
				sessions.map((session) =>
					session.current ? { ...session, deviceName } : session
				)
			),
		],
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return ({ deviceName }) =>
				api.renameSession(deviceName).pipe(Effect.mapError(reasonOf));
		})
	);
}

export class RevokeSession extends Command.Service<RevokeSession>()(
	"account/RevokeSession",
	{
		args: { id: Schema.String },
		success: Schema.Void,
		error: Schema.String,
		invalidates: () => [AccountTag],
		optimistic: ({ id }) => [
			Sessions.patch({}, (sessions) =>
				sessions.filter((session) => session.id !== id)
			),
		],
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return ({ id }) => api.revokeSession(id).pipe(Effect.mapError(reasonOf));
		})
	);
}

export const CreatedInvite = Schema.Struct({
	invite: Invite,
	url: Schema.String,
});

export type CreatedInvite = typeof CreatedInvite.Type;

export class CreateInvite extends Command.Service<CreateInvite>()(
	"account/CreateInvite",
	{
		args: { role: Role, note: Schema.String },
		success: CreatedInvite,
		error: Schema.String,
		invalidates: () => [AccountTag],
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return ({ role, note }) =>
				api.createInvite(role, note).pipe(
					Effect.map(({ invite, path }) => ({
						invite,
						url: `${location.origin}${path}`,
					})),
					Effect.mapError(reasonOf)
				);
		})
	);
}

export class RevokeInvite extends Command.Service<RevokeInvite>()(
	"account/RevokeInvite",
	{
		args: { id: Schema.String },
		success: Schema.Void,
		error: Schema.String,
		invalidates: () => [AccountTag],
		optimistic: ({ id }) => [
			Invites.patch({}, (invites) =>
				invites.filter((invite) => invite.id !== id)
			),
		],
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return ({ id }) => api.revokeInvite(id).pipe(Effect.mapError(reasonOf));
		})
	);
}

export class UpdateUserRole extends Command.Service<UpdateUserRole>()(
	"account/UpdateUserRole",
	{
		args: { id: Schema.String, role: Role },
		success: AuthUser,
		error: Schema.String,
		invalidates: () => [AccountTag],
		optimistic: ({ id, role }) => [
			Users.patch({}, (users) =>
				users.map((user) => (user.id === id ? { ...user, role } : user))
			),
		],
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return ({ id, role }) =>
				api.updateRole(id, role).pipe(Effect.mapError(reasonOf));
		})
	);
}

export class RemoveUser extends Command.Service<RemoveUser>()(
	"account/RemoveUser",
	{
		args: { id: Schema.String },
		success: Schema.Void,
		error: Schema.String,
		invalidates: () => [AccountTag],
		optimistic: ({ id }) => [
			Users.patch({}, (users) => users.filter((user) => user.id !== id)),
		],
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const api = yield* AuthApi;

			return ({ id }) => api.removeUser(id).pipe(Effect.mapError(reasonOf));
		})
	);
}

export const AccountQueries = Layer.mergeAll(
	Sessions.layer,
	Invites.layer,
	Users.layer
);

export const AccountCommands = Layer.mergeAll(
	RenameSession.layer,
	RevokeSession.layer,
	CreateInvite.layer,
	RevokeInvite.layer,
	UpdateUserRole.layer,
	RemoveUser.layer
);
