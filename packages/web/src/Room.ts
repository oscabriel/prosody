import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { readingOf } from "@prosody/domain/Reading/Reading.id";
import type { ReadingId } from "@prosody/domain/Reading/Reading.id";
import { Duration, Effect, Match, Option, Schema, Stream } from "effect";
import { Head, Subscription } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import {
	isPaged,
	lookOf,
	nextToggleTheme,
	MAX_TEXT_SIZE,
	MIN_TEXT_SIZE,
	readerVarsOf,
	stepTextSize,
} from "./Appearance.ts";
import type {
	Appearance,
	Leading,
	Measure,
	ReaderAlign,
	ReaderFont,
	ReadingMode,
} from "./Appearance.ts";
import { activeKindIn, isUnsyncedPair } from "./Copy.ts";
import type { Kind, UnsyncedMode } from "./Copy.ts";
import { HubKey, HubShared } from "./HubContract.ts";
import {
	backIcon,
	closeIcon,
	contentsIcon,
	moreIcon,
	returnBackIcon,
} from "./Icons.ts";
import {
	audioView,
	clockOf,
	dockView,
	isDockTucked,
	listeningView,
	playerSheetView,
	sleepView,
	speedView,
} from "./Listening.ts";
import { announced, nowPlaying } from "./LockScreen.ts";
import { AuthState, Book, ConfirmAction, Section } from "./Model.ts";
import type { RoomPanel } from "./Model.ts";
import { bookMenuView } from "./Moves.ts";
import { standingOf } from "./Nightstand.ts";
import { originalView } from "./Original.ts";
import {
	edgeHintsView,
	edgeTurnsView,
	headingAt,
	jumpView,
	pageDisplayView,
	pageLabel,
	pagesBarView,
	pagesView,
} from "./Pages.ts";
import { Paginate } from "./Paginate.ts";
import { isGoing, isUnderway } from "./Passages.ts";
import { leavingRoom } from "./Player.ts";
import { progressOf } from "./Progress.ts";
import { watchView } from "./Prosody.ts";
import { Room, RoomMessage, RoomProps } from "./RoomContract.ts";
import { isOpen, openerId, panelId } from "./RoomPanels.ts";
import {
	ariaBool,
	changed,
	segmentView,
	sheetHeadView,
	themeRowView,
} from "./RoomParts.ts";
import {
	copyFailureOf,
	hasSyncCue,
	isAlone,
	isPreparing,
	opening,
} from "./Rooms.ts";
import { searchButtonView, searchView } from "./RoomSearch.ts";
import { speechSubscriptions, tendSpeech } from "./RoomSpeech.ts";
import { roomSubscriptions } from "./RoomSubscriptions.ts";
import { hubChanged, seat, updateRoom } from "./RoomUpdate.ts";
import { shelfPath } from "./Route.ts";
import { speechCueView, speechLineView } from "./SpeechView.ts";
import {
	andThen,
	chapterOf,
	commandsIn,
	entryOf,
	playsOnTap,
	requestsIn,
	spotOf,
	titleOf,
	unsyncedIn,
} from "./Steps.ts";
import type { Step } from "./Steps.ts";
import { Read } from "./Text.ts";
import { alignedOf, sectionDuration, sectionOf, spanOf } from "./Timeline.ts";
import {
	badgeView,
	beneathToast,
	confirmDialogView,
	coverView,
	isAdminIn,
	offlineBannerView,
	panelBesideToast,
	themeButtonView,
	userIn,
} from "./Ui.ts";
import { hasSpeechCue } from "./Voice.ts";

export const RoomPageProps = RoomProps;

export type RoomPageProps = typeof RoomPageProps.Type;

export const RoomPageEvents = Schema.Never;

export const RoomPageModel = Schema.Struct({
	room: Room,
	seen: Schema.Option(HubShared),
});

export type RoomPageModel = typeof RoomPageModel.Type;

type H = Html.H<RoomMessage>;

const MAIN = "room-main";

const PLACE_WAIT = Duration.seconds(3);

const COPY_CHECK = Duration.seconds(3);

const isWatching = (hub: HubShared): boolean =>
	hub.isOnline && AuthState.guards.SignedIn(hub.auth);

export const placeAwaited = (hub: HubShared, room: Room): boolean =>
	!room.knowsPlace &&
	Book.guards.Open(room.book) &&
	(isWatching(hub) || !hub.isOnline);

const readingIn = (hub: HubShared, room: Room): Option.Option<ReadingId> =>
	Option.map(userIn(hub), (user) => readingOf(user.id, room.work));

const placeWatch = (hub: HubShared, room: Room) =>
	Option.getOrUndefined(
		Option.map(readingIn(hub, room), (key) =>
			watchView(
				"place",
				(client) => client.Place,
				{ key, isEnabled: isWatching(hub) },
				{
					toMessage: ({ state, cursor }): RoomMessage =>
						RoomMessage.ReceivedPlace({ work: room.work, state, cursor }),
					onFailure: (error): RoomMessage =>
						RoomMessage.FailedWatchPlace({ reason: error._tag }),
					onDefect: (): RoomMessage =>
						RoomMessage.FailedWatchPlace({ reason: "The connection failed" }),
				}
			)
		)
	);

const placeWait = (room: Room) =>
	Subscription.make("placeWait", room.work, () =>
		Stream.fromEffect(
			Effect.sleep(PLACE_WAIT).pipe(
				Effect.as(RoomMessage.WaitedForPlace({ work: room.work }))
			)
		)
	);

const copyChecks: Stream.Stream<RoomMessage> = Stream.tick(COPY_CHECK).pipe(
	Stream.drop(1),
	Stream.map(() => RoomMessage.CheckedCopy())
);

