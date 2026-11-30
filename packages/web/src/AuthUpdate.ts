import { Command, Component, UiSchema } from "@effect/ui";
import { Effect, Option, Schema } from "effect";

import { Appearance } from "./Appearance.ts";
import { Register, SetUp, SignIn } from "./AuthCommands.ts";
import type { AuthProblem } from "./AuthCommands.ts";
import { afterPaint, focusNow, hasElement } from "./Dom.ts";
import { Load } from "./HardNavigation.ts";
import { AuthMode, HubRequest } from "./HubContract.ts";
import { AuthField, EMPTY_AUTH_FORM } from "./Model.ts";
import type { AuthForm } from "./Model.ts";

export const MIN_PASSWORD = 8;

export const AUTH_FIELD_ID: Readonly<Record<AuthField, string>> = {
	displayName: "auth-display-name",
	username: "auth-username",
	password: "auth-password",
};

export const AuthMessage = UiSchema.TaggedEnum({
	ChangedAuthField: { field: AuthField, value: Schema.String },
	ClickedShowPassword: {},
	SubmittedLogin: {},
	SubmittedSetup: {},
	SubmittedRegister: {},
	FailedAuthForm: { reason: Schema.String },
	CheckedInvite: {},
	ClickedSignOut: {},
	ClickedSso: { href: Schema.String },
	ClickedTheme: { appearance: Appearance },
});

export type AuthMessage = typeof AuthMessage.Type;

export const FocusAuthField = Command.make(
	"FocusAuthField",
	{ args: { field: AuthField } },
	({ field }) =>
		afterPaint.pipe(
			Effect.andThen(
				Effect.suspend(() =>
					hasElement(`#${AUTH_FIELD_ID[field]}`)
						? focusNow(`#${AUTH_FIELD_ID[field]}`)
						: focusNow(".auth-main", {
								preventScroll: true,
								makeFocusable: true,
							})
				)
			),
			Effect.as(Component.noop)
		)
);

export const firstFieldOf = (mode: AuthMode): AuthField =>
	AuthMode.guards.Login(mode) ? "username" : "displayName";

type AuthCommandOf<C> =
	C extends Command.Command<infer _M, infer R>
		? Command.Command<AuthMessage | Component.Noop, R>
		: never;

const failedForm = ({ reason }: AuthProblem): AuthMessage =>
	AuthMessage.FailedAuthForm({ reason });

const signIn = (args: {
	readonly username: string;
	readonly password: string;
	readonly redirect: string;
}) =>
	Command.match(SignIn.make(args), {
		onSuccess: () => Component.noop,
		onFailure: failedForm,
	});

const setUp = (args: {
	readonly displayName: string;
	readonly username: string;
	readonly password: string;
}) =>
	Command.match(SetUp.make(args), {
		onSuccess: () => Component.noop,
		onFailure: failedForm,
	});

const register = (args: {
	readonly token: string;
	readonly displayName: string;
	readonly username: string;
	readonly password: string;
}) =>
	Command.match(Register.make(args), {
		onSuccess: () => Component.noop,
		onFailure: failedForm,
	});

const focusField = (field: AuthField) => FocusAuthField.make({ field });

const leave = (href: string) => Load.make({ href });

export type AuthCommand =
	| AuthCommandOf<ReturnType<typeof signIn>>
	| AuthCommandOf<ReturnType<typeof setUp>>
	| AuthCommandOf<ReturnType<typeof register>>
	| AuthCommandOf<ReturnType<typeof focusField>>
	| AuthCommandOf<ReturnType<typeof leave>>;

export interface AuthNext {
	readonly form: AuthForm;
	readonly commands: ReadonlyArray<AuthCommand>;
	readonly sends: ReadonlyArray<HubRequest>;
}

export interface AuthContext {
	readonly mode: AuthMode;
	readonly isOnline: boolean;
	readonly invite: Option.Option<string>;
}

const kept = (form: AuthForm): AuthNext => ({ form, commands: [], sends: [] });

const running = (
	form: AuthForm,
	...commands: ReadonlyArray<AuthCommand>
): AuthNext => ({ form, commands, sends: [] });

const OFFLINE = "Can't reach Prosody. Check your connection and try again.";

