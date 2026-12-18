import { Role } from "@prosody/domain/Reader.id";
import { Duration, Effect, Layer, Schema } from "effect";
import { HttpClient } from "effect/http";
import { Command, Component, Query } from "effect/ui";

import { AuthApi, forgetReader, reasonOf, saveReader } from "./AuthApi.ts";
import type { AuthFailure } from "./AuthApi.ts";
import { HardNavigation } from "./HardNavigation.ts";
import { HubMessage } from "./HubContract.ts";
import { AuthUser } from "./Model.ts";
import { clearPrivateDeviceData, notifyAuthChange } from "./PrivateDevice.ts";
import { loginPath, shelfPath } from "./Route.ts";

const TRY_AGAIN_AFTER = Duration.seconds(5);

export class AuthProblem extends Schema.TaggedError<AuthProblem>()(
	"AuthProblem",
	{ reason: Schema.String }
) {}

const problemOf = (error: AuthFailure): AuthProblem =>
	new AuthProblem({ reason: reasonOf(error) });

export const InviteChecked = Schema.Struct({
	invite: Schema.Struct({ role: Role, expiresAt: Schema.Finite }),
	localAuth: Schema.Boolean,
});

export type InviteChecked = typeof InviteChecked.Type;

export class FetchMe extends Command.Service<FetchMe>()("FetchMe", {
	success: HubMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const auth = yield* AuthApi;

			return () =>
				auth.me.pipe(
					Effect.match({
						onSuccess: (me) => HubMessage.ReceivedMe({ me }),
						onFailure: (error) =>
							HubMessage.FailedMe({ reason: reasonOf(error) }),
					})
				);
		})
	);
}

export class TryAgain extends Command.Service<TryAgain>()("TryAgain", {
	success: HubMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const client = yield* HttpClient.HttpClient;

			const isAnswering = client.head("/").pipe(
				Effect.map(
					(response) => response.status >= 200 && response.status < 300
				),
				Effect.timeout(TRY_AGAIN_AFTER),
				Effect.orElseSucceed(() => false)
			);

			return () =>
				isAnswering.pipe(
					Effect.delay(TRY_AGAIN_AFTER),
					Effect.repeat({ until: (isUp) => isUp }),
					Effect.as(HubMessage.WentOnline())
				);
		})
	);
}

export class SignIn extends Command.Service<SignIn>()("SignIn", {
	args: {
		username: Schema.String,
		password: Schema.String,
		redirect: Schema.String,
	},
	error: AuthProblem,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const auth = yield* AuthApi;
			const navigation = yield* HardNavigation;

			return ({ username, password, redirect }) =>
				auth
					.login({ username, password })
					.pipe(
						Effect.mapError(problemOf),
						Effect.andThen(navigation.load(redirect)),
						Effect.as(Component.noop)
					);
		})
	);
}

export class SetUp extends Command.Service<SetUp>()("SetUp", {
	args: {
		displayName: Schema.String,
		username: Schema.String,
		password: Schema.String,
	},
	error: AuthProblem,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const auth = yield* AuthApi;
			const navigation = yield* HardNavigation;

			return (account) =>
				auth
					.setup(account)
					.pipe(
						Effect.mapError(problemOf),
						Effect.andThen(navigation.load(shelfPath)),
						Effect.as(Component.noop)
					);
		})
	);
}

export class Register extends Command.Service<Register>()("Register", {
	args: {
		token: Schema.String,
		displayName: Schema.String,
		username: Schema.String,
		password: Schema.String,
	},
	error: AuthProblem,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const auth = yield* AuthApi;
			const navigation = yield* HardNavigation;

			return ({ token, displayName, username, password }) =>
				auth
					.register(token, { displayName, username, password })
					.pipe(
						Effect.mapError(problemOf),
						Effect.andThen(navigation.load(shelfPath)),
						Effect.as(Component.noop)
					);
		})
	);
}

export class SignOut extends Command.Service<SignOut>()("SignOut", {
	error: AuthProblem,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const auth = yield* AuthApi;
			const navigation = yield* HardNavigation;

			return () =>
				auth.logout.pipe(
					Effect.mapError(problemOf),
					Effect.andThen(clearPrivateDeviceData()),
					Effect.andThen(notifyAuthChange("signedOut", null)),
					Effect.andThen(forgetReader),
					Effect.andThen(navigation.load(loginPath)),
					Effect.as(Component.noop)
				);
		})
	);
}

export class LeaveSignedOut extends Command.Service<LeaveSignedOut>()(
	"LeaveSignedOut",
	{}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const navigation = yield* HardNavigation;

			return () =>
				clearPrivateDeviceData().pipe(
					Effect.andThen(forgetReader),
					Effect.andThen(navigation.load(loginPath))
				);
		})
	);
}

export class ReloadAs extends Command.Service<ReloadAs>()("ReloadAs", {
	args: { user: AuthUser, href: Schema.String },
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const navigation = yield* HardNavigation;

			return ({ user, href }) =>
				clearPrivateDeviceData(user.id).pipe(
					Effect.andThen(notifyAuthChange("changedReader", user.id)),
					Effect.andThen(saveReader(user)),
					Effect.andThen(navigation.load(href))
				);
		})
	);
}

export const SaveReader = Command.make(
	"SaveReader",
	{ args: { user: AuthUser } },
	({ user }) => saveReader(user).pipe(Effect.as(Component.noop))
);

export const ForgetReader = Command.make("ForgetReader", {}, () =>
	forgetReader.pipe(Effect.as(Component.noop))
);

export class CheckInvite extends Query.Service<CheckInvite>()("CheckInvite", {
	args: { token: Schema.String },
	success: InviteChecked,
	error: AuthProblem,
	staleTime: "Infinity",
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const auth = yield* AuthApi;

			return ({ token }) =>
				auth.checkInvite(token).pipe(Effect.mapError(problemOf));
		})
	);
}

export const AuthCommands = Layer.mergeAll(
	FetchMe.layer,
	TryAgain.layer,
	SignIn.layer,
	SetUp.layer,
	Register.layer,
	SignOut.layer,
	LeaveSignedOut.layer,
	ReloadAs.layer
);