const hubSubscriptions = (hub: HubShared, room: Room) => [
	...roomSubscriptions(room, { appearance: hub.appearance }),
	...speechSubscriptions(hub, room),
	placeWatch(hub, room),
	placeAwaited(hub, room) && placeWait(room),
	isPreparing(hub, room) && Subscription.make("copyWait", copyChecks),
];

const stepped = (
	hub: HubShared,
	model: RoomPageModel,
	message: RoomMessage
): readonly [RoomPageModel, Step[1]] => {
	const was = Option.getOrElse(model.seen, () => hub);
	const before = nowPlaying(was, model.room);

	const seated: Step = Option.isNone(model.seen)
		? seat(hub, model.room)
		: [model.room, []];

	const step = andThen(seated, (room) =>
		RoomMessage.guards.ChangedHub(message)
			? hubChanged(was, hub, room)
			: updateRoom(hub, room, message)
	);

	const tended = andThen(step, (room) =>
		tendSpeech({ was, hub, before: model.room }, room)
	);

	const [room, orders] = announced(before, hub, tended);

	const seen =
		Option.isNone(model.seen) || RoomMessage.guards.ChangedHub(message)
			? Option.some(hub)
			: model.seen;

	return [{ room, seen }, orders];
};

const titleIn = (hub: HubShared, room: Room): string =>
	Option.match(entryOf(hub, room.work), {
		onNone: () => "",
		onSome: (entry) => entry.title,
	});

const openPanel = (panel: RoomPanel): RoomMessage =>
	RoomMessage.OpenedPanel({ panel, fromPlayerSheet: false });

const tocButtonView = (h: H, room: Room) =>
	h.button
		.id(openerId("toc"))
		.class("icon-btn")
		.attrs({
			type: "button",
			"aria-label": "Contents",
			"aria-expanded": ariaBool(isOpen(room, "toc")),
			"aria-controls": panelId("toc"),
		})
		.on("click", () => openPanel("toc"))
		.children(contentsIcon(h));

const displayButtonView = (h: H, room: Room, label: string, name: string) =>
	h.button
		.id(openerId("aa"))
		.class(label === "Aa" ? "icon-btn room-bar-aa" : "icon-btn room-bar-word")
		.attrs({
			type: "button",
			"aria-label": name,
			"aria-expanded": ariaBool(isOpen(room, "aa")),
			"aria-controls": panelId("aa"),
		})
		.on("click", () => openPanel("aa"))
		.children(label);

const chromeShown = (): RoomMessage =>
	RoomMessage.SetChromeHidden({ hidden: false });

const MODES: ReadonlyArray<readonly [UnsyncedMode, string]> = [
	["text", "Read"],
	["audio", "Listen"],
];

const modesView = (h: H, room: Room) =>
	h.div
		.key("modes")
		.class("segmented room-modes")
		.attrs({ role: "group", "aria-label": "Read or listen" })
		.children(
			MODES.map(([mode, label]) =>
				segmentView(
					h,
					label,
					room.unsyncedMode === mode,
					RoomMessage.SwitchedUnsyncedMode({ mode })
				)
			)
		);

interface Bar<L, R> {
	readonly sub: string;
	readonly left: L;
	readonly right: R;
}

const barView = <
	L extends View.Children<RoomMessage>,
	R extends View.Children<RoomMessage>,
>(
	h: H,
	hub: HubShared,
	room: Room,
	bar: Bar<L, R>
) =>
	h.header
		.key("bar")
		.class(room.chromeHidden ? "room-bar is-hidden" : "room-bar")
		.on("focusin", ({ within }) => (within ? undefined : chromeShown()))
		.children(
			h.div.class("room-bar-inner").children(
				h.div
					.class("room-bar-group")
					.children(
						h.a
							.class("icon-btn")
							.attrs({ href: shelfPath, "aria-label": "Back to shelf" })
							.on("click", leavingRoom)
							.children(
								backIcon(h),
								h.span.class("room-bar-label hide-narrow").children("Shelf")
							),
						bar.left
					),
				h.div
					.class("room-bar-center", unsyncedIn(room) && "has-modes")
					.children(
						h.div
							.class("room-bar-titles")
							.children(
								h.p
									.class("room-bar-title")
									.attr("dir", "auto")
									.children(titleIn(hub, room)),
								h.p.class("room-bar-sub").attr("dir", "auto").children(bar.sub)
							),
						unsyncedIn(room) && modesView(h, room)
					),
				h.div.class("room-bar-group").children(
					bar.right,
					h.button
						.id(openerId("menu"))
						.class("icon-btn")
						.attrs({
							type: "button",
							"aria-label": "Book menu",
							"aria-expanded": ariaBool(isOpen(room, "menu")),
							"aria-controls": panelId("menu"),
						})
						.on("click", () => openPanel("menu"))
						.children(moreIcon(h))
				)
			)
		);

const peekView = (h: H) =>
	h.div
		.key("peek")
		.class("room-peek-zone")
		.attr("aria-hidden", "true")
		.on("pointerenter", ({ pointerType }) =>
			pointerType === "touch" ? undefined : chromeShown()
		);

const canFinish = (hub: HubShared, room: Room): boolean =>
	hub.isOnline &&
	Option.exists(standingOf(hub, room.work), ({ stage }) => stage === "reading");

const dismissView = (h: H, message: RoomMessage) =>
	h.button
		.class("icon-btn")
		.attrs({ type: "button", "aria-label": "Dismiss" })
		.on("click", () => message)
		.children(closeIcon(h));

const elsewhereView = (h: H, room: Room) =>
	Option.getOrUndefined(
		Option.map(room.elsewhere, (place) =>
			h.div
				.class("banner elsewhere-banner")
				.attr("role", "status")
				.children(
					h.div
						.class("banner-lead")
						.children(
							h.span.children(
								"Further on ",
								h.strong.children(
									place.device === "" ? "another device" : place.device
								)
							)
						),
					h.div.class("elsewhere-actions").children(
						h.button
							.class("btn btn-primary btn-sm")
							.attr("type", "button")
							.on("click", () => RoomMessage.ClickedElsewhere())
							.children("Jump there"),
						dismissView(h, RoomMessage.DismissedElsewhere())
					)
				)
		)
	);

