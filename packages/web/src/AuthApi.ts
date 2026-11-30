import type { Role } from "@prosody/domain/Reader.id";
import {
	Context,
	Duration,
	Effect,
	Layer,
	Option,
	Predicate,
	Schema,
} from "effect";
import type { Cause } from "effect";
import type { HttpBody, HttpClientError } from "effect/http";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { AuthSession, AuthUser, Invite, SingleSignOn } from "./Model.ts";
import type { Me } from "./Model.ts";

export class AuthRefused extends Schema.TaggedError<AuthRefused>()(
	"AuthRefused",
	{ status: Schema.Int, reason: Schema.String }
) {}

export const READER_STORE = "prosody:reader";

export const ANSWER_WITHIN = Duration.seconds(5);

const UNREACHABLE = "Can't reach Prosody. Check your connection and try again.";

const Refusal = Schema.Struct({ error: Schema.String });

const MeWire = Schema.Struct({
	user: Schema.NullOr(AuthUser),
	session: Schema.NullOr(AuthSession),
	setupRequired: Schema.Boolean,
	localAuth: Schema.Boolean,
	oidc: Schema.NullOr(SingleSignOn),
});

const SignedInWire = Schema.Struct({ user: AuthUser });

const SessionsWire = Schema.Struct({ sessions: Schema.Array(AuthSession) });

const SessionWire = Schema.Struct({ session: AuthSession });

const InvitesWire = Schema.Struct({ invites: Schema.Array(Invite) });

const CreatedWire = Schema.Struct({ invite: Invite, path: Schema.String });

const InviteCheckWire = Schema.Struct({
	invite: Schema.Struct({
		role: Schema.Literals(["admin", "reader"]),
		expiresAt: Schema.Finite,
	}),
	localAuth: Schema.Boolean,
});

const UsersWire = Schema.Struct({ users: Schema.Array(AuthUser) });

const UserWire = Schema.Struct({ user: AuthUser });

const isOk = (response: HttpClientResponse.HttpClientResponse): boolean =>
	response.status >= 200 && response.status < 300;

const refused = (response: HttpClientResponse.HttpClientResponse) =>
	HttpClientResponse.schemaBodyJson(Refusal)(response).pipe(
		Effect.map(({ error }) => error),
		Effect.orElseSucceed(() => `Prosody answered ${response.status}`),
		Effect.flatMap((reason) =>
			Effect.fail(new AuthRefused({ status: response.status, reason }))
		)
	);

const accepted = (
	response: HttpClientResponse.HttpClientResponse
): Effect.Effect<HttpClientResponse.HttpClientResponse, AuthRefused> =>
	isOk(response) ? Effect.succeed(response) : refused(response);

const answer =
	<S extends Schema.Constraint>(schema: S) =>
	(response: HttpClientResponse.HttpClientResponse) =>
		Effect.flatMap(
			accepted(response),
			HttpClientResponse.schemaBodyJson(schema)
		);

const nothing = (response: HttpClientResponse.HttpClientResponse) =>
	Effect.asVoid(accepted(response));

const segment = (value: string): string => encodeURIComponent(value);

export type AuthFailure =
	| AuthRefused
	| Cause.TimeoutError
	| HttpClientError.HttpClientError
	| HttpBody.HttpBodyError
	| Schema.SchemaError;

export const reasonOf = (error: AuthFailure): string =>
	Predicate.isTagged(error, "AuthRefused") ? error.reason : UNREACHABLE;

const withBody = (
	request: HttpClientRequest.HttpClientRequest,
	body: Schema.Json
) => HttpClientRequest.bodyJson(request, body);

const meOf = (wire: typeof MeWire.Type): Me => ({
	user: Option.fromNullishOr(wire.user),
	session: Option.fromNullishOr(wire.session),
	setupRequired: wire.setupRequired,
	localAuth: wire.localAuth,
	oidc: Option.fromNullishOr(wire.oidc),
});

export interface Credentials {
	readonly username: string;
	readonly password: string;
}

export interface NewAccount extends Credentials {
	readonly displayName: string;
}

export type CreatedInvite = typeof CreatedWire.Type;

export type CheckedInvite = typeof InviteCheckWire.Type;

export class AuthApi extends Context.Service<
	AuthApi,
	{
		readonly me: Effect.Effect<Me, AuthFailure>;
		readonly setup: (
			account: NewAccount
		) => Effect.Effect<AuthUser, AuthFailure>;
		readonly login: (
			credentials: Credentials
		) => Effect.Effect<AuthUser, AuthFailure>;
		readonly register: (
			token: string,
			account: NewAccount
		) => Effect.Effect<AuthUser, AuthFailure>;
		readonly logout: Effect.Effect<void, AuthFailure>;
		readonly sessions: Effect.Effect<ReadonlyArray<AuthSession>, AuthFailure>;
		readonly renameSession: (
			deviceName: string
		) => Effect.Effect<AuthSession, AuthFailure>;
		readonly revokeSession: (id: string) => Effect.Effect<void, AuthFailure>;
		readonly invites: Effect.Effect<ReadonlyArray<Invite>, AuthFailure>;
		readonly createInvite: (
			role: Role,
			note: string
		) => Effect.Effect<CreatedInvite, AuthFailure>;
		readonly revokeInvite: (id: string) => Effect.Effect<void, AuthFailure>;
		readonly checkInvite: (
			token: string
		) => Effect.Effect<CheckedInvite, AuthFailure>;
		readonly users: Effect.Effect<ReadonlyArray<AuthUser>, AuthFailure>;
		readonly updateRole: (
			id: string,
			role: Role
		) => Effect.Effect<AuthUser, AuthFailure>;
		readonly removeUser: (id: string) => Effect.Effect<void, AuthFailure>;
	}
