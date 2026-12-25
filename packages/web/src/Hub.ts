import {
	importOf,
	isPersonalWork,
	PersonalWorkId,
	workIdOfPersonal,
} from "@prosody/domain/Import/Import.id";
import { SHELF } from "@prosody/domain/Library/Shelf.view";
import type { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { workOf } from "@prosody/domain/Reading/Reading.id";
import {
	Clock,
	Duration,
	Effect,
	Match,
	Option,
	Predicate,
	Queue,
	Stream,
} from "effect";
import { Command, Head, Router, Subscription } from "effect/ui";
import type { View } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import {
	ApplyAppearance,
	DEFAULT_APPEARANCE,
	SaveShelfLayout,
} from "./Appearance.ts";
import type { Appearance } from "./Appearance.ts";
import { FetchMe } from "./AuthCommands.ts";
import {
	andThen,
	doing,
	lostConnection,
	networkChanges,
	stay,
} from "./Connection.ts";
import type { HubCommand, HubNext } from "./Connection.ts";
import {
	AskToStay,
	changeCopying,
	copiedPart,
	copyingOf,
	DropCopy,
	ForgetKeeping,
	interruptedCopy,
	keepCopy,
	keptCopy,
	PrunePrivateCopies,
	removeCopy,
	startCopy,
	withoutCopy,
} from "./DeviceCopies.ts";
import { FocusIfLost, FocusPage } from "./Dom.ts";
import {
	AuthMode,
	AuthorTarget,
	HUB_RECEIVES,
	HubKey,
	HubMessage,
	HubModel,
	HubProps,
	HubShared,
	RoomReport,
	Screen,
} from "./HubContract.ts";
import type {
	PanelBeside,
	RoomAnswerKind,
	RoomCommandFailure,
	ToastOver,
} from "./HubContract.ts";
import { FetchImportMeta } from "./ImportApi.ts";
import { AuthState } from "./Model.ts";
import type { Copying, Toast } from "./Model.ts";
import { answered, keepIn, learnPlace, sendWaiting } from "./Places.ts";
import { AUTH_STORAGE_SIGNAL } from "./PrivateDevice.ts";
import {
	FinishBook,
	KeepPlaceOutcome,
	OpenBook,
	RealignNarration,
	RemakeCopy,
	RemoveImport,
	SetAside,
	watchView,
} from "./Prosody.ts";
import type {
	FinishBookOutcome,
	OpenBookOutcome,
	RealignNarrationOutcome,
	RemakeCopyOutcome,
	RemoveImportOutcome,
	SetAsideOutcome,
} from "./Prosody.ts";
import { isAdmin, isSignedIn, NO_READER_ID, readerIn } from "./Readers.ts";
import { ForgetRoom } from "./Rooms.ts";
import { AppRoute, loginQueryOf, pathOf } from "./Route.ts";
import {
	askWhoIsSignedIn,
	failedMe,
	guard,
	isListeningIn,
	receivedMe,
	recheck,
	signedOutHere,
	signInRedirect,
	signOut,
	startingAuth,
	watchFailed,
} from "./Session.ts";
import {
	checkingView,
	KEEP_BUTTON,
	NOT_FOUND_TITLE,
	liveRegionView,
	notFoundView,
	shellView,
	showToast,
	themeButtonView,
	toastView,
	toggledAppearance,
} from "./Ui.ts";
import { wakeLock } from "./WakeLock.ts";

const TOAST_DURATION = Duration.millis(4200);

const SLOWEST = 0.75;

const FASTEST = 2.5;

const NO_READER = ReaderId.make(NO_READER_ID);

const StampRemoveImport = Command.make(
	"StampRemoveImport",
	{ args: { target: PersonalWorkId } },
	({ target }) =>
		Clock.currentTimeMillis.pipe(
			Effect.map((at) => HubMessage.StampedRemoveImport({ target, at }))
		)
);

const rateOf = (rate: number): number =>
	Math.round(Math.min(FASTEST, Math.max(SLOWEST, rate)) * 20) / 20;

export const isWatching = (model: HubShared): boolean =>
	model.isOnline && isSignedIn(model);

const isAtDesk = (route: AppRoute): boolean =>
	AppRoute.guards.Desk(route) ||
	AppRoute.guards.Author(route) ||
	AppRoute.guards.AuthorLookup(route);

export const canWatchWanted = (model: HubShared): boolean =>
	model.isOnline && isAdmin(model) && isAtDesk(model.route);

const readerKeyOf = (model: HubShared): ReaderId =>
	Option.getOrElse(readerIn(model), () => NO_READER);

export const hubShared = (model: HubModel): HubShared => ({
	session: model.commandIds.session,
	route: model.route,
	auth: model.auth,
	savedReader: model.savedReader,
	placesReader: model.placesReader,
	isOnline: model.isOnline,
	socketStale: model.socketStale,
	places: model.places,
	copies: model.copies,
	copying: model.copying,
	mayClearCopies: model.mayClearCopies,
	appearance: model.appearance,
	systemDark: model.systemDark,
	rate: model.rate,
	shelfLayout: model.shelfLayout,
	shelf: model.shelf,
	hasAnswered: model.hasAnswered,
	error: model.error,
	nightstand: model.nightstand,
	wanted: model.wanted,
	imports: model.imports,
	importMeta: model.importMeta,
	canShare: model.canShare,
	roomAnswer: model.roomAnswer,
});

const isKeptOffline = (model: HubShared): boolean =>
	!model.isOnline &&
	AppRoute.guards.Room(model.route) &&
	model.copies[model.route.params.work] !== undefined;

const routedScreen = (model: HubShared): Screen =>
	AppRoute.match(model.route, {
		Shelf: () => Screen.Shelf(),
		Desk: () => Screen.Desk(),
		Author: ({ params }) =>
			Screen.Author({ target: AuthorTarget.ById({ id: params.author }) }),
		AuthorLookup: ({ search }) =>
			Screen.Author({ target: AuthorTarget.ByName({ name: search.name }) }),
		Account: () => Screen.Account(),
		NotFound: (route) => Screen.NotFound({ path: pathOf(route) }),
		Login: () => Screen.Checking(),
		Setup: () => Screen.Checking(),
		Invite: ({ params }) =>
			Screen.Auth({ mode: AuthMode.Invite({ token: params.token }) }),
		Room: ({ params }) => Screen.Room({ work: params.work }),
	});

const loginMode = (model: HubShared, setupRequired: boolean): Screen =>
	setupRequired
		? Screen.Auth({ mode: AuthMode.Setup() })
		: Screen.Auth({
				mode: AuthMode.Login({
					redirect: signInRedirect(model),
					ssoFailed:
						AppRoute.guards.Login(model.route) &&
						loginQueryOf(model.route).ssoFailed,
				}),
			});

const signedOutScreen = (model: HubShared, setupRequired: boolean): Screen =>
	AppRoute.match(model.route, {
		Login: () => loginMode(model, setupRequired),
		Setup: () => Screen.Auth({ mode: AuthMode.Setup() }),
		Invite: ({ params }) =>
			Screen.Auth({ mode: AuthMode.Invite({ token: params.token }) }),
		NotFound: () => routedScreen(model),
		Room: () =>
			isKeptOffline(model)
				? routedScreen(model)
				: loginMode(model, setupRequired),
		Shelf: () => loginMode(model, setupRequired),
		Desk: () => loginMode(model, setupRequired),
		Author: () => loginMode(model, setupRequired),
		AuthorLookup: () => loginMode(model, setupRequired),
		Account: () => loginMode(model, setupRequired),
	});

export const screenOf = (model: HubShared): Screen =>
	AuthState.match(model.auth, {
		Checking: () => (model.isOnline ? Screen.Checking() : routedScreen(model)),
		SignedOut: ({ setupRequired }) => signedOutScreen(model, setupRequired),
		SignedIn: () => routedScreen(model),
	});

export const hubInit = (props: HubProps): HubNext => {
	const { flags, route } = props;

	const model: HubModel = {
		session: flags.session,
		route,
		auth: startingAuth(flags),
		savedReader: flags.reader,
		placesReader: Option.map(flags.reader, (user) => user.id),
		isOnline: flags.isOnline,
		socketStale: false,
		places: flags.places,
		copies: flags.copies,
		copying: Option.map(flags.unfinished, copyingOf),
		mayClearCopies: flags.mayClearCopies,
		appearance: flags.appearance,
		systemDark: flags.systemDark,
		rate: rateOf(flags.rate),
		shelfLayout: flags.shelfLayout,
		shelf: Option.none(),
		hasAnswered: false,
		error: Option.none(),
		nightstand: Option.none(),
		wanted: Option.none(),
		imports: Option.none(),
		importMeta: {},
		canShare: flags.canShare,
		roomAnswer: Option.none(),
		commandIds: { session: flags.session, sent: 0 },
		toast: Option.none(),
		announcement: "",
	};

	const asks =
		model.mayClearCopies && Object.keys(model.copies).length > 0
			? [AskToStay.make()]
			: [];

	return andThen(guard(model), (guarded) =>
		guarded.isOnline
			? doing(guarded, ...asks, FetchMe.make())
			: doing(guarded, ...asks)
	);
};

const isAuthRoute = (route: AppRoute): boolean =>
	AppRoute.guards.Login(route) ||
	AppRoute.guards.Setup(route) ||
	AppRoute.guards.Invite(route);

const isPutAway = (route: AppRoute): boolean =>
	AppRoute.guards.Shelf(route) ||
	isAtDesk(route) ||
	AppRoute.guards.Account(route);

export const leavesRoom = (from: AppRoute, to: AppRoute): boolean =>
	AppRoute.guards.Room(from) && isPutAway(to);

const movedTo = (model: HubModel, route: AppRoute): HubNext => {
	const settled = guard({ ...model, route });
	const forgotten = leavesRoom(model.route, route) ? [ForgetRoom.make()] : [];

	return route._tag === model.route._tag || isAuthRoute(route)
		? settled
		: {
				model: settled.model,
				commands: [...settled.commands, ...forgotten, FocusPage.make()],
			};
};

const changeAppearance = (model: HubModel, appearance: Appearance): HubNext =>
	doing({ ...model, appearance }, ApplyAppearance.make({ appearance }));

type RoomOutcome =
	| typeof OpenBookOutcome.Type
	| typeof FinishBookOutcome.Type
	| typeof SetAsideOutcome.Type
	| typeof RealignNarrationOutcome.Type
	| typeof RemakeCopyOutcome.Type;

const PRESS_REFUSED = "The press could not take it. Try again later.";

type Answering = (
	failure: Option.Option<RoomCommandFailure>
) => Option.Option<RoomAnswerKind>;

const OPENED: Answering = (failure) =>
	Option.isNone(failure) ? Option.some("opened") : Option.none();

const CLOSED: Answering = () => Option.none();

const REMADE: Answering = (failure) =>
	Option.some(Option.isNone(failure) ? "remakeOk" : "remakeFailed");

const answerOf =
	(work: WorkId, answering: Answering, refusal: Option.Option<string>) =>
	(outcome: RoomOutcome): HubMessage => {
		const failure: Option.Option<RoomCommandFailure> = Predicate.isTagged(
			outcome,
			"Failed"
		)
			? Option.some(outcome.failure._tag)
			: Option.none();

		return HubMessage.AnsweredRoomCommand({
			work,
			answer: answering(failure),
			failure,
			refusal,
		});
	};

const nextSeqOf = (model: HubModel): number =>
	Option.match(model.roomAnswer, {
		onNone: () => 1,
		onSome: ({ seq }) => seq + 1,
	});

const withRoomAnswer = (
	model: HubModel,
	work: WorkId,
	answer: Option.Option<RoomAnswerKind>
): HubModel =>
	Option.match(answer, {
		onNone: () => model,
		onSome: (kind) => ({
			...model,
			roomAnswer: Option.some({ work, kind, seq: nextSeqOf(model) }),
		}),
	});

const roomCommandAnswered = (
	model: HubModel,
	failure: Option.Option<RoomCommandFailure>,
	refusal: Option.Option<string>,
	isListening: boolean
): HubNext =>
	Option.match(failure, {
		onNone: () => stay(model),
		onSome: (tag) =>
			Match.value(tag).pipe(
				Match.when("Rejected", () =>
					stay(
						Option.match(refusal, {
							onNone: () => model,
							onSome: (text) => showToast(model, text),
						})
					)
				),
				Match.when("Denied", () => recheck(model, isListening)),
				Match.when("Unknown", () => lostConnection(model)),
				Match.exhaustive
			),
	});

const changeToast = (
	model: HubModel,
	change: (toast: Toast) => Toast
): HubModel => ({ ...model, toast: Option.map(model.toast, change) });

const keepPlaceAnswered = (
	model: HubModel,
	outcome: typeof KeepPlaceOutcome.Type,
	isListening: boolean
): HubNext =>
	KeepPlaceOutcome.match(outcome, {
		Succeeded: ({ commandId }) => answered(model, commandId),
		Failed: ({ commandId, failure }) =>
			Match.value(failure).pipe(
				Match.tagsExhaustive({
					Rejected: () => answered(model, commandId),
					Denied: () => recheck(model, isListening),
					Unknown: () => lostConnection(model),
				})
			),
	});

export const hubUpdate = (
	model: HubModel,
	message: HubMessage,
	reports: ReadonlyArray<RoomReport>
): HubNext => {
	const isListening = isListeningIn(model, reports);

	return HubMessage.match(message, {
		RequestedToast: ({ message: text, action }) =>
			stay(showToast(model, text, Option.getOrUndefined(action))),
		RequestedAnnouncement: ({ text }) => stay({ ...model, announcement: text }),
		KeptPlace: ({ work, place }) => keepIn(model, work, place),
		LearnedPlace: ({ work, place }) => learnPlace(model, work, place),
		RequestedRecheck: () => recheck(model, isListening),
		StoppedListening: () =>
			model.socketStale && model.isOnline
				? askWhoIsSignedIn(model)
				: stay(model),
		LostConnection: () => lostConnection(model),
		RequestedCopy: (asked) => stay(startCopy(model, asked)),
		StoppedCopy: () => {
			const stopped = { ...model, copying: Option.none() };
			const work = Option.getOrUndefined(model.copying)?.work;
			const reader = Option.getOrNull(readerIn(model));

			if (work === undefined) {
				return stay(stopped);
			}

			return isPersonalWork(work) && reader !== null && !(work in model.copies)
				? doing(stopped, DropCopy.make({ work, reader }))
				: doing(stopped, ForgetKeeping.make({ work, reader }));
		},
		RequestedRemoveCopy: ({ work }) => removeCopy(model, work),
		ChangedAppearance: ({ appearance }) => changeAppearance(model, appearance),
		ResetAppearance: () => changeAppearance(model, DEFAULT_APPEARANCE),
		ChangedRate: ({ rate }) => stay({ ...model, rate: rateOf(rate) }),
		ChangedShelfLayout: ({ layout }) =>
			doing(
				{ ...model, shelfLayout: layout },
				SaveShelfLayout.make({ layout })
			),
		RenamedSession: ({ session }) =>
			stay({
				...model,
				auth: AuthState.guards.SignedIn(model.auth)
					? AuthState.SignedIn({
							user: model.auth.user,
							session: Option.some(session),
						})
					: model.auth,
			}),
		RequestedSignOut: () => signOut(model),
		SignedOutHere: () => signedOutHere(model),
		RequestedOpenBook: ({ target, at }) =>
			doing(
				model,
				OpenBook.make({ input: { reading: target, at } }).pipe(
					Command.map(answerOf(workOf(target), OPENED, Option.none()))
				)
			),
		RequestedFinishBook: ({ target, at }) =>
			doing(
				model,
				FinishBook.make({ input: { reading: target, at } }).pipe(
					Command.map(answerOf(workOf(target), CLOSED, Option.none()))
				)
			),
		RequestedSetAside: ({ target, at }) =>
			doing(
				model,
				SetAside.make({ input: { reading: target, at } }).pipe(
					Command.map(answerOf(workOf(target), CLOSED, Option.none()))
				)
			),
		RequestedRealignNarration: ({ target }) =>
			doing(
				model,
				RealignNarration.make({ input: { work: target } }).pipe(
					Command.map(answerOf(target, REMADE, Option.some(PRESS_REFUSED)))
				)
			),
		RequestedRemakeCopy: ({ target }) =>
			doing(
				model,
				RemakeCopy.make({ input: { work: target } }).pipe(
					Command.map(answerOf(target, REMADE, Option.some(PRESS_REFUSED)))
				)
			),
		RequestedRemoveImport: ({ target }) =>
			Option.match(readerIn(model), {
				onNone: () => recheck(model, isListening),
				onSome: () => doing(model, StampRemoveImport.make({ target })),
			}),
		StampedRemoveImport: ({ target, at }) =>
			Option.match(readerIn(model), {
				onNone: () => recheck(model, isListening),
				onSome: (reader) =>
					doing(
						model,
						RemoveImport.make({
							input: { importId: importOf(reader, target), at },
						}).pipe(
							Command.map(
								(outcome: typeof RemoveImportOutcome.Type): HubMessage =>
									HubMessage.RemovedImportAnswered({
										work: target,
										failure: Predicate.isTagged(outcome, "Failed")
											? Option.some(outcome.failure._tag)
											: Option.none(),
									})
							)
						)
					),
			}),
		RequestedRefreshImportMeta: () =>
			isWatching(model) ? doing(model, FetchImportMeta.make()) : stay(model),
		RemovedImportAnswered: ({ work, failure }) =>
			Option.match(failure, {
				onNone: () => {
					const cleaned: HubModel = {
						...withoutCopy(model, work),
						copying: Option.filter(
							model.copying,
							(active) => active.work !== workIdOfPersonal(work)
						),
						importMeta: Object.fromEntries(
							Object.entries(model.importMeta).filter(([id]) => id !== work)
						),
					};

					const toasted = showToast(cleaned, "Removed from your shelf");

					return Option.match(readerIn(model), {
						onNone: () => stay(toasted),
						onSome: (reader) =>
							doing(
								toasted,
								DropCopy.make({ work: workIdOfPersonal(work), reader })
							),
					});
				},
				onSome: (tag) =>
					Match.value(tag).pipe(
						Match.when("Rejected", () =>
							stay(showToast(model, "Could not remove this import"))
						),
						Match.when("Denied", () => recheck(model, isListening)),
						Match.when("Unknown", () => lostConnection(model)),
						Match.exhaustive
					),
			}),
		OtherTabChangedAuth: ({ reader }) => {
			const current = Option.getOrNull(readerIn(model));

			if (current === null) {
				return stay(model);
			}

			if (reader === null) {
				return model.isOnline ? askWhoIsSignedIn(model) : signedOutHere(model);
			}

			return current === reader ? stay(model) : askWhoIsSignedIn(model);
		},
		AnsweredRoomCommand: ({ work, answer, failure, refusal }) =>
			roomCommandAnswered(
				withRoomAnswer(model, work, answer),
				failure,
				refusal,
				isListening
			),
		SettledReports: () =>
			model.socketStale && model.isOnline && isSignedIn(model) && !isListening
				? askWhoIsSignedIn(model)
				: stay(model),
		ChangedRoute: ({ route }) => movedTo(model, route),
		ReceivedMe: ({ me }) => receivedMe(model, me, isListening),
		FailedMe: () => failedMe(model),
		FailedSignOut: ({ reason }) =>
			stay(showToast(model, `Could not sign out. ${reason}`)),
		LoadedPlaces: ({ reader, places }) => {
			if (
				!AuthState.guards.SignedIn(model.auth) ||
				model.auth.user.id !== reader
			) {
				return stay(model);
			}

			const next: HubModel = {
				...model,
				places,
				placesReader: Option.some(reader),
			};

			return { model: next, commands: sendWaiting(next) };
		},
		ReceivedKeepPlace: ({ outcome }) =>
			keepPlaceAnswered(model, outcome, isListening),
		ReceivedShelf: ({ state }) =>
			stay({
				...model,
				shelf: state,
				hasAnswered: true,
				error: Option.none(),
			}),
		FailedWatchShelf: ({ reason }) =>
			reason === "SignedOut"
				? recheck(model, isListening)
				: lostConnection({
						...model,
						hasAnswered: true,
						error: Option.some(reason),
					}),
		ReceivedNightstand: ({ state }) => stay({ ...model, nightstand: state }),
		FailedWatchNightstand: ({ reason }) =>
			watchFailed(model, reason, isListening),
		ReceivedWanted: ({ state }) =>
			stay({
				...model,
				wanted: Option.orElseSome(state, () => ({
					wants: {},
					catalogue: {},
					grabs: {},
					watches: {},
				})),
			}),
		FailedWatchWanted: ({ reason }) =>
			reason === "Forbidden"
				? askWhoIsSignedIn(model)
				: watchFailed(model, reason, isListening),
		ReceivedImports: ({ state }) => {
			if (Option.isNone(state)) {
				return stay({ ...model, imports: state });
			}

			const { items } = state.value;
			const retained = (work: string) => !isPersonalWork(work) || work in items;

			const next: HubModel = {
				...model,
				imports: state,
				importMeta: Object.fromEntries(
					Object.entries(model.importMeta).filter(([id]) => id in items)
				),
				copies: Object.fromEntries(
					Object.entries(model.copies).filter(([work]) => retained(work))
				),
				copying: Option.filter(model.copying, ({ work }) => retained(work)),
			};

			const needsMeta = Object.values(items).some((entry) => {
				const held = model.importMeta[entry.work];

				return (
					entry.status === "ready" &&
					(held === undefined ||
						(entry.revision !== null && held.revision !== entry.revision))
				);
			});

			const commands: Array<HubCommand> = [];

			if (needsMeta) {
				commands.push(FetchImportMeta.make());
			}

			const reader = Option.getOrUndefined(readerIn(model));

			if (reader !== undefined) {
				commands.push(
					PrunePrivateCopies.make({ reader, works: Object.keys(items) })
				);
			}

			return commands.length > 0 ? doing(next, ...commands) : stay(next);
		},
		FailedWatchImports: ({ reason }) => watchFailed(model, reason, isListening),
		ReceivedImportMeta: ({ items }) =>
			isWatching(model) ? stay({ ...model, importMeta: items }) : stay(model),
		FailedImportMeta: () => stay(model),
		CopiedPart: ({ work, done, of }) => stay(copiedPart(model, work, done, of)),
		KeptCopy: ({ work, copy }) =>
			!isPersonalWork(work) ||
			Option.exists(model.copying, (active) => active.work === work)
				? stay(
						showToast(
							keptCopy(model, work, copy),
							`${copy.title} kept on this device`
						)
					)
				: stay(model),
		FailedCopy: ({ work, reason }) =>
			stay(
				changeCopying(model, work, (copying) => ({
					...copying,
					problem: reason,
				}))
			),
		InterruptedCopy: ({ work }) => interruptedCopy(model, work),
		LearnedStorage: ({ mayClear }) =>
			stay({ ...model, mayClearCopies: mayClear }),
		RemovedCopy: ({ work }) =>
			doing(
				showToast(withoutCopy(model, work), "Removed from this device"),
				FocusIfLost.make({ selector: `.${KEEP_BUTTON}` })
			),
		WentOnline: () =>
			model.isOnline
				? stay(model)
				: doing({ ...model, isOnline: true }, FetchMe.make()),
		WentOffline: () => stay({ ...model, isOnline: false }),
		ChangedSystemTheme: ({ isDark }) => stay({ ...model, systemDark: isDark }),
		PausedToast: () =>
			stay(changeToast(model, (toast) => ({ ...toast, paused: true }))),
		ResumedToast: () =>
			stay(changeToast(model, (toast) => ({ ...toast, paused: false }))),
		DismissedToast: () => stay({ ...model, toast: Option.none() }),
	});
};

const CONNECTION_FAILED = "The connection failed";

const toastTimer = (
	toast: Option.Option<Toast>
): Subscription.Subscription<HubMessage> | false =>
	Option.match(
		Option.filter(toast, (shown) => !shown.paused),
		{
			onNone: () => false,
			onSome: (shown) =>
				Subscription.make("toastTimer", [shown.id, shown.paused], () =>
					Stream.fromEffect(
						Effect.sleep(TOAST_DURATION).pipe(
							Effect.as(HubMessage.DismissedToast())
						)
					)
				),
		}
	);

const activeCopying = (model: HubModel): Option.Option<Copying> =>
	Option.filter(
		model.copying,
		({ problem }) => problem === null && isWatching(model)
	);

const copyingSubscription = (
	model: HubModel
): Subscription.Subscription<HubMessage> | false =>
	Option.match(activeCopying(model), {
		onNone: () => false,
		onSome: ({ work, title, author }) => {
			const reader = Option.getOrUndefined(readerIn(model));

			return Subscription.make(
				"copying",
				[work, title, author, reader ?? ""],
				() => keepCopy({ work, title, author }, reader)
			);
		},
	});

const authChannelChanges: Subscription.Subscription<HubMessage> =
	Subscription.make("authChannel", [], () =>
		Stream.callback<HubMessage>((queue) => {
			const onStorage = (event: StorageEvent) => {
				if (event.key === AUTH_STORAGE_SIGNAL && event.newValue !== null) {
					const parts = event.newValue.split(":");
					const value = parts[1] ?? "";

					Queue.offerUnsafe(
						queue,
						HubMessage.OtherTabChangedAuth({
							reader: value === "" ? null : value,
						})
					);
				}
			};

			return Effect.acquireRelease(
				Effect.sync(() => {
					if ("window" in globalThis) {
						window.addEventListener("storage", onStorage);
					}
				}),
				() =>
					Effect.sync(() => {
						if ("window" in globalThis) {
							window.removeEventListener("storage", onStorage);
						}
					})
			);
		})
	);

export const hubSubscriptions = (model: HubModel) => [
	Router.subscription(AppRoute, model.route, (route) =>
		HubMessage.ChangedRoute({ route })
	),
	networkChanges,
	authChannelChanges,
	HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", (isDark) =>
		HubMessage.ChangedSystemTheme({ isDark })
	),
	toastTimer(model.toast),
	copyingSubscription(model),
	Option.isSome(activeCopying(model)) &&
		Subscription.make("copyingWakeLock", wakeLock),
	watchView(
		"shelf",
		(client) => client.Shelf,
		{ key: SHELF, isEnabled: isWatching(model) },
		{
			toMessage: (snapshot): HubMessage => HubMessage.ReceivedShelf(snapshot),
			onFailure: (error) => HubMessage.FailedWatchShelf({ reason: error._tag }),
			onDefect: () =>
				HubMessage.FailedWatchShelf({ reason: CONNECTION_FAILED }),
		}
	),
	watchView(
		"nightstand",
		(client) => client.Nightstand,
		{ key: readerKeyOf(model), isEnabled: isWatching(model) },
		{
			toMessage: (snapshot): HubMessage =>
				HubMessage.ReceivedNightstand(snapshot),
			onFailure: (error) =>
				HubMessage.FailedWatchNightstand({ reason: error._tag }),
			onDefect: () =>
				HubMessage.FailedWatchNightstand({ reason: CONNECTION_FAILED }),
		}
	),
	watchView(
		"wanted",
		(client) => client.Wanted,
		{ key: SHELF, isEnabled: canWatchWanted(model) },
		{
			toMessage: (snapshot): HubMessage => HubMessage.ReceivedWanted(snapshot),
			onFailure: (error) =>
				HubMessage.FailedWatchWanted({ reason: error._tag }),
			onDefect: () =>
				HubMessage.FailedWatchWanted({ reason: CONNECTION_FAILED }),
		}
	),
	watchView(
		"imports",
		(client) => client.Imports,
		{ key: readerKeyOf(model), isEnabled: isWatching(model) },
		{
			toMessage: (snapshot): HubMessage => HubMessage.ReceivedImports(snapshot),
			onFailure: (error) =>
				HubMessage.FailedWatchImports({ reason: error._tag }),
			onDefect: () =>
				HubMessage.FailedWatchImports({ reason: CONNECTION_FAILED }),
		}
	),
];