const hasEnded = (room: Room): boolean =>
	room.audioEnded && !(unsyncedIn(room) && room.unsyncedMode === "text");

const syncCueView = (h: H, hub: HubShared, room: Room) =>
	hasSyncCue(hub, room) &&
	h.div
		.key("pill-sync")
		.class("floating-pill no-player sync-cue")
		.attr("role", "status")
		.children(
			h.span.children("Synced"),
			h.button
				.class("sync-cue-switch")
				.attrs({
					type: "button",
					"aria-label": "Switch to the synced book",
				})
				.disabled(room.isSwitching)
				.on("click", () => RoomMessage.ClickedSwitchToSynced())
				.children(room.isSwitching ? "Switching…" : "Switch"),
			h.button
				.class("sync-cue-dismiss")
				.attrs({ type: "button", "aria-label": "Dismiss" })
				.on("click", () => RoomMessage.DismissedSyncCue())
				.children(closeIcon(h))
		);

const endedView = (h: H, hub: HubShared, room: Room) =>
	hasEnded(room) &&
	h.div
		.class("banner ended-banner")
		.attr("role", "status")
		.children(
			h.div
				.class("banner-lead")
				.children(h.span.children("You have heard the end of this book.")),
			h.div.class("elsewhere-actions").children(
				canFinish(hub, room) &&
					h.button
						.class("btn btn-primary btn-sm")
						.attr("type", "button")
						.on("click", () => RoomMessage.ClickedFinish())
						.children("Mark as finished"),
				dismissView(h, RoomMessage.DismissedEnd())
			)
		);

const bannersView = (h: H, hub: HubShared, room: Room) => [
	!hub.isOnline &&
		offlineBannerView(
			h,
			"Offline — your place is kept on this device and sent when you are back.",
			[]
		),
	(Option.isSome(room.elsewhere) || hasEnded(room)) &&
		h.div
			.class(room.chromeHidden ? "room-banners is-raised" : "room-banners")
			.children(elsewhereView(h, room), endedView(h, hub, room)),
];

const techView = (h: H, reason: string) =>
	h.details
		.class("tech-details")
		.children(h.summary.children("Technical details"), h.pre.children(reason));

const shelfLinkView = (h: H, label: string) =>
	h.a
		.class("btn btn-secondary")
		.attr("href", shelfPath)
		.on("click", leavingRoom)
		.children(label);

const skeletonView = (h: H, label: string) =>
	h.div
		.class("reader-skeleton")
		.attrs({ "aria-busy": "true", "aria-label": label })
		.children(
			h.div.class("skeleton is-heading"),
			h.div.class("skeleton"),
			h.div.class("skeleton"),
			h.div.class("skeleton is-short"),
			h.div.class("skeleton"),
			h.div.class("skeleton"),
			h.div.class("skeleton is-shorter"),
			h.span.class("sr-only").children(label)
		);

const sectionFailedView = (h: H, hub: HubShared, room: Room, reason: string) =>
	h.div.class("state-card").children(
		h.h2.class("state-title").children("This section could not be fetched"),
		h.p
			.class("state-body")
			.children(
				hub.isOnline
					? "Something went wrong while turning the page. You can try again."
					: "You are offline, and this section is not on this device."
			),
		techView(h, reason),
		h.div.class("state-actions").children(
			h.button
				.class("btn btn-primary")
				.attr("type", "button")
				.on("click", () => RoomMessage.ClickedChapter({ index: room.shown }))
				.children("Try again"),
			shelfLinkView(h, "Back to shelf")
		)
	);

const markOf = (marked: Option.Option<string>, path: string): string =>
	Option.match(
		Option.filter(marked, (sentence) => sectionOf(sentence) === path),
		{ onNone: () => "", onSome: spanOf }
	);

interface Article {
	readonly path: string;
	readonly html: string;
	readonly isAligned: boolean;
	readonly paged: boolean;
}

const articleView = (
	h: H,
	hub: HubShared,
	room: Room,
	{ path, html, isAligned, paged }: Article
) =>
	h.article
		.key(`${path}:${paged}`)
		.class(
			"text prose",
			paged && "is-paginated",
			room.isPlaying && "is-playing",
			room.isPlaying &&
				isAligned &&
				hub.appearance.focusDim &&
				"is-focus-dimming"
		)
		.attrs({
			"aria-label": "Book text",
			dir: "auto",
			"data-sentence": markOf(room.sentence, path),
			"data-found": markOf(room.found, path),
			"data-lookup": String(Option.isSome(room.returnChapter)),
		})
		.onMount(Read({ html, paged, playsOnTap: playsOnTap(room) }));

const isLastSection = (room: Room, contents: Contents): boolean =>
	room.shown + 1 >= contents.sections.length;

const endView = (h: H, hub: HubShared, room: Room) => {
	const finishes = canFinish(hub, room);

	return h.section
		.key("book-end")
		.class("book-end")
		.attr("aria-label", "End of the book")
		.children(
			h.p.class("book-end-kicker").children("The end"),
			h.h2
				.class("book-end-title")
				.attr("dir", "auto")
				.children(titleIn(hub, room)),
			h.p
				.class("book-end-body")
				.children(
					finishes
						? "You have reached the end. Mark it finished, or go back to your shelf."
						: "You have reached the end of this book."
				),
			h.div.class("book-end-actions").children(
				finishes &&
					h.button
						.class("btn btn-primary")
						.attr("type", "button")
						.on("click", () => RoomMessage.ClickedFinish())
						.children("Mark as finished"),
				shelfLinkView(h, "Back to shelf")
			)
		);
};

