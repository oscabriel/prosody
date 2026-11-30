import { Head } from "@effect/ui";
import type { View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Role } from "@prosody/domain/Reader.id";
import { Array as Arr, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { CheckInvite } from "./AuthCommands.ts";
import type { AuthProblem, InviteChecked } from "./AuthCommands.ts";
import {
	AUTH_FIELD_ID,
	AuthMessage,
	authInit,
	authUpdate,
	MIN_PASSWORD,
} from "./AuthUpdate.ts";
import type { AuthContext } from "./AuthUpdate.ts";
import { AuthMode, HubKey } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { AuthForm, AuthState, InviteCheck } from "./Model.ts";
import type { AuthField, SingleSignOn } from "./Model.ts";
import { userOf } from "./Readers.ts";
import { loginPath, shelfPath } from "./Route.ts";
import {
	authShellView,
	badgeView,
	themeButtonView,
	toggledAppearance,
} from "./Ui.ts";

export const AuthPageProps = Schema.Struct({ mode: AuthMode });

export type AuthPageProps = typeof AuthPageProps.Type;

export const AuthPageEvents = Schema.Never;

type H = Html.H<AuthMessage>;

type InviteResult = AsyncResult.AsyncResult<InviteChecked, AuthProblem>;

const UNREACHABLE = "Can't reach Prosody. Check your connection and try again.";

export const inviteCheckOf = (
	token: string,
	result: InviteResult
): InviteCheck =>
	AsyncResult.matchWithError(result, {
		onInitial: () => InviteCheck.Checking({ token }),
		onError: ({ reason }) => InviteCheck.Invalid({ token, reason }),
		onDefect: () => InviteCheck.Invalid({ token, reason: UNREACHABLE }),
		onSuccess: ({ value, waiting }) =>
			waiting
				? InviteCheck.Checking({ token })
				: InviteCheck.Valid({
						token,
						role: value.invite.role,
						expiresAt: value.invite.expiresAt,
						localAuth: value.localAuth,
					}),
	});

const inviteOf = (mode: AuthMode, result: InviteResult): InviteCheck =>
	AuthMode.guards.Invite(mode)
		? inviteCheckOf(mode.token, result)
		: InviteCheck.Idle();

const validTokenOf = (invite: InviteCheck): Option.Option<string> =>
	InviteCheck.guards.Valid(invite) ? Option.some(invite.token) : Option.none();

const contextOf = (
	mode: AuthMode,
	hub: HubShared,
	result: InviteResult
): AuthContext => ({
	mode,
	isOnline: hub.isOnline,
	invite: validTokenOf(inviteOf(mode, result)),
});

interface SignInOptions {
	readonly localAuth: boolean;
	readonly oidc: Option.Option<SingleSignOn>;
}

const optionsOf = (hub: HubShared): SignInOptions =>
	AuthState.guards.SignedOut(hub.auth)
		? { localAuth: hub.auth.localAuth, oidc: hub.auth.oidc }
		: { localAuth: true, oidc: Option.none() };

interface AuthView {
	readonly form: AuthForm;
	readonly hub: HubShared;
}

const themeButton = (h: H, hub: HubShared) =>
	themeButtonView(h, hub).on(
		"click",
		AuthMessage.ClickedTheme({ appearance: toggledAppearance(hub) })
	);

const cardView = <C extends View.Children<AuthMessage>>(
	h: H,
	title: string,
	lede: string,
	children: C
) =>
	h.section
		.class("auth-card")
		.attr("aria-labelledby", "auth-title")
		.children(
			h.h1.class("auth-title").id("auth-title").children(title),
			lede !== "" && h.p.class("auth-lede").children(lede),
			children
		);

const bannerView = (h: H, text: string, tone: "danger" | "warn") =>
	h.div
		.class(tone === "danger" ? "banner banner-danger" : "banner banner-warn")
		.attr("role", tone === "danger" ? "alert" : "status")
		.children(h.span.children(text));

const problemView = (h: H, form: AuthForm) =>
	Option.isNone(form.invalid) &&
	Option.getOrUndefined(
		Option.map(form.problem, (problem) => bannerView(h, problem, "danger"))
	);

const offlineView = (h: H, hub: HubShared) =>
	!hub.isOnline &&
	bannerView(h, "You are offline. Signing in needs Prosody to answer.", "warn");

interface FieldSpec {
	readonly field: AuthField;
	readonly label: string;
	readonly type: "text" | "password";
	readonly autocomplete: string;
	readonly hint: string;
	readonly isRequired: boolean;
	readonly isFirst: boolean;
}

const faultOf = (form: AuthForm, field: AuthField): Option.Option<string> =>
	Option.exists(form.invalid, (invalid) => invalid === field)
		? form.problem
		: Option.none();

const revealView = (h: H, form: AuthForm, id: string) =>
	h.button
		.attrs({
			type: "button",
			"aria-controls": id,
			"aria-pressed": `${form.isPasswordShown}`,
			"aria-label": "Show password",
		})
		.class("input-reveal")
		.disabled(form.isSubmitting)
		.on("click", AuthMessage.ClickedShowPassword())
		.children(form.isPasswordShown ? "Hide" : "Show");

const noteView = (
	h: H,
	id: string,
	spec: FieldSpec,
	fault: Option.Option<string>
) =>
	Option.match(fault, {
		onSome: (problem) =>
			h.p
				.class("field-error")
				.id(`${id}-note`)
				.attr("role", "alert")
				.children(problem),
		onNone: () =>
			spec.hint !== "" &&
			h.p.class("field-hint").id(`${id}-note`).children(spec.hint),
	});

const hasNote = (spec: FieldSpec, fault: Option.Option<string>): boolean =>
	Option.isSome(fault) || spec.hint !== "";

const fieldView = (h: H, form: AuthForm, spec: FieldSpec) => {
	const id = AUTH_FIELD_ID[spec.field];
	const fault = faultOf(form, spec.field);
	const isPassword = spec.type === "password";
	const isUsername = spec.field === "username";

	const input = h.input
		.id(id)
		.class(isPassword ? "input input-revealable" : "input")
		.attrs({
			name: spec.field,
			type: isPassword && form.isPasswordShown ? "text" : spec.type,
			autocomplete: spec.autocomplete,
			required: spec.isRequired ? "" : undefined,
			autofocus: spec.isFirst ? "" : undefined,
			"aria-invalid": `${Option.isSome(fault)}`,
			autocapitalize: isUsername ? "none" : undefined,
			spellcheck: isUsername ? "false" : undefined,
			"aria-describedby": hasNote(spec, fault) ? `${id}-note` : undefined,
		})
		.disabled(form.isSubmitting)
		.value(form[spec.field])
		.on("input", ({ value }) =>
			AuthMessage.ChangedAuthField({ field: spec.field, value })
		);

	return h.div
		.class("field-group")
		.children(
			h.label.class("field-label").attr("for", id).children(spec.label),
			isPassword
				? h.div.class("input-wrap").children(input, revealView(h, form, id))
				: input,
			noteView(h, id, spec, fault)
		);
};

const DISPLAY_NAME: FieldSpec = {
	field: "displayName",
	label: "Display name",
	type: "text",
	autocomplete: "name",
	hint: "How Prosody greets you. Leave it empty to use your username.",
	isRequired: false,
	isFirst: true,
};

const NEW_USERNAME: FieldSpec = {
	field: "username",
	label: "Username",
	type: "text",
	autocomplete: "username",
	hint: "Lowercase letters, digits, dots, dashes or underscores.",
	isRequired: true,
	isFirst: false,
};

const NEW_PASSWORD: FieldSpec = {
	field: "password",
	label: "Password",
	type: "password",
	autocomplete: "new-password",
	hint: `At least ${MIN_PASSWORD} characters.`,
	isRequired: true,
	isFirst: false,
};

const LOGIN_USERNAME: FieldSpec = {
	field: "username",
	label: "Username",
	type: "text",
	autocomplete: "username",
	hint: "",
	isRequired: true,
	isFirst: true,
};

const LOGIN_PASSWORD: FieldSpec = {
	field: "password",
	label: "Password",
	type: "password",
	autocomplete: "current-password",
	hint: "",
	isRequired: true,
	isFirst: false,
};

const submitView = (
	h: H,
	{ form, hub }: AuthView,
	label: string,
	busy: string,
	isPrimary: boolean
) =>
	h.button
		.attrs({ type: "submit", "aria-busy": `${form.isSubmitting}` })
		.class(
			isPrimary ? "btn btn-primary btn-block" : "btn btn-secondary btn-block"
		)
		.disabled(form.isSubmitting || !hub.isOnline)
		.children(form.isSubmitting ? busy : label);

export const oidcHref = (redirect: string): string =>
	`/auth/oidc/start?${new URLSearchParams({ redirect }).toString()}`;

const oidcButtonView = (
	h: H,
	hub: HubShared,
	oidc: SingleSignOn,
	redirect: string,
	isPrimary: boolean
) => {
	const look = isPrimary
		? "btn btn-primary btn-block"
		: "btn btn-secondary btn-block";

	const label = `Sign in with ${oidc.displayName}`;
	const href = oidcHref(redirect);

	return hub.isOnline
		? h.a
				.class(look)
				.attr("href", href)
				.on(
					"click",
					({ button, ctrl, meta, shift, alt }) =>
						button !== 0 || ctrl || meta || shift || alt
							? undefined
							: AuthMessage.ClickedSso({ href }),
					{ preventDefault: true }
				)
				.children(label)
		: h.button
				.attr("type", "button")
				.class(look)
				.disabled(true)
				.children(label);
};

const dividerView = (h: H) =>
	h.div
		.class("auth-divider")
		.attr("role", "separator")
		.children(h.span.children("or"));

const formView = <C extends View.Children<AuthMessage>>(
	h: H,
	label: string,
	onSubmit: AuthMessage,
	children: C
) =>
	h.form
		.class("auth-form")
		.attrs({ novalidate: "", "aria-label": label })
		.on("submit", onSubmit, { preventDefault: true })
		.children(children);

const loginView = (
	h: H,
	view: AuthView,
	redirect: string,
	ssoFailed: boolean
) => {
	const options = optionsOf(view.hub);

	const oidc = Option.map(options.oidc, (sso) =>
		oidcButtonView(h, view.hub, sso, redirect, true)
	);

	const hasOidc = Option.isSome(oidc);

	return cardView(
		h,
		"Sign in",
		"Your shelf, your places and the books kept on this device.",
		[
			ssoFailed &&
				bannerView(
					h,
					"Single sign-on did not finish. Try again, or sign in another way.",
					"danger"
				),
			offlineView(h, view.hub),
			problemView(h, view.form),
			Option.getOrUndefined(oidc),
			options.localAuth && hasOidc && dividerView(h),
			options.localAuth &&
				formView(h, "Sign in with a password", AuthMessage.SubmittedLogin(), [
					fieldView(h, view.form, LOGIN_USERNAME),
					fieldView(h, view.form, LOGIN_PASSWORD),
					submitView(h, view, "Sign in", "Signing in…", !hasOidc),
				]),
			!hasOidc &&
				!options.localAuth &&
				h.p
					.class("auth-lede")
					.children(
						"Sign-in is not set up on this host yet. Ask whoever runs it."
					),
		]
	);
};

const setupView = (h: H, view: AuthView) => {
	const options = optionsOf(view.hub);

	return cardView(
		h,
		"Set up Prosody",
		"Make the first account. It is an admin, so it can invite readers and run the desk.",
		[
			offlineView(h, view.hub),
			problemView(h, view.form),
			formView(h, "Make the first account", AuthMessage.SubmittedSetup(), [
				fieldView(h, view.form, DISPLAY_NAME),
				fieldView(h, view.form, NEW_USERNAME),
				fieldView(h, view.form, NEW_PASSWORD),
				submitView(h, view, "Set up Prosody", "Setting up…", true),
			]),
			Option.isSome(options.oidc) && dividerView(h),
			Option.getOrUndefined(
				Option.map(options.oidc, (sso) =>
					oidcButtonView(h, view.hub, sso, shelfPath, false)
				)
			),
		]
	);
};

const roleLabel = (role: Role): string =>
	role === "admin" ? "Admin" : "Reader";

const expiryOf = (at: number): string =>
	new Date(at).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "long",
	});