const isRoomShown = (route: AppRoute): boolean => AppRoute.guards.Room(route);

export const toastOverOf = (
	route: AppRoute,
	reports: ReadonlyArray<RoomReport>
): ToastOver =>
	Option.match(
		Option.filter(Option.fromUndefinedOr(reports[0]), () => isRoomShown(route)),
		{ onNone: () => "tabbar", onSome: (report) => report.toastOver }
	);

export const panelBesideOf = (
	reports: ReadonlyArray<RoomReport>
): PanelBeside =>
	Option.match(Option.fromUndefinedOr(reports[0]), {
		onNone: () => "nothing",
		onSome: (report) => report.panelBeside,
	});

export const hubHead = (screen: Screen) =>
	Screen.match(screen, {
		Checking: () => [Head.title("Prosody")],
		NotFound: () => [Head.title(NOT_FOUND_TITLE)],
		Auth: () => [],
		Shelf: () => [],
		Desk: () => [],
		Author: () => [],
		Account: () => [],
		Room: () => [],
	});

export interface HubParts {
	readonly shared: HubShared;
	readonly screen: Screen;
	readonly toast: Option.Option<Toast>;
	readonly announcement: string;
	readonly over: ToastOver;
	readonly panel: PanelBeside;
	readonly toastBox: View.Part<"div", []>;
	readonly toastAction: View.Part<"a", []>;
	readonly themeButton: View.Part<"button", []>;
}