const endsView = (h: H, hub: HubShared, room: Room, contents: Contents) =>
	isLastSection(room, contents) && endView(h, hub, room);

const turnsView = (h: H, room: Room, contents: Contents) => {
	const previous = room.shown - 1;
	const next = room.shown + 1;
	const hasNext = next < contents.sections.length;

	return (
		(previous >= 0 || hasNext) &&
		h.nav
			.class("chapter-turns")
			.attr("aria-label", "Chapter navigation")
			.children(
				previous >= 0 &&
					h.button
						.class("btn btn-ghost")
						.attr("type", "button")
						.on("click", () => RoomMessage.ClickedChapter({ index: previous }))
						.children(
							`← ${titleOf(contents, previous, activeKindIn(room, contents))}`
						),
				hasNext &&
					h.button
						.class("btn btn-secondary is-next")
						.attr("type", "button")
						.on("click", () => RoomMessage.ClickedChapter({ index: next }))
						.children(
							`${titleOf(contents, next, activeKindIn(room, contents))} →`
						)
			)
	);
};

const textView = (h: H, hub: HubShared, room: Room, contents: Contents) => {
	const path = contents.sections[room.shown]?.path ?? "";
	const section = room.sections[path] ?? Section.Fetching();
	const isAligned = activeKindIn(room, contents) === "synced";

	return Section.match(section, {
		Fetching: () => [skeletonView(h, "Turning the page")],
		Failed: ({ reason }) => [sectionFailedView(h, hub, room, reason)],
		Fetched: ({ html }) => [
			articleView(h, hub, room, { path, html, isAligned, paged: false }),
			turnsView(h, room, contents),
			endsView(h, hub, room, contents),
		],
	});
};

const pagedView = (h: H, hub: HubShared, room: Room, contents: Contents) => {
	const path = contents.sections[room.shown]?.path ?? "";
	const section = room.sections[path] ?? Section.Fetching();
	const isAligned = activeKindIn(room, contents) === "synced";

	return h.div
		.key("viewport")
		.class("reader-pager-viewport")
		.attrs({
			"data-page": String(room.pageIndex),
			"data-count": String(room.pageCount),
			"data-land": room.landAt,
			"data-look": lookOf(hub.appearance),
			"data-playing": String(room.isPlaying),
			"data-following": String(room.isFollowing),
		})
		.style({
			...readerVarsOf(hub.appearance),
			"--page": String(room.pageIndex),
		})
		.children(
			Section.match(section, {
				Fetching: () => skeletonView(h, "Turning the page"),
				Failed: ({ reason }) => sectionFailedView(h, hub, room, reason),
				Fetched: ({ html }) =>
					h.div
						.key(`pages-${path}`)
						.class("reader-pages")
						.children(
							articleView(h, hub, room, { path, html, isAligned, paged: true }),
							endsView(h, hub, room, contents)
						),
			})
		);
};

export const returnPillOf = (room: Room): Option.Option<number> =>
	Option.filter(room.returnChapter, () => !room.isPlaying);

const pillsView = (h: H, room: Room, contents: Contents) =>
	Option.getOrUndefined(
		Option.map(returnPillOf(room), (index) =>
			h.button
				.key("pill-return")
				.attr("type", "button")
				.class(
					activeKindIn(room, contents) === "synced"
						? "floating-pill"
						: "floating-pill no-player"
				)
				.on("click", () => RoomMessage.ClickedReturnChapter())
				.children(
					returnBackIcon(h),
					h.span
						.attr("dir", "auto")
						.children(
							`Back to ${titleOf(contents, index, activeKindIn(room, contents))}`
						)
				)
		)
	);

interface TocRow {
	readonly index: number;
	readonly title: string;
	readonly meta: string;
	readonly marks: string;
	readonly isCurrent: boolean;
}

const tocRowView = (h: H, row: TocRow) =>
	h.li.key(String(row.index)).children(
		h.button
			.class(`toc-btn${row.marks}`)
			.attrs({
				type: "button",
				"aria-current": row.isCurrent ? "location" : "false",
			})
			.on("click", () => RoomMessage.ClickedChapter({ index: row.index }))
			.children(
				h.span.class("toc-label").attr("dir", "auto").children(row.title),
				row.meta !== "" && h.span.class("toc-meta tabular").children(row.meta)
			)
	);

const tocMetaOf = (
	contents: Contents,
	timeline: Timeline,
	index: number,
	kind: Kind
): string => {
	if (kind === "audio") {
		const chapter = contents.chapters[index];

		return chapter === undefined ? "" : clockOf(chapter.end - chapter.start);
	}

	if (kind === "pages") {
		const heading = contents.headings[index];

		return heading === undefined ? "" : `p. ${heading.page}`;
	}

	const length = sectionDuration(
		alignedOf(timeline),
		contents.sections[index]?.path ?? ""
	);

	return length >= 1 ? clockOf(length) : "";
};

const tocView = (h: H, room: Room, contents: Contents, timeline: Timeline) => {
	const kind = activeKindIn(room, contents);

	const current =
		kind === "pages"
			? headingAt(contents, room.shown)
			: chapterOf(room, contents);

	const shown = kind === "synced" || kind === "text" ? room.shown : current;

	const count =
		kind === "audio"
			? contents.chapters.length
			: Math.max(contents.headings.length, contents.sections.length);

	const marksOf = (index: number): string =>
		[
			index === current ? " is-current" : "",
			index < current ? " is-done" : "",
			index === shown && index !== current ? " is-shown" : "",
		].join("");

	return h.aside
		.key("toc")
		.id(panelId("toc"))
		.class("drawer-left")
		.attrs({ role: "dialog", "aria-label": "Contents" })
		.children(
			sheetHeadView(h, "Contents", "Close contents"),
			h.div.class("sheet-body toc-body").children(
				h.ol.class("toc-list").children(
					Array.from({ length: count }, (_, index) =>
						tocRowView(h, {
							index,
							title: titleOf(contents, index, activeKindIn(room, contents)),
							meta: isUnderway(room)
								? ""
								: tocMetaOf(contents, timeline, index, kind),
							marks: marksOf(index),
							isCurrent: index === current,
						})
					)
				)
			)
		);
};

