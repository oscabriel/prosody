import {
	isPersonalWork,
	PersonalWorkId,
} from "@prosody/domain/Import/Import.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import type { KeptPlace } from "@prosody/domain/Reading/Sentence";
import { Match, Option, Schema } from "effect";
import { Command } from "effect/ui";

import {
	clampTextSize,
	DEFAULT_APPEARANCE,
	isPaged,
	stepTextSize,
} from "./Appearance.ts";
import type { Appearance } from "./Appearance.ts";
import { activeKindIn, OpenCopy } from "./Copy.ts";
import type { Kind } from "./Copy.ts";
import { FocusPage, FocusPageIfLost, ScrollToTop } from "./Dom.ts";
import { HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { announceNow } from "./LockScreen.ts";
import { AuthState, Book, ConfirmAction, Section } from "./Model.ts";
import type { Move, RoomKey } from "./Model.ts";
import { moveRequestsOf, Stamp } from "./Nightstand.ts";
import {
	Pause,
	Reseek,
	SaveRate,
	SetRate,
	SKIP_AHEAD,
	SKIP_BACK,
	SyncPlayer,
} from "./Player.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { closed, opened, withoutPanels } from "./RoomPanels.ts";
import {
	answeredRoom,
	backToPlaying,
	countedPages,
	follow,
	ForgetRoom,
	hearOwn,
	measuredPages,
	mediaChapter,
	openAgain,
	openedAfresh,
	played,
	playFrom,
	readTo,
	realigned,
	remake,
	reopen,
	resumedFollow,
	returnToChapter,
	scrubbed,
	showedPage,
	skip,
	stampIn,
	stepChapter,
	switchedCopy,
	switchTo,
	toChapter,
	turnPage,
	turnTextPage,
	unmade,
} from "./Rooms.ts";
import {
	changeSearch,
	fetchedBook,
	openSearch,
	searchResult,
} from "./RoomSearch.ts";
import {
	awake,
	fallAsleep,
	sleepAfter,
	sleepAtChapterEnd,
	sleepClocked,
} from "./RoomSleep.ts";
import { Nav, roomHref } from "./Route.ts";
import {
	andThen,
	announce,
	entryOf,
	goTo,
	goToPlace,
	isElsewhere,
	isNewerThanOwn,
	keep,
	keepIn,
	kindIn,
	learnedOn,
	placeOn,
	settle,
	spotOf,
	toast,
	turnTo,
	unsyncedIn,
	withRoom,
} from "./Steps.ts";
import type { Kept, Order, Step } from "./Steps.ts";
import { Show } from "./Text.ts";
import {
	alignedOf,
	sectionOf,
	sentenceAt,
	sentenceOf,
	spanOf,
} from "./Timeline.ts";

export const SLOWEST = 0.75;

export const FASTEST = 2.5;

const NUDGE = 0.1;

export const rateOf = (rate: number): number =>
	Math.round(Math.min(FASTEST, Math.max(SLOWEST, rate)) * 20) / 20;

export const rateLabel = (rate: number): string =>
	`${Number(rate.toFixed(2))}×`;

const isSignedIn = (hub: HubShared): boolean =>
	AuthState.guards.SignedIn(hub.auth);

const hasAudio = (kind: Kind): boolean => kind === "synced" || kind === "audio";

const hasText = (kind: Kind): boolean => kind === "synced" || kind === "text";

const isAudible = (room: Room): boolean =>
	Option.exists(kindIn(room), hasAudio);

export const seat = (hub: HubShared, room: Room): Step => {
	const seated: Room = {
		...room,
		isKeptHere: hub.copies[room.work] !== undefined,
		rate: rateOf(hub.rate),
	};

	return hub.isOnline ? [seated, []] : hearOwn(hub, seated);
};

const placeShown = (room: Room): ReadonlyArray<string> =>
	Book.match(room.book, {
		Open: ({ contents }) =>
			Option.match(
				Option.filter(
					room.sentence,
					(sentence) =>
						sectionOf(sentence) === contents.sections[room.shown]?.path
				),
				{ onNone: () => [], onSome: (sentence) => [spanOf(sentence)] }
			),
		Opening: () => [],
		Unmade: () => [],
		Failed: () => [],
	});

export const reseated = (room: Room, isKept: boolean): Step =>
	room.isPlaying || room.isKeptHere === isKept
		? [room, []]
		: [
				{ ...room, isKeptHere: isKept },
				isAudible(room) ? [Reseek.make({ time: room.time })] : [],
			];

const relaid = (was: Appearance, now: Appearance, room: Room): Step =>
	was.readingMode === now.readingMode
		? [room, []]
		: [
				{ ...room, landAt: "marked" },
				placeShown(room).map((id) => Show.make({ id, block: "start" })),
			];

export const hubChanged = (
	was: HubShared,
	hub: HubShared,
	room: Room
): Step => {
	if (
		isPersonalWork(room.work) &&
		Option.exists(hub.imports, ({ items }) => !(room.work in items)) &&
		(Option.exists(was.imports, ({ items }) => room.work in items) ||
			was.copies[room.work] !== undefined)
	) {
		return [room, closing];
	}

	const isBack =
		(!was.isOnline && hub.isOnline) || (!isSignedIn(was) && isSignedIn(hub));

	const answered = answeredRoom(was, hub, room);

	const reopened: Step = isBack ? reopen(answered) : [answered, []];

	const reseat = andThen(reopened, (open) =>
		was.copies === hub.copies
			? [open, []]
			: reseated(open, hub.copies[open.work] !== undefined)
	);

	const aligned = andThen(reseat, (open) =>
		was.shelf === hub.shelf ? [open, []] : realigned(was, hub, open)
	);

	return andThen(aligned, (open) =>
		relaid(was.appearance, hub.appearance, open)
	);
};

const heardTo = (room: Room, time: number): Room =>
	Book.match(room.book, {
		Open: ({ contents, timeline }) => {
			const sentence =
				activeKindIn(room, contents) === "synced" && time > 0
					? sentenceAt(alignedOf(timeline), time)
					: undefined;

			return sentence === undefined
				? room
				: { ...room, sentence: Option.some(sentence) };
		},
		Opening: () => room,
		Unmade: () => room,
		Failed: () => room,
	});

const keptOrSet = (next: Room, at: number): Step =>
	Option.match(
		Option.filter(spotOf(next), () => next.knowsPlace),
		{
			onNone: (): Step => [next, []],
			onSome: (spot) => keep(next, spot, at),
		}
	);

const pausedAt = (
	hub: HubShared,
	room: Room,
	time: number,
	at: number
): Step => {
	const [kept, orders] = keptOrSet(
		heardTo(
			{
				...room,
				isPlaying: false,
				time,
				pausedAt: Option.some(at),
				audioStatus: room.audioStatus === "error" ? "error" : "idle",
			},
			time
		),
		at
	);

	return [
		kept,
		hub.socketStale ? [...orders, HubRequest.StoppedListening()] : orders,
	];
};

const pageHidden = (room: Room, at: number): Step =>
	room.isPlaying && room.knowsPlace ? keptOrSet(room, at) : [room, []];

const pageVisible = (hub: HubShared, room: Room): Step => {
	if (!isAudible(room)) {
		return [room, []];
	}

	const shows = Option.match(
		Option.filter(
			room.sentence,
			() =>
				room.isFollowing &&
				Option.exists(kindIn(room), (kind) => kind === "synced")
		),
		{
			onNone: () => [],
			onSome: (sentence) => [
				Show.make({ id: spanOf(sentence), block: "center" }),
			],
		}
	);

	return [
		room,
		[
			SyncPlayer.make({ isPlaying: room.isPlaying, time: room.time }),
			...announceNow(hub, room),
			...shows,
		],
	];
};

const titleIn = (hub: HubShared, work: string): string =>
	Option.match(entryOf(hub, work), {
		onNone: () => "Book",
		onSome: (entry) => entry.title,
	});

export const closing: ReadonlyArray<Order> = [
	ForgetRoom.make(),
	Nav.Shelf.replace().pipe(Command.asNoop),
	ScrollToTop.make(),
];

export const closedAfter = (hub: HubShared, room: Room, move: Move): Step => {
	const title = titleIn(hub, room.work);

	const notice =
		move === "finish" ? `${title} marked finished.` : `${title} set aside.`;

	return [
		room,
		[
			toast(notice, { label: "Open again", href: roomHref(room.work) }),
			...closing,
		],
	];
};

const stamped = (hub: HubShared, room: Room, move: Move, at: number): Step => {
	if (move === "open") {
		return [room, hub.isOnline ? moveRequestsOf(hub, room.work, move, at) : []];
	}

	const [left, orders] = closedAfter(
		hub,
		move === "finish" ? { ...room, audioEnded: false } : room,
		move
	);

	return [left, [...moveRequestsOf(hub, room.work, move, at), ...orders]];
};

const receivedPlace = (
	hub: HubShared,
	room: Room,
	place: Option.Option<KeptPlace>
): Step => {
	const learns = Option.match(
		Option.filter(place, (found) => isNewerThanOwn(hub, room.work, found)),
		{
			onNone: () => [],
			onSome: (found) => [
				HubRequest.LearnedPlace({
					work: room.work,
					place: {
						sentence: found.sentence,
						time: found.time,
						page: found.page,
						progress: found.progress,
						at: found.at,
					},
				}),
			],
		}
	);

	const [next, orders] = room.knowsPlace
		? [
				{
					...room,
					knownPlace: place,
					elsewhere: Option.filter(place, (found) => isElsewhere(room, found)),
				},
				[],
			]
		: settle({
				...room,
				knowsPlace: true,
				knownPlace: Option.match(place, {
					onNone: () => placeOn(hub, room.work),
					onSome: (found) => learnedOn(hub, room.work, found),
				}),
			});

	return [next, [...learns, ...orders]];
};

const openedFresh = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): Step => {
	const [settled, commands] = settle({
		...room,
		book: Book.Open({ contents, timeline }),
	});

	const stamps = room.hasOpened
		? []
		: [Stamp.make({ work: room.work, move: "open" })];

	if (commands.length > 0) {
		return [settled, [...commands, ...stamps, FocusPageIfLost.make()]];
	}

	const [turned, fetches] = turnTo(settled, settled.shown);

	return [turned, [...fetches, ...stamps, FocusPageIfLost.make()]];
};