export const Hub = Html.component({
	name: "Hub",
	props: HubProps,
	model: HubModel,
	message: HubMessage,
	restore: false,
	shares: {
		key: HubKey,
		value: ({ model }) => hubShared(model),
		schema: HubShared,
		receives: HUB_RECEIVES,
		collects: {
			schema: RoomReport,
			onChange: () => HubMessage.SettledReports(),
		},
	},
}).make({
	init: ($) => {
		const next = hubInit($.props);

		return $.set(next.model).run(...next.commands);
	},
	update: ($, message) => {
		const next = hubUpdate($.model, message, $.collected);

		return $.set(next.model).run(...next.commands);
	},
	subscriptions: ({ model }) => hubSubscriptions(model),
	head: ({ model }) => hubHead(screenOf(hubShared(model))),
	parts: (p, model): HubParts => {
		const shared = hubShared(model);

		return {
			shared,
			screen: screenOf(shared),
			toast: model.toast,
			announcement: model.announcement,
			over: toastOverOf(model.route, p.collected),
			panel: panelBesideOf(p.collected),
			toastBox: p.part("div", (b) =>
				b
					.on("pointerenter", HubMessage.PausedToast())
					.on("pointerleave", HubMessage.ResumedToast())
					.on("focusin", ({ within }) =>
						within ? undefined : HubMessage.PausedToast()
					)
					.on("focusout", ({ within }) =>
						within ? undefined : HubMessage.ResumedToast()
					)
			),
			toastAction: p.part("a", (b) =>
				b.on("click", HubMessage.DismissedToast())
			),
			themeButton: p.part("button", (b) =>
				b.on(
					"click",
					HubMessage.ChangedAppearance({
						appearance: toggledAppearance(shared),
					})
				)
			),
		};
	},
});