const LEADINGS: ReadonlyArray<readonly [Leading, string]> = [
	["1.45", "Snug"],
	["1.6", "Book"],
	["1.8", "Airy"],
];

const MEASURES: ReadonlyArray<readonly [Measure, string]> = [
	["52ch", "Narrow"],
	["64ch", "Classic"],
	["74ch", "Wide"],
];

const LAYOUTS: ReadonlyArray<readonly [ReadingMode, string]> = [
	["pages", "Pages"],
	["scroll", "Scroll"],
];

const FONTS: ReadonlyArray<readonly [ReaderFont, string]> = [
	["serif", "Serif"],
	["sans", "Sans"],
];

const ALIGNS: ReadonlyArray<readonly [ReaderAlign, string]> = [
	["left", "Left"],
	["justify", "Justify"],
];

interface Choices<A> {
	readonly name: string;
	readonly label: string;
	readonly choices: ReadonlyArray<readonly [A, string]>;
	readonly chosen: A;
	readonly choose: (choice: A) => RoomMessage;
	readonly className?: string | undefined;
}

const choiceRowView = <A extends string>(h: H, row: Choices<A>) =>
	h.div.class("setting-row", row.className).children(
		h.span.class("setting-name").children(row.name),
		h.div
			.class("segmented")
			.attrs({ role: "group", "aria-label": row.label })
			.children(
				row.choices.map(([choice, text]) =>
					segmentView(h, text, row.chosen === choice, row.choose(choice))
				)
			)
	);

const focusView = (h: H, appearance: Appearance) =>
	h.div.class("setting-row").children(
		h.span.class("setting-name").children("Focus while listening"),
		h.button
			.class("chip")
			.attrs({
				type: "button",
				"aria-label": "Focus while listening",
				"aria-pressed": ariaBool(appearance.focusDim),
			})
			.on("click", () =>
				changed({ ...appearance, focusDim: !appearance.focusDim })
			)
			.children(appearance.focusDim ? "On" : "Off")
	);

const sizeView = (h: H, appearance: Appearance) =>
	h.div.class("setting-row").children(
		h.span.class("setting-name").children("Text size"),
		h.div.class("size-steps").children(
			h.button
				.class("btn btn-secondary btn-sm")
				.attrs({ type: "button", "aria-label": "Decrease text size" })
				.disabled(appearance.size <= MIN_TEXT_SIZE)
				.on("click", () =>
					changed({
						...appearance,
						size: stepTextSize(appearance.size, -1),
					})
				)
				.children("A−"),
			h.span.class("size-value tabular").children(`${appearance.size}%`),
			h.button
				.class("btn btn-secondary btn-sm")
				.attrs({ type: "button", "aria-label": "Increase text size" })
				.disabled(appearance.size >= MAX_TEXT_SIZE)
				.on("click", () =>
					changed({
						...appearance,
						size: stepTextSize(appearance.size, 1),
					})
				)
				.children("A+")
		)
	);

const appearanceView = (h: H, appearance: Appearance, hasFocus: boolean) =>
	h.div
		.key("aa")
		.id(panelId("aa"))
		.class("popover")
		.attrs({ role: "dialog", "aria-label": "Reading appearance" })
		.children(
			h.div.class("popover-head is-spaced").children(
				h.h2.class("popover-title").children("Appearance"),
				h.button
					.class("btn btn-ghost btn-sm")
					.attr("type", "button")
					.on("click", () => RoomMessage.ResetAppearance())
					.children("Reset")
			),
			choiceRowView(h, {
				name: "Layout",
				label: "Reading layout",
				choices: LAYOUTS,
				chosen: appearance.readingMode,
				choose: (readingMode) => changed({ ...appearance, readingMode }),
			}),
			themeRowView(h, appearance),
			choiceRowView(h, {
				name: "Font",
				label: "Typeface",
				choices: FONTS,
				chosen: appearance.font,
				choose: (font) => changed({ ...appearance, font }),
			}),
			choiceRowView(h, {
				name: "Align",
				label: "Text alignment",
				choices: ALIGNS,
				chosen: appearance.align,
				choose: (align) => changed({ ...appearance, align }),
			}),
			sizeView(h, appearance),
			choiceRowView(h, {
				name: "Spacing",
				label: "Line spacing",
				choices: LEADINGS,
				chosen: appearance.leading,
				choose: (leading) => changed({ ...appearance, leading }),
			}),
			choiceRowView(h, {
				name: "Width",
				label: "Column width",
				choices: MEASURES,
				chosen: appearance.measure,
				choose: (measure) => changed({ ...appearance, measure }),
				className: "hide-narrow",
			}),
			hasFocus && focusView(h, appearance)
		);

interface Opened {
	readonly contents: Contents;
	readonly timeline: Timeline;
}

const panelView = (
	h: H,
	hub: HubShared,
	room: Room,
	{ contents, timeline }: Opened,
	panel: RoomPanel
) => {
	const kind = activeKindIn(room, contents);
	const isCentered = kind === "audio" || room.returnToPlayerSheet;

	return Match.value(panel).pipe(
		Match.when("toc", () => tocView(h, room, contents, timeline)),
		Match.when("player", () =>
			playerSheetView(h, hub, room, contents, timeline)
		),
		Match.when("aa", () =>
			kind === "pages"
				? pageDisplayView(h, hub)
				: appearanceView(h, hub.appearance, kind === "synced")
		),
		Match.when("menu", () => bookMenuView(h, hub, room)),
		Match.when("speed", () => speedView(h, room, isCentered)),
		Match.when("sleep", () => sleepView(h, room, isCentered)),
		Match.when("jump", () => jumpView(h, room, contents)),
		Match.when("search", () => searchView(h, room, contents, hub.isOnline)),
		Match.when("original", () => originalView(h, room, contents)),
		Match.exhaustive
	);
};