const openedCopy = (
	hub: HubShared,
	room: Room,
	contents: Contents,
	timeline: Timeline
): Step =>
	Book.match(room.book, {
		Opening: () => openedFresh(room, contents, timeline),
		Failed: () => openedFresh(room, contents, timeline),
		Unmade: ({ phase }): Step =>
			contents.synced && phase !== "idle"
				? [room, []]
				: openedFresh(openedAfresh(hub, room), contents, timeline),
		Open: (): Step =>
			room.isSwitching && contents.synced
				? switchedCopy(room, contents, timeline)
				: [{ ...room, isSwitching: false }, []],
	});

const failedOpenCopy = (room: Room, reason: string): Step =>
	Book.match(room.book, {
		Opening: (): Step => [{ ...room, book: Book.Failed({ reason }) }, []],
		Failed: (): Step => [{ ...room, book: Book.Failed({ reason }) }, []],
		Unmade: (): Step => [room, []],
		Open: (): Step => [
			{ ...room, isSwitching: false },
			room.isSwitching
				? [toast("The synced copy could not be opened. You can try again.")]
				: [],
		],
	});

const leftAudio = (
	hub: HubShared,
	room: Room,
	time: number,
	at: number
): Step =>
	andThen(
		room.knowsPlace
			? keep({ ...room, time }, { sentence: null, time, page: null }, at)
			: [{ ...room, time }, []],
		(next) => [next, hub.socketStale ? [HubRequest.StoppedListening()] : []]
	);