const refuse = (form: AuthForm, problem: string): AuthNext =>
	kept({ ...form, problem: Option.some(problem), invalid: Option.none() });

const refuseField = (
	form: AuthForm,
	field: AuthField,
	problem: string
): AuthNext =>
	running(
		{ ...form, problem: Option.some(problem), invalid: Option.some(field) },
		focusField(field)
	);

const submitting = (form: AuthForm): AuthForm => ({
	...form,
	isSubmitting: true,
	problem: Option.none(),
	invalid: Option.none(),
});

export const credentialsOf = (form: AuthForm) => ({
	displayName: form.displayName.trim(),
	username: form.username.trim().toLowerCase(),
	password: form.password,
});

const newAccountRefusal = (
	form: AuthForm,
	isOnline: boolean
): Option.Option<AuthNext> => {
	const { username, password } = credentialsOf(form);

	if (!isOnline) {
		return Option.some(refuse(form, OFFLINE));
	}

	if (username === "") {
		return Option.some(refuseField(form, "username", "Choose a username."));
	}

	return password.length < MIN_PASSWORD
		? Option.some(
				refuseField(
					form,
					"password",
					`A password is at least ${MIN_PASSWORD} characters.`
				)
			)
		: Option.none();
};

const submitLoginForm = (form: AuthForm, context: AuthContext): AuthNext => {
	const { username, password } = credentialsOf(form);

	if (!AuthMode.guards.Login(context.mode)) {
		return kept(form);
	}

	if (!context.isOnline) {
		return refuse(form, OFFLINE);
	}

	if (username === "") {
		return refuseField(form, "username", "Enter your username.");
	}

	if (password === "") {
		return refuseField(form, "password", "Enter your password.");
	}

	return running(
		submitting(form),
		signIn({ username, password, redirect: context.mode.redirect })
	);
};

const submitSetupForm = (form: AuthForm, context: AuthContext): AuthNext =>
	Option.getOrElse(newAccountRefusal(form, context.isOnline), () =>
		running(submitting(form), setUp(credentialsOf(form)))
	);

const submitRegisterForm = (form: AuthForm, context: AuthContext): AuthNext =>
	Option.match(context.invite, {
		onNone: () => kept(form),
		onSome: (token) =>
			Option.getOrElse(newAccountRefusal(form, context.isOnline), () =>
				running(submitting(form), register({ token, ...credentialsOf(form) }))
			),
	});

const changeField = (
	form: AuthForm,
	field: AuthField,
	value: string
): AuthForm => ({
	displayName: field === "displayName" ? value : form.displayName,
	username: field === "username" ? value : form.username,
	password: field === "password" ? value : form.password,
	isSubmitting: form.isSubmitting,
	isPasswordShown: form.isPasswordShown,
	problem: Option.none(),
	invalid: Option.none(),
});

export const authInit = (mode: AuthMode): AuthNext =>
	running(EMPTY_AUTH_FORM, focusField(firstFieldOf(mode)));

export const authUpdate = (
	form: AuthForm,
	message: AuthMessage,
	context: AuthContext
): AuthNext =>
	AuthMessage.match(message, {
		ChangedAuthField: ({ field, value }) =>
			kept(changeField(form, field, value)),
		ClickedShowPassword: () =>
			running(
				{ ...form, isPasswordShown: !form.isPasswordShown },
				focusField("password")
			),
		SubmittedLogin: () => submitLoginForm(form, context),
		SubmittedSetup: () => submitSetupForm(form, context),
		SubmittedRegister: () => submitRegisterForm(form, context),
		FailedAuthForm: ({ reason }) => {
			const isLogin = AuthMode.guards.Login(context.mode);

			return running(
				{
					...form,
					password: isLogin ? "" : form.password,
					isSubmitting: false,
					problem: Option.some(reason),
					invalid: Option.none(),
				},
				focusField(isLogin ? "password" : "username")
			);
		},
		CheckedInvite: () => running(form, focusField("displayName")),
		ClickedSignOut: () => ({
			form,
			commands: [],
			sends: [HubRequest.RequestedSignOut()],
		}),
		ClickedSso: ({ href }) => running(form, leave(href)),
		ClickedTheme: ({ appearance }) => ({
			form,
			commands: [],
			sends: [HubRequest.ChangedAppearance({ appearance })],
		}),
	});