const SHEETS = new Set<RoomPanel>(["toc", "player", "search", "original"]);

const backdropView = (h: H, panel: RoomPanel) =>
	h.div
		.key("backdrop")
		.class(SHEETS.has(panel) ? "sheet-backdrop" : "sheet-backdrop is-clear")
		.on("click", () => RoomMessage.ClosedPanels());

const mainView = <C extends View.Children<RoomMessage>>(
	h: H,
	name: string,
	title: string,
	children: C
) =>
	h.main
		.key("main")
		.class(name)
		.id(MAIN)
		.children(h.h1.class("sr-only").children(title), children);

const percentIn = (room: Room): string =>
	Option.match(
		Option.flatMap(spotOf(room), (spot) =>
			Option.fromNullishOr(progressOf(room, spot))
		),
		{
			onNone: () => "",
			onSome: (part) => ` · ${Math.round(part * 100)}%`,
		}
	);

const textPageOf = (room: Room): string =>
	pageLabel(room.pageIndex, room.pageCount);

const subOf = (
	hub: HubShared,
	room: Room,
	contents: Contents,
	kind: Kind
): string => {
	if (kind === "audio") {
		return isUnsyncedPair(contents)
			? titleOf(contents, chapterOf(room, contents), kind)
			: "Audio alone";
	}

	if (kind === "pages") {
		const heading = contents.headings[headingAt(contents, room.shown)];

		return heading === undefined
			? pageLabel(room.shown, contents.pictures.length)
			: heading.title;
	}

	return kind === "synced" && isPaged(hub.appearance)
		? `${textPageOf(room)} · ${titleOf(contents, room.shown, kind)}`
		: titleOf(contents, room.shown, kind);
};

const overlaysView = (h: H, hub: HubShared, room: Room, opened: Opened) =>
	Option.match(room.openPanel, {
		onNone: () => [],
		onSome: (panel) => [
			backdropView(h, panel),
			panelView(h, hub, room, opened, panel),
		],
	});

const audioStageView = (h: H, hub: HubShared, room: Room, opened: Opened) => [
	audioView(h, room, opened.contents, opened.timeline),
	barView(h, hub, room, {
		sub: subOf(hub, room, opened.contents, "audio"),
		left: [],
		right: [
			themeButtonView(h, hub).on("click", () =>
				changed({
					...hub.appearance,
					theme: nextToggleTheme(hub.appearance.theme, hub.systemDark),
				})
			),
		],
	}),
	mainView(h, "audio-stage", titleIn(hub, room), [
		...bannersView(h, hub, room),
		...listeningView(h, hub, room, opened.contents, opened.timeline),
	]),
	syncCueView(h, hub, room),
	...overlaysView(h, hub, room, opened),
];

const pagesStageView = (h: H, hub: HubShared, room: Room, opened: Opened) => [
	peekView(h),
	barView(h, hub, room, {
		sub: subOf(hub, room, opened.contents, "pages"),
		left: opened.contents.headings.length > 0 ? [tocButtonView(h, room)] : [],
		right: [displayButtonView(h, room, "Page", "Page display options")],
	}),
	mainView(h, "pages-stage", titleIn(hub, room), [
		...bannersView(h, hub, room),
		...pagesView(h, hub, room, opened.contents),
	]),
	h.div.key("pages-bar").children(pagesBarView(h, room, opened.contents)),
	...overlaysView(h, hub, room, opened),
];

const readingView = (
	h: H,
	hub: HubShared,
	room: Room,
	contents: Contents,
	isSynced: boolean
) => {
	const title = titleIn(hub, room);

	if (!isPaged(hub.appearance)) {
		return mainView(
			h,
			[
				"reader-canvas",
				isSynced ? "" : "no-player",
				playsOnTap(room) ? "plays-on-tap" : "",
				room.knowsPlace ? "" : "awaiting-place",
			]
				.filter((name) => name !== "")
				.join(" "),
			title,
			[...bannersView(h, hub, room), ...textView(h, hub, room, contents)]
		);
	}

	return h.main
		.key(`main-paged-${isSynced}`)
		.class(
			"reader-canvas is-paginated",
			!isSynced && "no-player",
			playsOnTap(room) && "plays-on-tap",
			!room.knowsPlace && "awaiting-place"
		)
		.id(MAIN)
		.onMount(Paginate({ playsOnTap: playsOnTap(room) }))
		.children(
			h.h1.class("sr-only").children(title),
			bannersView(h, hub, room),
			pagedView(h, hub, room, contents),
			playsOnTap(room) ? edgeTurnsView(h) : edgeHintsView(h)
		);
};

const belowView = (
	h: H,
	hub: HubShared,
	room: Room,
	opened: Opened,
	isSynced: boolean
) => {
	const paged = isPaged(hub.appearance);

	if (isSynced) {
		return [
			paged &&
				h.button
					.key("page-line")
					.class(isDockTucked(room) ? "page-line" : "page-line is-hidden")
					.attrs({
						type: "button",
						"aria-label": `${textPageOf(room)}${percentIn(room)}. Show reading controls`,
						"aria-hidden": ariaBool(!isDockTucked(room)),
						tabindex: isDockTucked(room) ? "0" : "-1",
					})
					.on("click", () => RoomMessage.SetChromeHidden({ hidden: false }))
					.children(`${textPageOf(room)}${percentIn(room)}`),
			dockView(h, room, opened.contents, opened.timeline, percentIn(room)),
		];
	}

	const footerLabel = paged
		? `${textPageOf(room)}${percentIn(room)}`
		: `Section ${room.shown + 1} of ${opened.contents.sections.length}`;

	const speechLine = speechLineView(h, hub, room);

	return [
		h.div
			.key("footer")
			.class("text-footer-bar", speechLine !== false && "has-speech")
			.children(
				h.button
					.class("text-footer-btn tabular")
					.attrs({
						type: "button",
						"aria-label": `${footerLabel}. Show or hide reading controls`,
					})
					.on("click", () => RoomMessage.ToggledChrome())
					.children(footerLabel),
				speechLine
			),
	];
};