const HEARD = [
	"Played",
	"Paused",
	"Ticked",
	"AudioWaiting",
	"AudioReady",
	"AudioFailed",
	"AudioEnded",
	"PressedMediaChapter",
] as const;

const isHeard = RoomMessage.isAnyOf(HEARD);

const isDeaf = (room: Room): boolean =>
	unsyncedIn(room) && room.unsyncedMode === "text";

const resize = (hub: HubShared, room: Room, size: number): Step => {
	const appearance = { ...hub.appearance, size: clampTextSize(size) };

	return [
		room,
		[
			HubRequest.ChangedAppearance({ appearance }),
			announce(`Text size ${appearance.size}%`),
		],
	];
};

const setSpeed = (room: Room, rate: number): Step => {
	const next = rateOf(rate);

	return [
		{ ...room, rate: next },
		[
			SetRate.make({ rate: next }),
			SaveRate.make({ rate: next }),
			HubRequest.ChangedRate({ rate: next }),
			announce(`Speed ${rateLabel(next)}`),
		],
	];
};

const setSleep = (
	room: Room,
	minutes: Option.Option<number>,
	endOfChapter: boolean
): Step => {
	const notice = endOfChapter
		? "Will pause at end of chapter"
		: Option.match(minutes, {
				onNone: () => "Sleep timer off",
				onSome: (count) => `Sleep timer set for ${count} minutes`,
			});

	const [set, focus] = closed(
		endOfChapter
			? sleepAtChapterEnd(room)
			: Option.match(minutes, {
					onNone: () => awake(room),
					onSome: (count) => sleepAfter(room, count),
				})
	);

	return [set, [...focus, toast(notice)]];
};