export interface AppPages<A, S, D, W, C, R> {
	readonly auth: (mode: AuthMode) => A;
	readonly shelf: () => S;
	readonly desk: () => D;
	readonly author: (target: AuthorTarget) => W;
	readonly account: () => C;
	readonly room: (work: WorkId) => R;
}

export const appView = <
	M,
	A extends View.Children<M>,
	S extends View.Children<M>,
	D extends View.Children<M>,
	W extends View.Children<M>,
	C extends View.Children<M>,
	R extends View.Children<M>,
>(
	h: Html.H<M>,
	hub: HubParts,
	pages: AppPages<A, S, D, W, C, R>
) => {
	const shell = <K extends View.Children<M>>(
		active: "shelf" | "desk" | "account" | "none",
		narrow: boolean,
		content: K
	) =>
		shellView(h, {
			hub: hub.shared,
			active,
			narrow,
			themeButton: hub.themeButton,
			content,
		});

	const { screen } = hub;

	return h.div.children(
		Screen.guards.Checking(screen) &&
			checkingView(h, [hub.themeButton(themeButtonView(h, hub.shared))]),
		Screen.guards.Auth(screen) && pages.auth(screen.mode),
		Screen.guards.Shelf(screen) && shell("shelf", false, pages.shelf()),
		Screen.guards.Desk(screen) && shell("desk", true, pages.desk()),
		Screen.guards.Author(screen) &&
			shell("desk", true, pages.author(screen.target)),
		Screen.guards.Account(screen) && shell("account", true, pages.account()),
		Screen.guards.NotFound(screen) &&
			shell("none", false, [notFoundView(h, screen.path)]),
		Screen.guards.Room(screen) && pages.room(screen.work),
		hub.toastBox(
			toastView(h, {
				toast: hub.toast,
				over: hub.over,
				panel: hub.panel,
				action: hub.toastAction,
			})
		),
		liveRegionView(h, hub.announcement)
	);
};
