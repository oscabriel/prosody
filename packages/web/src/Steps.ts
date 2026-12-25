import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import type { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents } from "@prosody/domain/Reading/Copy";
import type {
	KeptPlace,
	PlaceAt,
	Sentence,
} from "@prosody/domain/Reading/Sentence";
import { Option } from "effect";
import { Command } from "effect/ui";
import type { Component, Router } from "effect/ui";

import { activeKindIn, FetchSection, isUnsyncedPair } from "./Copy.ts";
import type { FetchBook, Kind, OpenCopy, UnsyncedMode } from "./Copy.ts";
import { HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { creditOf, sourceNameOf } from "./ImportSource.ts";
import { Book, Section } from "./Model.ts";
import type { DevicePlace, RoomPanel, ToastAction } from "./Model.ts";
import { isUnderway } from "./Passages.ts";
import { LeaveAudio, Pause, Seek } from "./Player.ts";
import { progressOf } from "./Progress.ts";
import { Room } from "./RoomContract.ts";
import type { RoomMessage, Spot } from "./RoomContract.ts";
import { withoutPanels } from "./RoomPanels.ts";
import { SpeechPhase } from "./SpeechModel.ts";
import { Show } from "./Text.ts";
import {
	alignedOf,
	chapterAt,
	firstOn,
	indexOf,
	matchesTime,
	sectionOf,
	sentenceAt,
	spanOf,
	startOf,
} from "./Timeline.ts";
import { offersSpeech } from "./Voice.ts";

export type { Spot } from "./RoomContract.ts";

const KEEP_EVERY = 15_000;

export type RoomResources =
	| OpenCopy
	| FetchSection
	| FetchBook
	| Router.Replace;

export type RoomCommand = Command.Command<
	RoomMessage | Component.Noop,
	RoomResources
>;

export type Order = RoomCommand | HubRequest;

export type Commands = ReadonlyArray<Order>;

export type Step = readonly [Room, Commands];

export const isCommand = (order: Order): order is RoomCommand =>
	Command.isCommand(order);

export const commandsIn = (orders: Commands): ReadonlyArray<RoomCommand> =>
	orders.filter(isCommand);

export const requestsIn = (orders: Commands): ReadonlyArray<HubRequest> =>
	orders.filter((order): order is HubRequest => !isCommand(order));

export const toast = (message: string, action?: ToastAction): HubRequest =>
	HubRequest.RequestedToast({
		message,
		action: Option.fromUndefinedOr(action),
	});

export const announce = (text: string): HubRequest =>
	HubRequest.RequestedAnnouncement({ text });

export const roomOf = (work: WorkId, isKeptHere: boolean, rate: number): Room =>
	Room.make({
		work,
		book: Book.Opening(),
		sections: {},
		shown: 0,
		sentence: Option.none(),
		knowsPlace: false,
		knownPlace: Option.none(),
		hasOpened: false,
		time: 0,
		isPlaying: false,
		rate,
		kept: Option.none(),
		isKeptHere,
		elsewhere: Option.none(),
	});

export const andThen = (first: Step, then: (room: Room) => Step): Step => {
	const [room, before] = first;
	const [next, after] = then(room);

	return [next, [...before, ...after]];
};

export const withRoom = (
	room: Room,
	work: string,
	change: (room: Room) => Step
): Step => (room.work === work ? change(room) : [room, []]);

const isHeld = (section: Section | undefined): boolean =>
	section !== undefined && !Section.guards.Failed(section);

export const fetchIfNeeded = (room: Room, path: string): Step =>
	path === "" || isHeld(room.sections[path])
		? [room, []]
		: [
				{
					...room,
					sections: { ...room.sections, [path]: Section.Fetching() },
				},
				[FetchSection.make({ work: room.work, path })],
			];

export const turnTo = (room: Room, index: number): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => {
			if (activeKindIn(room, contents) === "audio") {
				return [room, []];
			}

			const path = contents.sections[index]?.path ?? "";
			const next = contents.sections[index + 1]?.path ?? "";

			const turned: Room =
				index === room.shown
					? room
					: {
							...room,
							shown: index,
							pageIndex: 0,
							pageCount: 1,
							landAt: "marked",
							found: Option.none(),
						};

			const [fetched, first] = fetchIfNeeded(turned, path);
			const [ahead, second] = fetchIfNeeded(fetched, next);

			return [ahead, [...first, ...second]];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export interface Going {
	readonly play?: boolean;
	readonly time?: number | undefined;
}

export const goTo = (
	room: Room,
	sentence: Sentence,
	{ play = room.isPlaying, time }: Going = {}
): Step =>
	Book.match(room.book, {
		Open: ({ contents, timeline }): Step => {
			const index = indexOf(contents, sectionOf(sentence));
			const [turned, fetches] = turnTo(room, Math.max(0, index));
			const start = time ?? startOf(timeline, sentence);

			const seek =
				start === undefined ? [] : [Seek.make({ time: start, play })];

			return [
				{
					...turned,
					landAt: "marked",
					found: Option.none(),
					sentence: Option.some(sentence),
					time: start ?? room.time,
					restoredTime: Option.none(),
					isFollowing: true,
					returnChapter: Option.none(),
					pausedAt: Option.none(),
					audioEnded: false,
				},
				[
					...fetches,
					...seek,
					Show.make({
						id: spanOf(sentence),
						block: play ? "center" : "start",
					}),
				],
			];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const listenFrom = (room: Room, time: number): Step => [
	{ ...room, time, restoredTime: Option.none(), audioEnded: false },
	[Seek.make({ time, play: room.isPlaying })],
];

export const unsyncedIn = (room: Room): boolean =>
	Book.match(room.book, {
		Open: ({ contents }) => isUnsyncedPair(contents),
		Opening: () => false,
		Unmade: () => false,
		Failed: () => false,
	});

export const hearsAlong = (room: Room): boolean =>
	Option.exists(kindIn(room), (kind) => kind === "synced");

export const playsOnTap = (room: Room): boolean =>
	hearsAlong(room) || offersSpeech(room);

const awaitingVoice = (room: Room): boolean =>
	offersSpeech(room) && !SpeechPhase.guards.Silent(room.speech.phase);

export const hasListeningPlace = (room: Room): boolean =>
	(hearsAlong(room) && (room.hasListened || room.isPlaying)) ||
	(room.hasListened && awaitingVoice(room));

const CLOSES: Readonly<Record<UnsyncedMode, ReadonlySet<RoomPanel>>> = {
	text: new Set<RoomPanel>(["player", "speed", "sleep"]),
	audio: new Set<RoomPanel>(["search", "aa"]),
};

export const facing = (
	room: Room,
	mode: UnsyncedMode,
	keepAudio = true
): Step => {
	if (room.unsyncedMode === mode) {
		return [room, []];
	}

	const isShut = Option.exists(room.openPanel, (panel) =>
		CLOSES[mode].has(panel)
	);

	const left = isShut ? withoutPanels(room) : room;

	const stop = keepAudio
		? [LeaveAudio.make({ time: room.time })]
		: [Pause.make()];

	return [
		{
			...left,
			unsyncedMode: mode,
			isPlaying: false,
			audioStatus: "idle",
			pausedAt: Option.none(),
			returnChapter: Option.none(),
			scrubbingTime: Option.none(),
			chromeHidden: false,
		},
		room.isPlaying ? stop : [],
	];
};

const modeOf = (room: Room, place: PlaceAt): UnsyncedMode => {
	if (place.sentence !== null) {
		return "text";
	}

	return place.time === null ? room.unsyncedMode : "audio";
};

const facingPlace = (room: Room, place: PlaceAt): Step =>
	unsyncedIn(room) ? facing(room, modeOf(room, place), false) : [room, []];

const placedAt = (room: Room, place: PlaceAt): Step =>
	Book.match(room.book, {
		Open: ({ contents, timeline }): Step => {
			if (activeKindIn(room, contents) === "audio") {
				return place.time === null ? [room, []] : listenFrom(room, place.time);
			}

			if (activeKindIn(room, contents) === "pages") {
				return place.page === null
					? [room, []]
					: turnTo(room, Math.min(place.page, contents.pictures.length) - 1);
			}

			const sentence =
				place.sentence ??
				(place.time === null
					? undefined
					: sentenceAt(alignedOf(timeline), place.time));

			if (sentence === undefined) {
				if (place.time === null || !hearsAlong(room)) {
					return [room, []];
				}

				const { time } = place;

				return andThen(turnTo(room, 0), (first) =>
					listenFrom(
						{
							...first,
							sentence: Option.none(),
							hasListened: true,
							isFollowing: true,
						},
						time
					)
				);
			}

			const exact =
				place.time !== null &&
				matchesTime(alignedOf(timeline), sentence, place.time);

			const [moved, commands] = goTo(
				{ ...room, hasListened: place.time !== null },
				sentence,
				{
					time: exact ? (place.time ?? undefined) : undefined,
				}
			);

			return [
				place.time === null
					? moved
					: { ...moved, restoredTime: Option.some(moved.time) },
				commands,
			];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const goToPlace = (room: Room, place: PlaceAt): Step =>
	andThen(facingPlace(room, place), (faced) => placedAt(faced, place));

export const settle = (room: Room): Step => {
	if (!room.knowsPlace || Option.isSome(room.sentence)) {
		return [room, []];
	}

	return Book.match(room.book, {
		Open: ({ contents, timeline }): Step =>
			Option.match(room.knownPlace, {
				onSome: (place) =>
					goToPlace({ ...room, kept: Option.some(place) }, place),
				onNone: () => {
					const first = firstOn(timeline, contents.sections[0]?.path ?? "");

					return first === undefined ? turnTo(room, 0) : goTo(room, first);
				},
			}),
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});
};

export const spotOf = (room: Room): Option.Option<Spot> =>
	Book.match(room.book, {
		Open: ({ contents }): Option.Option<Spot> => {
			if (activeKindIn(room, contents) === "audio") {
				return Option.some({ sentence: null, time: room.time, page: null });
			}

			if (activeKindIn(room, contents) === "pages") {
				return Option.some({
					sentence: null,
					time: null,
					page: room.shown + 1,
				});
			}

			const time =
				hasListeningPlace(room) && !isUnderway(room) ? room.time : null;

			if (time !== null && hearsAlong(room) && Option.isNone(room.sentence)) {
				return Option.some({ sentence: null, time, page: null });
			}

			return Option.map(room.sentence, (sentence) => ({
				sentence,
				time,
				page: null,
			}));
		},
		Opening: () => Option.none(),
		Unmade: () => Option.none(),
		Failed: () => Option.none(),
	});

const sameTime = (room: Room, spot: Spot, place: KeptPlace): boolean => {
	if (spot.sentence === null) {
		return spot.time === place.time;
	}

	if (
		spot.time === null ||
		place.time === null ||
		!Book.guards.Open(room.book)
	) {
		return true;
	}

	const aligned = alignedOf(room.book.timeline);

	return (
		Math.abs(spot.time - place.time) <= 1 ||
		!matchesTime(aligned, spot.sentence, spot.time) ||
		!matchesTime(aligned, spot.sentence, place.time)
	);
};

export const isElsewhere = (room: Room, place: KeptPlace): boolean =>
	Option.match(room.kept, {
		onNone: () => true,
		onSome: (kept) => place.at > kept.at,
	}) &&
	!Option.exists(
		spotOf(room),
		(spot) =>
			spot.sentence === place.sentence &&
			sameTime(room, spot, place) &&
			spot.page === place.page
	);

export interface Entry {
	readonly title: string;
	readonly author: string;
}

export const entryOf = (hub: HubShared, work: string): Option.Option<Entry> => {
	if (isPersonalWork(work)) {
		const meta = hub.importMeta[work];

		if (meta !== undefined) {
			return Option.some({
				title: meta.title,
				author: creditOf(meta),
			});
		}

		const kept = hub.copies[work];

		if (kept !== undefined) {
			return Option.some({
				title: kept.title,
				author: sourceNameOf(kept.author) ?? "",
			});
		}

		return Option.exists(hub.imports, ({ items }) => items[work] !== undefined)
			? Option.some({ title: "Saved text", author: "" })
			: Option.none();
	}

	return Option.orElse(
		Option.flatMap(hub.shelf, ({ works }) =>
			Option.fromUndefinedOr(works[work])
		),
		() => Option.fromUndefinedOr(hub.copies[work])
	);
};

export const kindIn = (room: Room): Option.Option<Kind> =>
	Book.match(room.book, {
		Open: ({ contents }) => Option.some(activeKindIn(room, contents)),
		Opening: () => Option.none(),
		Unmade: () => Option.none(),
		Failed: () => Option.none(),
	});

export const chaptersIn = (
	contents: Contents,
	kind: Kind
): ReadonlyArray<{ readonly title: string }> => {
	if (kind === "audio") {
		return contents.chapters;
	}

	return kind === "pages" ? contents.headings : contents.sections;
};

export const chapterOf = (room: Room, contents: Contents): number => {
	if (activeKindIn(room, contents) === "audio") {
		return chapterAt(contents.chapters, room.time);
	}

	if (activeKindIn(room, contents) === "pages") {
		return Math.max(
			0,
			contents.headings.findLastIndex(({ page }) => page <= room.shown + 1)
		);
	}

	return Option.match(room.sentence, {
		onNone: () => room.shown,
		onSome: (sentence) => indexOf(contents, sectionOf(sentence)),
	});
};

export const titleOf = (
	contents: Contents,
	index: number,
	kind: Kind
): string => {
	const title = chaptersIn(contents, kind)[index]?.title ?? "";

	if (title !== "") {
		return title;
	}

	return kind === "audio" ? `Chapter ${index + 1}` : `Section ${index + 1}`;
};

const placeAtOf = ({
	sentence,
	time,
	page,
	progress,
	at,
}: DevicePlace): PlaceAt => ({
	sentence,
	time,
	page,
	progress,
	at,
});

export const placeOn = (hub: HubShared, work: string): Option.Option<PlaceAt> =>
	Option.map(Option.fromUndefinedOr(hub.places[work]), placeAtOf);

export const isNewerThanOwn = (
	hub: HubShared,
	work: string,
	place: PlaceAt
): boolean => {
	const own = hub.places[work];

	return own === undefined || own.at < place.at;
};

export const learnedOn = (
	hub: HubShared,
	work: string,
	place: PlaceAt
): Option.Option<PlaceAt> =>
	isNewerThanOwn(hub, work, place) ? Option.some(place) : placeOn(hub, work);

export const keep = (room: Room, spot: Spot, at: number): Step => {
	if (!room.knowsPlace) {
		return [room, []];
	}

	const place: PlaceAt = { ...spot, progress: progressOf(room, spot), at };

	return [
		{ ...room, kept: Option.some(place) },
		[HubRequest.KeptPlace({ work: room.work, place })],
	];
};

export type Kept = readonly [Room, Spot, number, Commands];

export const keepIn = (
	room: Room,
	change: (room: Room) => Option.Option<Kept>
): Step =>
	Option.match(change(room), {
		onNone: (): Step => [room, []],
		onSome: ([next, spot, at, commands]): Step => {
			const [kept, sends] = keep(next, spot, at);

			return [kept, [...sends, ...commands]];
		},
	});

export const isDue = (room: Room, at: number): boolean =>
	room.isPlaying &&
	room.knowsPlace &&
	Option.match(room.kept, {
		onNone: () => true,
		onSome: (kept) => at - kept.at >= KEEP_EVERY,
	});