const jumpToPage = (room: Room, page: number): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => {
			if (
				activeKindIn(room, contents) !== "pages" ||
				page < 1 ||
				page > contents.pictures.length
			) {
				return [room, []];
			}

			const [left, focus] = closed(room);
			const [turned, fetches] = turnTo(left, page - 1);

			return [turned, [...fetches, ...focus]];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

const hasContents = (room: Room): boolean =>
	Book.match(room.book, {
		Open: ({ contents }) =>
			activeKindIn(room, contents) !== "pages" || contents.headings.length > 0,
		Opening: () => false,
		Unmade: () => false,
		Failed: () => false,
	});

const leafOrSkip = (
	hub: HubShared,
	room: Room,
	kind: Kind,
	by: number
): Step => {
	if (kind === "pages") {
		return turnPage(room, room.shown + by);
	}

	if (hasAudio(kind)) {
		return skip(room, by > 0 ? SKIP_AHEAD : -SKIP_BACK);
	}

	return isPaged(hub.appearance) ? turnTextPage(room, by) : [room, []];
};

const leaf = (hub: HubShared, room: Room, kind: Kind, by: number): Step => {
	if (kind === "pages") {
		return turnPage(room, room.shown + by);
	}

	return hasText(kind) && isPaged(hub.appearance)
		? turnTextPage(room, by)
		: [room, []];
};

const keyIn = (hub: HubShared, room: Room, kind: Kind, key: RoomKey): Step =>
	Match.value(key).pipe(
		Match.when("Escape", (): Step => [room, []]),
		Match.when("Space", (): Step => {
			if (!hasAudio(kind)) {
				return [room, []];
			}

			return room.isPlaying ? [room, [Pause.make()]] : playFrom(room);
		}),
		Match.when("ArrowLeft", () => leafOrSkip(hub, room, kind, -1)),
		Match.when("ArrowRight", () => leafOrSkip(hub, room, kind, 1)),
		Match.when("PageUp", () => leaf(hub, room, kind, -1)),
		Match.when("PageDown", () => leaf(hub, room, kind, 1)),
		Match.when("T", (): Step =>
			hasContents(room) ? opened(room, "toc", false) : [room, []]
		),
		Match.when("BracketLeft", () => stepChapter(room, -1)),
		Match.when("BracketRight", () => stepChapter(room, 1)),
		Match.when("Comma", (): Step =>
			hasAudio(kind) ? setSpeed(room, room.rate - NUDGE) : [room, []]
		),
		Match.when("Period", (): Step =>
			hasAudio(kind) ? setSpeed(room, room.rate + NUDGE) : [room, []]
		),
		Match.when("F", (): Step =>
			kind === "synced" ? backToPlaying(room) : [room, []]
		),
		Match.when("Minus", (): Step =>
			hasText(kind)
				? resize(hub, room, stepTextSize(hub.appearance.size, -1))
				: [room, []]
		),
		Match.when("Equal", (): Step =>
			hasText(kind)
				? resize(hub, room, stepTextSize(hub.appearance.size, 1))
				: [room, []]
		),
		Match.when("Zero", (): Step =>
			hasText(kind) ? resize(hub, room, DEFAULT_APPEARANCE.size) : [room, []]
		),
		Match.when("G", (): Step =>
			kind === "pages" ? opened(room, "jump", false) : [room, []]
		),
		Match.when("Slash", (): Step =>
			hasText(kind) ? openSearch(room, false) : [room, []]
		),
		Match.exhaustive
	);

export const pressKey = (hub: HubShared, room: Room, key: RoomKey): Step => {
	if (Option.isSome(room.confirm)) {
		return [room, []];
	}

	if (key === "Escape") {
		return Option.isSome(room.openPanel)
			? closed(room)
			: [{ ...room, chromeHidden: false }, []];
	}

	return Option.match(kindIn(room), {
		onNone: (): Step => [room, []],
		onSome: (kind) => keyIn(hub, room, kind, key),
	});
};

const executeConfirm = (
	hub: HubShared,
	room: Room,
	action: ConfirmAction
): Step =>
	ConfirmAction.match(action, {
		Realign: (): Step =>
			andThen(remake(hub, room), (next) => [
				next,
				[FocusPage.make(), toast("Asked the press to align it again")],
			]),
		Remake: (): Step =>
			andThen(remake(hub, room), (next) => [
				next,
				[FocusPage.make(), toast("Asked the press to make it again")],
			]),
		RemoveCopy: (): Step => [
			room,
			[HubRequest.RequestedRemoveCopy({ work: room.work })],
		],
		RemoveImport: (): Step => {
			const target = Schema.decodeOption(PersonalWorkId)(room.work);

			return Option.match(target, {
				onNone: (): Step => [room, []],
				onSome: (work): Step => [
					room,
					[HubRequest.RequestedRemoveImport({ target: work }), ...closing],
				],
			});
		},
		Withdraw: (): Step => [room, []],
		Abandon: (): Step => [room, []],
		Release: (): Step => [room, []],
		UnwatchAuthor: (): Step => [room, []],
		RevokeSession: (): Step => [room, []],
		RevokeInvite: (): Step => [room, []],
		RemoveReader: (): Step => [room, []],
	});

const pressedSentence = (room: Room, id: string, at: number): Step =>
	keepIn(room, (open) =>
		Book.match(open.book, {
			Open: ({ contents }): Option.Option<Kept> => {
				const sentence = sentenceOf(
					contents.sections[open.shown]?.path ?? "",
					id
				);

				const [moved, commands] = goTo(open, sentence);

				return Option.some([
					moved,
					{ sentence, time: null, page: null },
					at,
					commands,
				]);
			},
			Opening: () => Option.none(),
			Unmade: () => Option.none(),
			Failed: () => Option.none(),
		})
	);

const fetchedSection = (room: Room, path: string, html: string): Step => [
	{
		...room,
		sections: { ...room.sections, [path]: Section.Fetched({ html }) },
	},
	Option.match(
		Option.filter(
			Option.orElse(room.found, () => room.sentence),
			(sentence) => room.landAt === "marked" && sectionOf(sentence) === path
		),
		{
			onNone: () => [],
			onSome: (sentence) => [
				Show.make({
					id: spanOf(sentence),
					block: room.isPlaying ? "center" : "start",
				}),
			],
		}
	),
];

const reasonOfWatch = (reason: string): HubRequest =>
	reason === "SignedOut"
		? HubRequest.RequestedRecheck()
		: HubRequest.LostConnection();

const answeredBy = (hub: HubShared, room: Room, message: RoomMessage): Step =>
	RoomMessage.match(message, {
		Played: (): Step =>
			andThen(played(room), (next) => [next, announceNow(hub, next)]),
		Paused: ({ time, at }) => pausedAt(hub, room, time, at),
		Ticked: ({ time, at }) => follow(room, time, at),
		AudioWaiting: (): Step => [
			room.isPlaying ? { ...room, audioStatus: "loading" } : room,
			[],
		],
		AudioReady: (): Step => [
			{ ...room, audioStatus: room.isPlaying ? "playing" : "idle" },
			[],
		],
		AudioFailed: (): Step => [
			{ ...room, isPlaying: false, audioStatus: "error" },
			[toast("The audio could not play. Press play to try again.")],
		],
		AudioEnded: (): Step => [
			{
				...room,
				isPlaying: false,
				audioEnded: true,
				audioStatus: "idle",
				pausedAt: Option.none(),
			},
			[],
		],
		PressedMediaChapter: ({ by }) => mediaChapter(room, by),
		ScrubbedAudio: ({ time }): Step => [
			{ ...room, scrubbingTime: Option.some(time) },
			[],
		],
		CommittedScrub: ({ time, at }) => scrubbed(room, time, at),
		PressedSentence: ({ id, at }) => pressedSentence(room, id, at),
		ReadTo: ({ id, at, byHand }) => readTo(room, id, at, byHand),
		MeasuredPages: ({ count, page }) => measuredPages(room, count, page),
		CountedPages: ({ count }) => countedPages(room, count),
		TurnedTextPage: ({ by }) => turnTextPage(room, by),
		ToggledChrome: (): Step => [
			{ ...room, chromeHidden: !room.chromeHidden },
			[],
		],
		ResumedFollow: () => resumedFollow(room),
		TurnedPage: ({ index }) => turnPage(room, index),
		ShowedPage: ({ index, at }) => showedPage(room, index, at),
		ClosedPanels: () => closed(room),
		PressedRoomKey: ({ key }) => pressKey(hub, room, key),
		SetChromeHidden: ({ hidden }): Step => [
			{ ...room, chromeHidden: hidden && Option.isNone(room.openPanel) },
			[],
		],
		YieldedFollow: (): Step => [{ ...room, isFollowing: false }, []],
		PageHidden: ({ at }) => pageHidden(room, at),
		PageVisible: () => pageVisible(hub, room),
		SleepTimerTicked: ({ now }) => sleepClocked(room, now),
		SleepTimerFired: () => fallAsleep(room),
		OpenedCopy: ({ work, contents, timeline }) =>
			withRoom(room, work, (current) =>
				openedCopy(hub, current, contents, timeline)
			),
		FoundUnmade: ({ work }) => unmade(hub, room, work),
		FailedOpenCopy: ({ work, reason }) =>
			withRoom(room, work, (current) => failedOpenCopy(current, reason)),
		FetchedSection: ({ work, path, html }) =>
			withRoom(room, work, (current) => fetchedSection(current, path, html)),
		FailedFetchSection: ({ work, path, reason }) =>
			withRoom(room, work, (current): Step => [
				{
					...current,
					sections: {
						...current.sections,
						[path]: Section.Failed({ reason }),
					},
				},
				[],
			]),
		FetchedSections: ({ work, sections }) => fetchedBook(room, work, sections),
		Seated: (): Step => [room, []],
		SwitchedUnsyncedMode: ({ mode }) => switchTo(hub, room, mode),
		LeftAudio: ({ time, at }) => leftAudio(hub, room, time, at),
		ClickedSwitchToSynced: (): Step =>
			unsyncedIn(room) && !room.isSwitching
				? [
						{ ...withoutPanels(room), isSwitching: true },
						[OpenCopy.make({ work: room.work })],
					]
				: [room, []],
		DismissedSyncCue: (): Step => [{ ...room, isSyncCueHidden: true }, []],
		CheckedCopy: (): Step => [
			room,
			Book.guards.Unmade(room.book) ? [OpenCopy.make({ work: room.work })] : [],
		],
		ChangedHub: (): Step => [room, []],
		ReceivedPlace: ({ work, state }) =>
			withRoom(room, work, (current) =>
				receivedPlace(
					hub,
					current,
					Option.flatMap(state, (found) => Option.fromNullishOr(found.place))
				)
			),
		FailedWatchPlace: ({ reason }) =>
			andThen([room, [reasonOfWatch(reason)]], (current) =>
				hearOwn(hub, current)
			),
		WaitedForPlace: ({ work }) =>
			withRoom(room, work, (current) => hearOwn(hub, current)),
		Stamped: ({ work, move, at }) =>
			withRoom(room, work, (current) => stamped(hub, current, move, at)),
		ClickedChapter: ({ index }) => toChapter(room, index),
		ClickedSkip: ({ seconds }) => skip(room, seconds),
		ClickedPlay: () => playFrom(room),
		ClickedPause: (): Step => [room, [Pause.make()]],
		ClickedElsewhere: () =>
			Option.match(room.elsewhere, {
				onNone: (): Step => [room, []],
				onSome: (place) =>
					goToPlace(
						{ ...room, elsewhere: Option.none(), kept: Option.some(place) },
						place
					),
			}),
		ClickedRealign: () => remake(hub, room),
		ClickedFinish: () => stampIn(room, "finish"),
		ClickedSetAside: () => stampIn(room, "setAside"),
		DismissedEnd: (): Step => [{ ...room, audioEnded: false }, []],
		DismissedElsewhere: (): Step => [{ ...room, elsewhere: Option.none() }, []],
		ClickedOpenAgain: () => openAgain(room),
		ClickedKeepCopy: (): Step => {
			if (unsyncedIn(room)) {
				return [room, []];
			}

			const entry = Option.getOrUndefined(entryOf(hub, room.work));

			return [
				room,
				[
					HubRequest.RequestedCopy({
						work: room.work,
						title: entry?.title ?? "",
						author: entry?.author ?? "",
					}),
				],
			];
		},
		ClickedStopCopy: (): Step => [room, [HubRequest.StoppedCopy()]],
		ClickedRemoveCopy: (): Step => [
			room,
			[HubRequest.RequestedRemoveCopy({ work: room.work })],
		],
		OpenedPanel: ({ panel, fromPlayerSheet }) =>
			panel === "search"
				? openSearch(room, fromPlayerSheet)
				: opened(room, panel, fromPlayerSheet),
		SetSpeed: ({ rate }) => setSpeed(room, rate),
		SetSleepTimer: ({ minutes, endOfChapter }) =>
			setSleep(room, minutes, endOfChapter),
		ChangedSearch: ({ query }) => changeSearch(room, query),
		ClickedSearchResult: ({ sentence }) => searchResult(room, sentence),
		ClickedBackToPlaying: () => backToPlaying(room),
		ClickedReturnChapter: () => returnToChapter(room),
		JumpedToPage: ({ page }) => jumpToPage(room, page),
		ChangedAppearance: ({ appearance }): Step => [
			room,
			[HubRequest.ChangedAppearance({ appearance })],
		],
		ResetAppearance: (): Step => [room, [HubRequest.ResetAppearance()]],
		RequestedConfirm: ({ action }): Step => [
			{ ...room, confirm: Option.some(action) },
			[],
		],
		ConfirmedAction: () =>
			Option.match(room.confirm, {
				onNone: (): Step => [room, []],
				onSome: (action) =>
					executeConfirm(hub, { ...room, confirm: Option.none() }, action),
			}),
		CancelledConfirm: (): Step => [{ ...room, confirm: Option.none() }, []],
	});

export const updateRoom = (
	hub: HubShared,
	room: Room,
	message: RoomMessage
): Step =>
	isDeaf(room) && isHeard(message)
		? [room, []]
		: answeredBy(hub, room, message);
