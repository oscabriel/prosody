import { Option } from "effect";
import { Command, Component, Router } from "effect/ui";

import {
	FetchMe,
	ForgetReader,
	LeaveSignedOut,
	ReloadAs,
	SaveReader,
	SignOut,
} from "./AuthCommands.ts";
import { andThen, doing, lostConnection, stay } from "./Connection.ts";
import type { HubCommand, HubNext } from "./Connection.ts";
import {
	ClearPrivateData,
	SyncWorkerReader,
	withoutPrivateCopies,
} from "./DeviceCopies.ts";
import { HubMessage } from "./HubContract.ts";
import type { HubModel, RoomReport } from "./HubContract.ts";
import { AuthState } from "./Model.ts";
import type { AuthUser, Flags, Me } from "./Model.ts";
import { LoadPlaces, sendWaiting } from "./Places.ts";
import { readerIn } from "./Readers.ts";
import {
	AppRoute,
	loginPathFor,
	loginQueryOf,
	Nav,
	addressOf,
	shelfPath,
} from "./Route.ts";
import { showToast } from "./Ui.ts";

export const startingAuth = (flags: Flags): AuthState =>
	Option.match(
		Option.filter(flags.reader, () => !flags.isOnline),
		{
			onNone: () => AuthState.Checking(),
			onSome: (user) => AuthState.SignedIn({ user, session: Option.none() }),
		}
	);

export const isListeningIn = (
	model: HubModel,
	reports: ReadonlyArray<RoomReport>
): boolean =>
	AppRoute.guards.Room(model.route) &&
	reports.some((report) => report.isListening);

export const redirectTo = (path: string): HubCommand =>
	Option.match(AppRoute.parse(path), {
		onNone: () => Nav.Shelf.replace().pipe(Command.asNoop),
		onSome: (route) => Router.replace(AppRoute, route).pipe(Command.asNoop),
	});

const redirect = (model: HubModel, path: string): HubNext =>
	doing(model, redirectTo(path));

const needsSignIn = (model: HubModel): boolean =>
	AppRoute.match(model.route, {
		Shelf: () => true,
		Desk: () => true,
		Author: () => true,
		AuthorLookup: () => true,
		Account: () => true,
		Room: ({ params }) =>
			model.isOnline || model.copies[params.work] === undefined,
		Login: () => false,
		Setup: () => false,
		Invite: () => false,
		NotFound: () => false,
	});

export const signInRedirect = (model: { readonly route: AppRoute }): string =>
	AppRoute.guards.Login(model.route)
		? loginQueryOf(model.route).redirect
		: addressOf(model.route);

export const guard = (model: HubModel): HubNext =>
	AuthState.match(model.auth, {
		Checking: () => stay(model),
		SignedOut: ({ setupRequired }) => {
			const { route } = model;

			if (
				setupRequired &&
				!AppRoute.guards.Setup(route) &&
				!AppRoute.guards.Invite(route)
			) {
				return redirect(model, AppRoute.Setup.href());
			}

			if (!setupRequired && AppRoute.guards.Setup(route)) {
				return redirect(model, loginPathFor("/"));
			}

			return needsSignIn(model)
				? redirect(model, loginPathFor(addressOf(route)))
				: stay(model);
		},
		SignedIn: () =>
			AppRoute.match(model.route, {
				Login: (route) => redirect(model, loginQueryOf(route).redirect),
				Setup: () => redirect(model, shelfPath),
				Account: () => stay(model),
				Shelf: () => stay(model),
				Room: () => stay(model),
				Desk: () => stay(model),
				Author: () => stay(model),
				AuthorLookup: () => stay(model),
				Invite: () => stay(model),
				NotFound: () => stay(model),
			}),
	});

const isSomeoneElse = (model: HubModel, user: AuthUser): boolean =>
	[readerIn(model), model.placesReader].some((known) =>
		Option.exists(known, (reader) => reader !== user.id)
	);