const signInInsteadView = (h: H) =>
	h.p
		.class("auth-foot")
		.children(
			"Already have an account? ",
			h.a.class("text-link").attr("href", loginPath).children("Sign in")
		);

const registerView = (
	h: H,
	view: AuthView,
	role: Role,
	expiresAt: number,
	localAuth: boolean
) => {
	const options = optionsOf(view.hub);

	const head = h.div
		.class("auth-invite-meta")
		.children(
			badgeView(
				h,
				roleLabel(role),
				role === "admin" ? "ink" : "neutral",
				false
			),
			h.span.children(`Expires ${expiryOf(expiresAt)}`)
		);

	if (!localAuth) {
		return [
			head,
			h.p
				.class("auth-lede")
				.children(
					"Password accounts are turned off on this host, so this invite cannot make one."
				),
			Option.getOrUndefined(
				Option.map(options.oidc, (sso) =>
					oidcButtonView(h, view.hub, sso, shelfPath, true)
				)
			),
		];
	}

	return [
		head,
		offlineView(h, view.hub),
		problemView(h, view.form),
		formView(h, "Make your account", AuthMessage.SubmittedRegister(), [
			fieldView(h, view.form, DISPLAY_NAME),
			fieldView(h, view.form, NEW_USERNAME),
			fieldView(h, view.form, NEW_PASSWORD),
			submitView(h, view, "Make my account", "Making it…", true),
		]),
		signInInsteadView(h),
	];
};