>()("prosody/AuthApi", {
	make: Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;

		const execute = (request: HttpClientRequest.HttpClientRequest) =>
			client.execute(request);

		const send = (
			request: HttpClientRequest.HttpClientRequest,
			body: Schema.Json
		) => Effect.flatMap(withBody(request, body), execute);

		const me = execute(HttpClientRequest.get("/auth/me")).pipe(
			Effect.flatMap(answer(MeWire)),
			Effect.timeout(ANSWER_WITHIN),
			Effect.map(meOf),
			Effect.withSpan("AuthApi.me")
		);

		const setup = Effect.fn("AuthApi.setup")(function* (account: NewAccount) {
			const { user } = yield* send(HttpClientRequest.post("/auth/setup"), {
				...account,
			}).pipe(Effect.flatMap(answer(SignedInWire)));

			return user;
		});

		const login = Effect.fn("AuthApi.login")(function* (
			credentials: Credentials
		) {
			const { user } = yield* send(HttpClientRequest.post("/auth/login"), {
				...credentials,
			}).pipe(Effect.flatMap(answer(SignedInWire)));

			return user;
		});

		const register = Effect.fn("AuthApi.register")(function* (
			token: string,
			account: NewAccount
		) {
			const { user } = yield* send(HttpClientRequest.post("/auth/register"), {
				token,
				...account,
			}).pipe(Effect.flatMap(answer(SignedInWire)));

			return user;
		});

		const logout = execute(HttpClientRequest.post("/auth/logout")).pipe(
			Effect.flatMap(nothing),
			Effect.withSpan("AuthApi.logout")
		);

		const sessions = execute(HttpClientRequest.get("/auth/sessions")).pipe(
			Effect.flatMap(answer(SessionsWire)),
			Effect.map((wire) => wire.sessions),
			Effect.withSpan("AuthApi.sessions")
		);

		const renameSession = Effect.fn("AuthApi.renameSession")(function* (
			deviceName: string
		) {
			const { session } = yield* send(
				HttpClientRequest.patch("/auth/session"),
				{
					deviceName,
				}
			).pipe(Effect.flatMap(answer(SessionWire)));

			return session;
		});

		const revokeSession = Effect.fn("AuthApi.revokeSession")(function* (
			id: string
		) {
			yield* execute(
				HttpClientRequest.delete(`/auth/sessions/${segment(id)}`)
			).pipe(Effect.flatMap(nothing));
		});

		const invites = execute(HttpClientRequest.get("/auth/invites")).pipe(
			Effect.flatMap(answer(InvitesWire)),
			Effect.map((wire) => wire.invites),
			Effect.withSpan("AuthApi.invites")
		);

		const createInvite = Effect.fn("AuthApi.createInvite")(function* (
			role: Role,
			note: string
		) {
			return yield* send(HttpClientRequest.post("/auth/invites"), {
				role,
				note,
			}).pipe(Effect.flatMap(answer(CreatedWire)));
		});

		const revokeInvite = Effect.fn("AuthApi.revokeInvite")(function* (
			id: string
		) {
			yield* execute(
				HttpClientRequest.delete(`/auth/invites/${segment(id)}`)
			).pipe(Effect.flatMap(nothing));
		});

		const checkInvite = Effect.fn("AuthApi.checkInvite")(function* (
			token: string
		) {
			return yield* execute(
				HttpClientRequest.get(`/auth/invites/${segment(token)}`)
			).pipe(Effect.flatMap(answer(InviteCheckWire)));
		});

		const users = execute(HttpClientRequest.get("/auth/users")).pipe(
			Effect.flatMap(answer(UsersWire)),
			Effect.map((wire) => wire.users),
			Effect.withSpan("AuthApi.users")
		);

		const updateRole = Effect.fn("AuthApi.updateRole")(function* (
			id: string,
			role: Role
		) {
			const { user } = yield* send(
				HttpClientRequest.patch(`/auth/users/${segment(id)}`),
				{ role }
			).pipe(Effect.flatMap(answer(UserWire)));

			return user;
		});

		const removeUser = Effect.fn("AuthApi.removeUser")(function* (id: string) {
			yield* execute(
				HttpClientRequest.delete(`/auth/users/${segment(id)}`)
			).pipe(Effect.flatMap(nothing));
		});

		return {
			me,
			setup,
			login,
			register,
			logout,
			sessions,
			renameSession,
			revokeSession,
			invites,
			createInvite,
			revokeInvite,
			checkInvite,
			users,
			updateRole,
			removeUser,
		};
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

const ReaderJson = Schema.fromJsonString(AuthUser);

export const savedReader = Effect.sync(() =>
	Schema.decodeOption(ReaderJson)(localStorage.getItem(READER_STORE) ?? "")
);

export const saveReader = (user: AuthUser) =>
	Effect.sync(() => {
		const json = Schema.encodeOption(ReaderJson)(user);

		if (Option.isSome(json)) {
			localStorage.setItem(READER_STORE, json.value);
		}
	});

export const forgetReader = Effect.sync(() => {
	localStorage.removeItem(READER_STORE);
});