const reload = (model: HubModel, user: AuthUser): HubNext =>
	doing(model, ReloadAs.make({ user, href: addressOf(model.route) }));

export const askWhoIsSignedIn = (model: HubModel): HubNext =>
	doing(model, FetchMe.make());

export const recheck = (model: HubModel, isListening: boolean): HubNext =>
	model.socketStale && isListening
		? stay(model)
		: doing({ ...model, socketStale: true }, FetchMe.make());

export const signedIn = (
	model: HubModel,
	me: Me,
	user: AuthUser,
	isListening: boolean
): HubNext => {
	if (isSomeoneElse(model, user) || (model.socketStale && !isListening)) {
		return reload(model, user);
	}

	const isDeferred = model.socketStale;

	const next: HubModel = {
		...model,
		socketStale: isDeferred,
		auth: AuthState.SignedIn({ user, session: me.session }),
		savedReader: Option.some(user),
	};

	const isOwnPlaces = Option.exists(
		next.placesReader,
		(reader) => reader === user.id
	);

	const ownCommands: ReadonlyArray<HubCommand> = isOwnPlaces
		? sendWaiting(next)
		: [LoadPlaces.make({ reader: user.id })];

	const placesCommands = isDeferred ? [] : ownCommands;

	return andThen(
		doing(
			next,
			SaveReader.make({ user }),
			SyncWorkerReader.make({ reader: Option.some(user.id) }),
			...placesCommands
		),
		guard
	);
};

export const signedOut = (model: HubModel, me: Me): HubNext =>
	andThen(
		doing(
			{
				...model,
				auth: AuthState.SignedOut({
					setupRequired: me.setupRequired,
					localAuth: me.localAuth,
					oidc: me.oidc,
				}),
				savedReader: Option.none(),
				placesReader: Option.none(),
				places: {},
				copies: withoutPrivateCopies(model.copies),
				copying: Option.none(),
				nightstand: Option.none(),
				wanted: Option.none(),
				imports: Option.none(),
				importMeta: {},
			},
			ForgetReader.make(),
			ClearPrivateData.make({ keepReader: Option.none() })
		),
		guard
	);

export const receivedMe = (
	model: HubModel,
	me: Me,
	isListening: boolean
): HubNext =>
	Option.match(me.user, {
		onNone: () => signedOut(model, me),
		onSome: (user) => signedIn(model, me, user, isListening),
	});

export const fellBack = (model: HubModel): HubNext =>
	AuthState.guards.Checking(model.auth)
		? Option.match(model.savedReader, {
				onNone: () => stay(model),
				onSome: (user) =>
					guard({
						...model,
						auth: AuthState.SignedIn({ user, session: Option.none() }),
					}),
			})
		: stay(model);

export const failedMe = (model: HubModel): HubNext =>
	andThen(lostConnection(model), fellBack);

export const signOut = (model: HubModel): HubNext =>
	model.isOnline
		? doing(
				model,
				Command.match(SignOut.make(), {
					onSuccess: () => Component.noop,
					onFailure: ({ reason }) => HubMessage.FailedSignOut({ reason }),
				})
			)
		: stay(
				showToast(
					model,
					"Can't sign out while offline. Try again once Prosody answers."
				)
			);

export const signedOutHere = (model: HubModel): HubNext =>
	doing(
		{
			...model,
			savedReader: Option.none(),
			placesReader: Option.none(),
			places: {},
			copies: withoutPrivateCopies(model.copies),
			copying: Option.none(),
			nightstand: Option.none(),
			wanted: Option.none(),
			imports: Option.none(),
			importMeta: {},
		},
		LeaveSignedOut.make()
	);

const isSignedOutReason = (reason: string): boolean => reason === "SignedOut";

export const watchFailed = (
	model: HubModel,
	reason: string,
	isListening: boolean
): HubNext =>
	isSignedOutReason(reason)
		? recheck(model, isListening)
		: lostConnection(model);