const signedInInviteView = (h: H, hub: HubShared, displayName: string) =>
	cardView(
		h,
		"You are already signed in",
		`You are signed in as ${displayName}. Sign out first to use this invite for a new account.`,
		[
			h.div
				.class("auth-actions")
				.children(
					h.a
						.class("btn btn-primary btn-block")
						.attr("href", shelfPath)
						.children("Go to the shelf"),
					h.button
						.attr("type", "button")
						.class("btn btn-secondary btn-block")
						.disabled(!hub.isOnline)
						.on("click", AuthMessage.ClickedSignOut())
						.children("Sign out")
				),
		]
	);

const inviteView = (h: H, view: AuthView, invite: InviteCheck) =>
	Option.match(userOf(view.hub), {
		onSome: (user) => signedInInviteView(h, view.hub, user.displayName),
		onNone: () =>
			InviteCheck.match(invite, {
				Idle: () => cardView(h, "You are invited", "Checking your invite…", []),
				Checking: () =>
					cardView(h, "You are invited", "Checking your invite…", []),
				Invalid: ({ reason }) =>
					cardView(h, "This invite can't be used", reason, [
						h.p
							.class("auth-lede")
							.children("Ask whoever sent it for a new link."),
						signInInsteadView(h),
					]),
				Valid: ({ role, expiresAt, localAuth }) =>
					cardView(
						h,
						"You are invited",
						"Make an account to open the shelf, keep your place and read on any device.",
						registerView(h, view, role, expiresAt, localAuth)
					),
			}),
	});