const textStageView = (h: H, hub: HubShared, room: Room, opened: Opened) => {
	const kind = activeKindIn(room, opened.contents);
	const isSynced = kind === "synced";

	return [
		audioView(h, room, opened.contents, opened.timeline),
		peekView(h),
		barView(h, hub, room, {
			sub: subOf(hub, room, opened.contents, kind),
			left: [tocButtonView(h, room)],
			right: [
				searchButtonView(h, room),
				displayButtonView(h, room, "Aa", "Reading appearance"),
			],
		}),
		readingView(h, hub, room, opened.contents, isSynced),
		pillsView(h, room, opened.contents),
		syncCueView(h, hub, room),
		speechCueView(h, room),
		...belowView(h, hub, room, opened, isSynced),
		...overlaysView(h, hub, room, opened),
	];
};

const openView = (h: H, hub: HubShared, room: Room, opened: Opened) =>
	Match.value(activeKindIn(room, opened.contents)).pipe(
		Match.when("audio", () => audioStageView(h, hub, room, opened)),
		Match.when("pages", () => pagesStageView(h, hub, room, opened)),
		Match.orElse(() => textStageView(h, hub, room, opened))
	);

const editionsOf = (hub: HubShared, room: Room): string =>
	Option.match(
		Option.flatMap(hub.shelf, ({ works }) =>
			Option.fromUndefinedOr(works[room.work])
		),
		{
			onNone: () => "",
			onSome: (entry) => {
				if (entry.text && entry.audio) {
					return "Text and audio";
				}

				if (entry.text) {
					return "Text";
				}

				return entry.pages ? "Pages" : "Audio";
			},
		}
	);

const stateHeadView = <C extends View.Children<RoomMessage>>(
	h: H,
	hub: HubShared,
	room: Room,
	badge: C
) => {
	const entry = Option.getOrUndefined(entryOf(hub, room.work));
	const title = entry?.title ?? "This book";

	const meta = [entry?.author ?? "", editionsOf(hub, room)]
		.filter((part) => part !== "")
		.join(" · ");

	return h.div.class("state-head").children(
		coverView(h, {
			work: room.work,
			title,
			hasCopy: false,
			badges: [],
			extraClass: "state-cover",
		}),
		h.div
			.class("state-head-meta")
			.children(
				badge,
				h.h1.class("state-title").attr("dir", "auto").children(title),
				h.p.class("state-meta").attr("dir", "auto").children(meta)
			)
	);
};

const NOT_READY = "This book is not ready to open yet.";

const unmadeWords = (alone: boolean, hasFailed: boolean) =>
	alone
		? {
				badge: "Not copied",
				idle: hasFailed
					? "The press could not make this book’s reading copy. You can ask it to try again now."
					: "The press has not made this book’s reading copy yet. You can ask it to make it now.",
				button: "Make it now",
				asked: "Asked the press to make it.",
				aligning:
					"The press is making its reading copy. The book opens here when it is done.",
				busy: "Making it…",
			}
		: {
				badge: "Not synced",
				idle: hasFailed
					? "The press could not sync this book. You can ask it to align it again."
					: "This reading copy was made before the reading room, so it has no pages to show yet. Aligning it again makes them, and takes a minute or two for a book the press has heard before.",
				button: "Align it again",
				asked: "Asked the press to align it again.",
				aligning:
					"The press is preparing it. The book opens here as soon as it is ready to read or listen to.",
				busy: "Preparing…",
			};

const personalUnmadeView = (
	h: H,
	hub: HubShared,
	room: Room,
	phase: "idle" | "asked" | "aligning"
) => {
	const failure = copyFailureOf(hub, room.work);
	const isIdle = phase === "idle";
	const hasFailed = Option.isSome(failure);

	const badge = isIdle
		? badgeView(
				h,
				hasFailed ? "Import failed" : "Not ready",
				hasFailed ? "danger" : "neutral",
				false
			)
		: badgeView(h, "Preparing…", "warn", true);

	const idleBody = hasFailed
		? "The press could not prepare this import. You can remove it from your shelf and try saving it again."
		: "This import is not available to read.";

	const body = isIdle
		? idleBody
		: "The press is preparing your import. It opens here when it is done.";

	return h.div.class("state-card").children(
		stateHeadView(h, hub, room, [badge]),
		h.p.class("state-body").attr("role", "status").children(body),
		Option.getOrUndefined(
			Option.map(
				Option.filter(failure, () => isIdle),
				(reason) => techView(h, reason)
			)
		),
		h.div.class("state-actions").children(
			isIdle &&
				hub.isOnline &&
				h.button
					.class("btn btn-danger-ghost")
					.attr("type", "button")
					.on("click", () =>
						RoomMessage.RequestedConfirm({
							action: ConfirmAction.RemoveImport({
								work: room.work,
								title: Option.match(entryOf(hub, room.work), {
									onNone: () => "this import",
									onSome: ({ title }) => title,
								}),
							}),
						})
					)
					.children("Remove from shelf…"),
			shelfLinkView(h, "Back to shelf")
		)
	);
};