export const titleOf = (mode: AuthMode): string =>
	AuthMode.match(mode, {
		Login: () => "Sign in · Prosody",
		Setup: () => "Set up Prosody",
		Invite: () => "Join Prosody",
	});

export const AuthPage = Html.component({
	name: "AuthPage",
	props: AuthPageProps,
	model: AuthForm,
	message: AuthMessage,
	events: AuthPageEvents,
	reads: { hub: HubKey },
	queries: {
		invite: {
			query: CheckInvite,
			args: ({ props }) =>
				AuthMode.guards.Invite(props.mode)
					? { token: props.mode.token }
					: undefined,
			dropPrevious: true,
			onChange: (result) =>
				AsyncResult.isSuccess(result) && !result.waiting
					? AuthMessage.CheckedInvite()
					: undefined,
		},
	},
	restore: false,
}).make({
	init: ($) => {
		const next = authInit($.props.mode);

		return $.set(next.form).run(...next.commands);
	},
	update: ($, message) => {
		const next = authUpdate(
			$.model,
			message,
			contextOf($.props.mode, $.reads.hub, $.queries.invite)
		);

		const step = $.set(next.form).run(...next.commands);

		return Option.match(Arr.head(next.sends), {
			onNone: () => step,
			onSome: (request) => step.send(HubKey, request),
		});
	},
	head: ({ props }) => [Head.title(titleOf(props.mode))],
	view: (h, model) => {
		const { hub } = h.reads;
		const view: AuthView = { form: model, hub };

		const card = AuthMode.match(h.props.mode, {
			Login: ({ redirect, ssoFailed }) =>
				loginView(h, view, redirect, ssoFailed),
			Setup: () => setupView(h, view),
			Invite: () =>
				inviteView(h, view, inviteOf(h.props.mode, h.queries.invite)),
		});

		return authShellView(h, [themeButton(h, hub)], [card]);
	},
});