const unmadeView = (
	h: H,
	hub: HubShared,
	room: Room,
	phase: "idle" | "asked" | "aligning"
) => {
	if (isPersonalWork(room.work)) {
		return personalUnmadeView(h, hub, room, phase);
	}

	const failure = copyFailureOf(hub, room.work);
	const words = unmadeWords(isAlone(hub, room.work), Option.isSome(failure));
	const isIdle = phase === "idle";
	const canAsk = isAdminIn(hub);
	const idleWords = canAsk ? words.idle : NOT_READY;

	const badge = isIdle
		? badgeView(
				h,
				words.badge,
				Option.isSome(failure) ? "danger" : "neutral",
				false
			)
		: badgeView(h, words.busy, "warn", true);

	return h.div.class("state-card").children(
		stateHeadView(h, hub, room, [badge]),
		h.p
			.class("state-body")
			.attr("role", "status")
			.children(isIdle ? idleWords : words[phase]),
		Option.getOrUndefined(
			Option.map(
				Option.filter(failure, () => isIdle && canAsk),
				(reason) => techView(h, reason)
			)
		),
		h.div.class("state-actions").children(
			canAsk &&
				h.button
					.class("btn btn-primary")
					.attrs({ type: "button", "aria-busy": ariaBool(!isIdle) })
					.disabled(!isIdle || !hub.isOnline)
					.on("click", () => RoomMessage.ClickedRealign())
					.children(isIdle ? words.button : words.busy),
			shelfLinkView(h, "Back to shelf")
		)
	);
};

const offlineFailedView = (h: H, title: string) =>
	h.div
		.class("state-card")
		.children(
			badgeView(h, "Offline", "warn", true),
			h.h1.class("state-title is-alone").children("Not kept on this device"),
			h.p
				.class("state-body")
				.children(
					h.strong.attr("dir", "auto").children(title),
					" is not kept on this device. It will open here as soon as you are back online."
				),
			h.div
				.class("state-actions")
				.children(
					h.a
						.class("btn btn-primary")
						.attr("href", shelfPath)
						.children("View kept books on the shelf")
				)
		);

const failedView = (h: H, hub: HubShared, room: Room, reason: string) => {
	const entry = Option.getOrUndefined(entryOf(hub, room.work));

	if (!hub.isOnline) {
		return offlineFailedView(h, entry?.title ?? "This book");
	}

	return h.div.class("state-card").children(
		stateHeadView(h, hub, room, [
			badgeView(h, "Could not open", "danger", false),
		]),
		h.p
			.class("state-body")
			.children("This book could not be opened. You can try again."),
		techView(h, reason),
		h.div.class("state-actions").children(
			h.button
				.class("btn btn-primary")
				.attr("type", "button")
				.on("click", () => RoomMessage.ClickedOpenAgain())
				.children("Try again"),
			shelfLinkView(h, "Back to shelf")
		)
	);
};

const closedView = <C extends View.Children<RoomMessage>>(
	h: H,
	hub: HubShared,
	room: Room,
	state: C
) => [
	barView(h, hub, room, { sub: "", left: [], right: [] }),
	h.main.key("main").class("room-state").id(MAIN).children(state),
	isOpen(room, "menu") && backdropView(h, "menu"),
	isOpen(room, "menu") && bookMenuView(h, hub, room),
];

const documentTitleOf = (hub: HubShared, room: Room): string =>
	Option.match(entryOf(hub, room.work), {
		onNone: () => "Prosody",
		onSome: (entry) => entry.title,
	});

const bodyView = (h: H, hub: HubShared, room: Room) =>
	Book.match(room.book, {
		Opening: () =>
			closedView(h, hub, room, [
				h.div
					.class("room-opening")
					.children(
						h.h1.class("sr-only").children(documentTitleOf(hub, room)),
						skeletonView(h, "Opening the book")
					),
			]),
		Failed: ({ reason }) =>
			closedView(h, hub, room, [failedView(h, hub, room, reason)]),
		Unmade: ({ phase }) =>
			closedView(h, hub, room, [unmadeView(h, hub, room, phase)]),
		Open: ({ contents, timeline }) =>
			openView(h, hub, room, { contents, timeline }),
	});

export const roomView = (h: H, hub: HubShared, room: Room) =>
	h.div
		.key(`room-${room.work}`)
		.class("room-shell")
		.children(
			bodyView(h, hub, room),
			confirmDialogView(h, {
				action: room.confirm,
				onConfirm: RoomMessage.ConfirmedAction(),
				onCancel: RoomMessage.CancelledConfirm(),
			})
		);

export const RoomPage = Html.component({
	name: "RoomPage",
	props: RoomPageProps,
	model: RoomPageModel,
	message: RoomMessage,
	events: RoomPageEvents,
	reads: {
		hub: {
			owner: HubKey,
			report: (model: RoomPageModel) => ({
				isListening: isGoing(model.room),
				toastOver: beneathToast(
					model.room,
					hasSpeechCue(model.room) ||
						Option.exists(model.seen, (hub) => hasSyncCue(hub, model.room))
				),
				panelBeside: panelBesideToast(model.room),
			}),
			onChange: () => RoomMessage.ChangedHub(),
		},
	},
	restore: false,
}).make({
	init: ($) => {
		const [room, orders] = opening($.props.work);

		return $.set({ room, seen: Option.none() }).run(...commandsIn(orders));
	},
	update: ($, message) => {
		const [model, orders] = stepped($.reads.hub, $.model, message);
		const ran = $.set(model).run(...commandsIn(orders));
		const [first, ...rest] = requestsIn(orders);

		if (first === undefined) {
			return ran;
		}

		let sent = ran.send(HubKey, first);

		for (const request of rest) {
			sent = sent.send(HubKey, request);
		}

		return sent;
	},
	subscriptions: ($) =>
		Option.match($.model.seen, {
			onNone: () => [],
			onSome: (hub) => hubSubscriptions(hub, $.model.room),
		}),
	head: ($) => [
		Head.title(
			Option.match($.model.seen, {
				onNone: () => "Prosody",
				onSome: (hub) => documentTitleOf(hub, $.model.room),
			})
		),
	],
	view: (h, model) => roomView(h, h.reads.hub, model.room),
});
