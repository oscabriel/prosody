import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import type { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { editionToCopy } from "@prosody/domain/Reading/CopyEdition.command";
import type { PlaceAt, Sentence } from "@prosody/domain/Reading/Sentence";
import { Effect, Match, Option, Schema } from "effect";
import { Command, Component } from "effect/ui";

import { forgetLastRoom, saveLastRoom } from "./Appearance.ts";
import { activeKindIn, OpenCopy } from "./Copy.ts";
import type { Kind } from "./Copy.ts";
import { FocusPageIfLost } from "./Dom.ts";
import { HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { Book } from "./Model.ts";
import type { Move, UnsyncedMode } from "./Model.ts";
import { Stamp } from "./Nightstand.ts";
import { PRINTED } from "./Pages.ts";
import { isOnTrack, passagesIn, skippedTo } from "./Passages.ts";
import { Play, Seek, SetRate } from "./Player.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { closed, isOpen, withoutPanels } from "./RoomPanels.ts";
import { awake, sleptThrough } from "./RoomSleep.ts";
import {
	andThen,
	announce,
	chapterOf,
	chaptersIn,
	facing,
	goTo,
	hasListeningPlace,
	hearsAlong,
	isDue,
	keepIn,
	listenFrom,
	placeOn,
	roomOf,
	settle,
	spotOf,
	titleOf,
	toast,
	turnTo,
	unsyncedIn,
	withRoom,
} from "./Steps.ts";
import type { Kept, RoomCommand, Step } from "./Steps.ts";
import { Follow, Show, ToTop } from "./Text.ts";
import {
	alignedOf,
	bookDuration,
	indexOf,
	sectionBounds,
	sectionOf,
	sentenceAt,
	sentenceOf,
	spanOf,
	spokenNear,
	startOf,
} from "./Timeline.ts";
import type { Aligned } from "./Timeline.ts";

const ECHO = 1;

export const RememberRoom = Command.make(
	"RememberRoom",
	{ args: { work: Schema.String } },
	({ work }) => saveLastRoom(work).pipe(Effect.as(Component.noop))
);

export const SeatRoom = Command.make("SeatRoom", {}, () =>
	Effect.succeed(RoomMessage.Seated())
);

export const ForgetRoom = Command.make("ForgetRoom", {}, () =>
	forgetLastRoom.pipe(Effect.as(Component.noop))
);

const isListening = (room: Room): boolean =>
	Book.match(room.book, {
		Open: ({ contents }) => activeKindIn(room, contents) === "audio",
		Opening: () => false,
		Unmade: () => false,
		Failed: () => false,
	});

const isPast = (room: Room, kept: PlaceAt, time: number): boolean =>
	kept.time === null && kept.sentence !== null
		? !Option.contains(room.sentence, kept.sentence)
		: Math.abs((kept.time ?? room.time) - time) > 1;

const isMovedByHand = (room: Room, time: number): boolean =>
	(isListening(room) || (hearsAlong(room) && room.hasListened)) &&
	room.knowsPlace &&
	!room.isPlaying &&
	!Option.exists(
		room.restoredTime,
		(target) => Math.abs(target - time) < 0.05
	) &&
	Option.match(room.kept, {
		onNone: () => time > 0,
		onSome: (kept) => isPast(room, kept, time),
	});

export const spokenIn = (room: Room, contents: Contents): Step =>
	Option.match(room.sentence, {
		onNone: (): Step => [room, []],
		onSome: (sentence): Step => {
			const index = indexOf(contents, sectionOf(sentence));

			return index === room.shown || index === -1
				? [room, []]
				: turnTo(room, index);
		},
	});

const isEcho = (room: Room, contents: Contents, time: number): boolean =>
	activeKindIn(room, contents) === "synced" &&
	!room.isPlaying &&
	Math.abs(room.time - time) <= ECHO;

const heard = (room: Room, time: number): Step =>
	Book.match(room.book, {
		Open: ({ contents, timeline }): Step => {
			const moved = {
				...room,
				time,
				restoredTime: Option.filter(
					room.restoredTime,
					(target) => Math.abs(target - time) < 0.05
				),
			};

			const sentence = sentenceAt(alignedOf(timeline), time);

			if (
				sentence === undefined &&
				activeKindIn(room, contents) === "synced" &&
				(room.isPlaying || room.hasListened)
			) {
				return [{ ...moved, sentence: Option.none() }, []];
			}

			if (
				sentence === undefined ||
				Option.contains(room.sentence, sentence) ||
				isEcho(room, contents, time)
			) {
				return [moved, []];
			}

			const spoken = { ...moved, sentence: Option.some(sentence) };

			if (!room.isFollowing) {
				return [spoken, []];
			}

			const [turned, fetches] = spokenIn(
				{ ...spoken, returnChapter: Option.none() },
				contents
			);

			const id = spanOf(sentence);

			return [
				turned,
				[
					...fetches,
					room.isPlaying
						? Follow.make({ id })
						: Show.make({ id, block: "center" }),
				],
			];
		},
		Opening: (): Step => [{ ...room, time }, []],
		Unmade: (): Step => [{ ...room, time }, []],
		Failed: (): Step => [{ ...room, time }, []],
	});

export const follow = (room: Room, time: number, at: number): Step => {
	if (!isOnTrack(room, time)) {
		return [room, []];
	}

	const followed =
		isDue(room, at) || isMovedByHand(room, time)
			? keepIn(room, (open) => {
					const [next, commands] = heard(open, time);

					return Option.map(spotOf(next), (spot): Kept => [
						next,
						spot,
						at,
						commands,
					]);
				})
			: heard(room, time);

	return andThen(followed, (next) => sleptThrough(room, next, at));
};

export const chapterStartOf = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): number => {
	const chapter = chapterOf(room, contents);

	return activeKindIn(room, contents) === "audio"
		? (contents.chapters[chapter]?.start ?? 0)
		: (sectionBounds(
				alignedOf(timeline),
				contents.sections[chapter]?.path ?? ""
			)?.start ?? 0);
};

export const rewindFloorOf = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): number =>
	hearsAlong(room) ? room.time : chapterStartOf(room, contents, timeline);

export const played = (room: Room): Step => {
	const playing: Room = {
		...room,
		hasListened: true,
		startingListen: false,
		restoredTime: Option.none(),
		isPlaying: true,
		isFollowing: true,
		returnChapter: Option.none(),
		pausedAt: Option.none(),
		audioStatus: "playing",
		audioEnded: false,
	};

	const atSpeed = SetRate.make({ rate: room.rate });

	return Book.match(room.book, {
		Open: ({ contents }): Step => {
			const [turned, fetches] = spokenIn(playing, contents);

			return [
				turned,
				Option.match(
					Option.filter(
						room.sentence,
						() => activeKindIn(room, contents) === "synced"
					),
					{
						onNone: () => [atSpeed, ...fetches],
						onSome: (sentence) => [
							atSpeed,
							...fetches,
							Show.make({ id: spanOf(sentence), block: "center" }),
						],
					}
				),
			];
		},
		Opening: (): Step => [playing, [atSpeed]],
		Unmade: (): Step => [playing, [atSpeed]],
		Failed: (): Step => [playing, [atSpeed]],
	});
};

const heardAt = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): Option.Option<number> =>
	Option.flatMap(
		Option.filter(
			room.sentence,
			(sentence) =>
				activeKindIn(room, contents) === "synced" &&
				!room.hasListened &&
				sentenceAt(alignedOf(timeline), room.time) !== sentence
		),
		(sentence) => Option.fromUndefinedOr(startOf(timeline, sentence))
	);

const restarted = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): Step => {
	const first =
		activeKindIn(room, contents) === "synced"
			? alignedOf(timeline)[0]
			: undefined;

	const start = first?.start ?? 0;

	const [turned, fetches] = spokenIn(
		{
			...room,
			time: start,
			sentence:
				first === undefined ? room.sentence : Option.some(first.sentence),
			pausedAt: Option.none(),
			audioEnded: false,
		},
		contents
	);

	return [turned, [...fetches, Seek.make({ time: start, play: true })]];
};

export const playFrom = (room: Room): Step =>
	room.knowsPlace
		? Book.match(room.book, {
				Open: ({ contents, timeline }): Step =>
					room.audioEnded
						? restarted(room, contents, timeline)
						: Option.match(heardAt(room, contents, timeline), {
								onNone: (): Step => [room, [Play.make()]],
								onSome: (start): Step => [
									{ ...room, time: start, pausedAt: Option.none() },
									[Seek.make({ time: start, play: true })],
								],
							}),
				Opening: (): Step => [room, [Play.make()]],
				Unmade: (): Step => [room, [Play.make()]],
				Failed: (): Step => [room, [Play.make()]],
			})
		: [room, []];

export const backToPlaying = (room: Room): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => {
			const [turned, fetches] = spokenIn(
				{ ...room, isFollowing: true, returnChapter: Option.none() },
				contents
			);

			return [
				turned,
				Option.match(room.sentence, {
					onNone: () => fetches,
					onSome: (sentence) => [
						...fetches,
						Follow.make({ id: spanOf(sentence) }),
					],
				}),
			];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const returnToChapter = (room: Room): Step =>
	Option.match(room.returnChapter, {
		onNone: (): Step => [room, []],
		onSome: (index): Step => {
			const [turned, fetches] = turnTo(
				{ ...room, returnChapter: Option.none(), isFollowing: true },
				index
			);

			const kept = Option.filter(room.sentence, (sentence) =>
				Book.match(room.book, {
					Open: ({ contents }) =>
						indexOf(contents, sectionOf(sentence)) === index,
					Opening: () => false,
					Unmade: () => false,
					Failed: () => false,
				})
			);

			return [
				{
					...turned,
					landAt: Option.isSome(kept) ? "marked" : "start",
					found: Option.none(),
				},
				[
					...fetches,
					Option.match(kept, {
						onNone: (): RoomCommand => ToTop.make(),
						onSome: (sentence): RoomCommand =>
							Show.make({ id: spanOf(sentence), block: "start" }),
					}),
				],
			];
		},
	});

const lookedUp = (room: Room, contents: Contents, index: number): Room => {
	const place = chapterOf(room, contents);

	return {
		...room,
		isFollowing: !hasListeningPlace(room),
		returnChapter:
			room.isPlaying || index === place ? Option.none() : Option.some(place),
	};
};

const firstAlignedIn = (
	contents: Contents,
	timeline: Timeline,
	index: number
): Aligned | undefined =>
	alignedOf(timeline).find(
		(entry) => sectionOf(entry.sentence) === contents.sections[index]?.path
	);

const turnedTo = (room: Room, index: number): Step =>
	Book.match(room.book, {
		Open: ({ contents, timeline }): Step => {
			const isPicked = isOpen(room, "toc");

			const isFromSheet =
				isPicked &&
				room.returnToPlayerSheet &&
				activeKindIn(room, contents) === "synced";

			const [left, focus] = isPicked
				? closed(isFromSheet ? room : { ...room, returnToPlayerSheet: false })
				: [room, []];

			if (activeKindIn(room, contents) === "audio") {
				const [listened, seeks] = listenFrom(
					left,
					contents.chapters[index]?.start ?? 0
				);

				return [listened, [...seeks, ...focus]];
			}

			if (activeKindIn(room, contents) === "pages") {
				const page = contents.headings[index]?.page ?? 1;
				const [turned, fetches] = turnTo(left, page - 1);

				return [
					turned,
					[...fetches, Show.make({ id: PRINTED, block: "start" }), ...focus],
				];
			}

			if (isFromSheet || isOpen(room, "player")) {
				const entry = firstAlignedIn(contents, timeline, index);

				if (entry === undefined) {
					return [left, focus];
				}

				const [went, commands] = goTo(
					{ ...left, hasListened: true },
					entry.sentence
				);

				return [went, [...commands, ...focus]];
			}

			const [turned, fetches] = turnTo(
				isPicked
					? lookedUp(left, contents, index)
					: {
							...left,
							isFollowing: !hasListeningPlace(room),
							returnChapter: Option.none(),
						},
				index
			);

			return [
				{
					...turned,
					landAt: "start",
					pageIndex: 0,
					found: Option.none(),
					chromeHidden: false,
				},
				[...fetches, ToTop.make(), ...focus],
			];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const toChapter = (room: Room, index: number): Step => {
	const [turned, commands] = turnedTo(room, index);

	const title = Book.match(room.book, {
		Open: ({ contents }) =>
			Option.some(titleOf(contents, index, activeKindIn(room, contents))),
		Opening: () => Option.none(),
		Unmade: () => Option.none(),
		Failed: () => Option.none(),
	});

	return Option.match(title, {
		onNone: (): Step => [turned, commands],
		onSome: (name): Step => [turned, [...commands, announce(`Opened ${name}`)]],
	});
};

export const stepChapter = (room: Room, by: number): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => {
			const count = chaptersIn(contents, activeKindIn(room, contents)).length;

			const from = ["audio", "pages"].includes(activeKindIn(room, contents))
				? chapterOf(room, contents)
				: room.shown;

			const index = from + by;

			return index < 0 || index >= count
				? [room, []]
				: toChapter(withoutPanels(room), index);
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const chapterBeside = (
	contents: Contents,
	timeline: Timeline,
	from: number,
	by: number,
	kind: Kind
): number | undefined => {
	if (kind === "audio") {
		const to = from + by;

		return to >= 0 && to < contents.chapters.length ? to : undefined;
	}

	const aligned = alignedOf(timeline);

	for (let to = from + by; to >= 0 && to < contents.sections.length; to += by) {
		if (
			sectionBounds(aligned, contents.sections[to]?.path ?? "") !== undefined
		) {
			return to;
		}
	}

	return undefined;
};

export const mediaChapter = (room: Room, by: number): Step =>
	Book.match(room.book, {
		Open: ({ contents, timeline }): Step => {
			if (activeKindIn(room, contents) === "audio") {
				return stepChapter(room, by);
			}

			const to =
				activeKindIn(room, contents) === "synced"
					? chapterBeside(
							contents,
							timeline,
							chapterOf(room, contents),
							by,
							"synced"
						)
					: undefined;

			const entry =
				to === undefined ? undefined : firstAlignedIn(contents, timeline, to);

			return entry === undefined
				? [room, []]
				: goTo({ ...room, hasListened: true }, entry.sentence);
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const turnPage = (room: Room, index: number): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step =>
			activeKindIn(room, contents) === "pages" &&
			index >= 0 &&
			index < contents.pictures.length
				? turnTo({ ...room, scrubbingTime: Option.none() }, index)
				: [{ ...room, scrubbingTime: Option.none() }, []],
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

const isReadText = (kind: Kind): boolean =>
	kind === "synced" || kind === "text";

export const turnTextPage = (room: Room, by: number): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => {
			if (!isReadText(activeKindIn(room, contents)) || by === 0) {
				return [room, []];
			}

			const turned: Room = hasListeningPlace(room)
				? { ...room, isFollowing: false }
				: room;

			const page = room.pageIndex + by;

			if (page >= 0 && page < room.pageCount) {
				return [{ ...turned, pageIndex: page }, []];
			}

			const index = room.shown + (by > 0 ? 1 : -1);

			if (index < 0 || index >= contents.sections.length) {
				return [room, []];
			}

			const [next, fetches] = turnTo(turned, index);

			return [{ ...next, landAt: by > 0 ? "start" : "end" }, fetches];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const measuredPages = (
	room: Room,
	count: number,
	page: number
): Step => {
	const pages = Math.max(1, count);

	return [
		{
			...room,
			pageCount: pages,
			pageIndex: Math.min(pages - 1, Math.max(0, page)),
			landAt: "marked",
		},
		[],
	];
};

export const countedPages = (room: Room, count: number): Step => {
	const pages = Math.max(1, count);

	return [
		{
			...room,
			pageCount: pages,
			pageIndex: Math.min(pages - 1, room.pageIndex),
		},
		[],
	];
};

export const resumedFollow = (room: Room): Step => [
	hasListeningPlace(room) && !room.isFollowing
		? { ...room, isFollowing: true, returnChapter: Option.none() }
		: room,
	[],
];

export const showedPage = (room: Room, index: number, at: number): Step =>
	keepIn(room, (open) => {
		const was = Option.match(open.kept, {
			onNone: () => 1,
			onSome: (kept) => kept.page,
		});

		return Option.map(
			Option.filter(
				spotOf(open),
				(spot) =>
					open.knowsPlace && spot.page === index + 1 && spot.page !== was
			),
			(spot): Kept => [open, spot, at, []]
		);
	});

export const bookEnd = (
	contents: Contents,
	timeline: Timeline,
	kind: Kind
): number =>
	kind === "audio"
		? (contents.chapters.at(-1)?.end ?? 0)
		: bookDuration(alignedOf(timeline));

const landedAt = (room: Room, time: number): Step =>
	Book.match(room.book, {
		Open: ({ contents, timeline }): Step => {
			const [listened, seeks] = listenFrom(
				{ ...room, hasListened: true, scrubbingTime: Option.none() },
				Math.min(
					Math.max(0, time),
					bookEnd(contents, timeline, activeKindIn(room, contents))
				)
			);

			const sentence = sentenceAt(alignedOf(timeline), listened.time);

			if (sentence === undefined) {
				return [
					hearsAlong(room)
						? { ...listened, sentence: Option.none() }
						: listened,
					seeks,
				];
			}

			const spoken = { ...listened, sentence: Option.some(sentence) };

			if (!room.isFollowing) {
				return [spoken, seeks];
			}

			const [turned, fetches] = spokenIn(spoken, contents);

			return [
				turned,
				[
					...seeks,
					...fetches,
					Show.make({ id: spanOf(sentence), block: "center" }),
				],
			];
		},
		Opening: (): Step => [{ ...room, scrubbingTime: Option.none() }, []],
		Unmade: (): Step => [{ ...room, scrubbingTime: Option.none() }, []],
		Failed: (): Step => [{ ...room, scrubbingTime: Option.none() }, []],
	});

export const skip = (room: Room, seconds: number): Step =>
	room.knowsPlace
		? Book.match(room.book, {
				Open: ({ contents, timeline }): Step => {
					const end = bookEnd(contents, timeline, activeKindIn(room, contents));

					const on = Option.match(
						Option.filter(passagesIn(room), () => hearsAlong(room)),
						{
							onNone: () => Math.max(0, room.time + seconds),
							onSome: (passages) => skippedTo(passages, room.time, seconds),
						}
					);

					const to = end > 0 ? Math.min(end, on) : on;

					return hearsAlong(room) ? landedAt(room, to) : listenFrom(room, to);
				},
				Opening: (): Step => [room, []],
				Unmade: (): Step => [room, []],
				Failed: (): Step => [room, []],
			})
		: [room, []];

export const scrubbed = (room: Room, time: number, at: number): Step =>
	room.knowsPlace
		? andThen(landedAt(room, time), (landed) =>
				keepIn(landed, (open) =>
					Option.map(
						Option.filter(spotOf(open), () => open.knowsPlace),
						(spot): Kept => [open, spot, at, []]
					)
				)
			)
		: [{ ...room, scrubbingTime: Option.none() }, []];

const isQuiet = (room: Room): boolean =>
	room.startingListen ||
	hasListeningPlace(room) ||
	room.isPlaying ||
	!room.knowsPlace ||
	Option.isSome(room.openPanel) ||
	Option.isSome(room.returnChapter);

const onlyStands = (room: Room): boolean =>
	unsyncedIn(room) &&
	Option.isNone(room.sentence) &&
	Option.exists(room.kept, ({ time }) => time !== null);

const standsAt = (room: Room, id: string): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => [
			{
				...room,
				sentence: Option.some(
					sentenceOf(contents.sections[room.shown]?.path ?? "", id)
				),
			},
			[],
		],
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

const readOn = (room: Room, id: string, at: number): Step =>
	keepIn(room, (open) =>
		Book.match(open.book, {
			Open: ({ contents }): Option.Option<Kept> => {
				const sentence = sentenceOf(
					contents.sections[open.shown]?.path ?? "",
					id
				);

				return Option.some([
					{
						...open,
						sentence: Option.some(sentence),
						pausedAt: Option.none(),
						audioEnded: false,
					},
					{ sentence, time: null, page: null },
					at,
					[],
				]);
			},
			Opening: () => Option.none(),
			Unmade: () => Option.none(),
			Failed: () => Option.none(),
		})
	);

export const readTo = (
	room: Room,
	id: string,
	at: number,
	byHand = false
): Step => {
	if (isQuiet(room)) {
		return [room, []];
	}

	return !byHand && onlyStands(room)
		? standsAt(room, id)
		: readOn(room, id, at);
};

export const playSentence = (room: Room, id: string, at: number): Step =>
	Book.match(room.book, {
		Open: ({ contents, timeline }): Step => {
			const sentence = spokenNear(
				timeline,
				sentenceOf(contents.sections[room.shown]?.path ?? "", id)
			);

			if (sentence === undefined) {
				return [room, [toast("This part has no audio.")]];
			}

			if (!hasListeningPlace(room)) {
				return goTo({ ...room, startingListen: true }, sentence, {
					play: true,
				});
			}

			return keepIn(room, (open) => {
				const [moved, commands] = goTo(
					{ ...open, hasListened: true },
					sentence,
					{ play: true }
				);

				return Option.map(spotOf(moved), (spot): Kept => [
					moved,
					spot,
					at,
					commands,
				]);
			});
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const stampIn = (room: Room, move: Move): Step => [
	move === "finish" ? { ...room, audioEnded: false } : room,
	[Stamp.make({ work: room.work, move })],
];

export const hearOwn = (hub: HubShared, room: Room): Step =>
	room.knowsPlace
		? [room, []]
		: settle({
				...room,
				knowsPlace: true,
				knownPlace: placeOn(hub, room.work),
			});

const ownOr = (hub: HubShared, room: Room): Room => ({
	...room,
	knownPlace: Option.orElse(placeOn(hub, room.work), () => room.knownPlace),
});

export const switchTo = (
	hub: HubShared,
	room: Room,
	mode: UnsyncedMode
): Step =>
	unsyncedIn(room) && room.unsyncedMode !== mode
		? andThen(hearOwn(hub, room), (heardRoom) =>
				andThen(facing(heardRoom, mode), (faced) => {
					if (mode === "audio") {
						return listenFrom(faced, faced.time);
					}

					return Option.match(faced.sentence, {
						onNone: () => turnTo(faced, faced.shown),
						onSome: (sentence) => goTo(faced, sentence),
					});
				})
			)
		: [room, []];

const syncedAt = (room: Room, timeline: Timeline): Option.Option<Sentence> => {
	const heardTo = Option.fromUndefinedOr(
		room.time > 0 ? sentenceAt(alignedOf(timeline), room.time) : undefined
	);

	if (room.unsyncedMode === "audio") {
		return room.time === 0 ? room.sentence : heardTo;
	}

	return Option.orElse(room.sentence, () => heardTo);
};

export const switchedCopy = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): Step => {
	const opened: Room = {
		...room,
		book: Book.Open({ contents, timeline }),
		sections: {},
		isSwitching: false,
		isSyncCueHidden: false,
		hasListened: room.unsyncedMode === "audio" && room.time > 0,
		isFollowing: true,
		returnChapter: Option.none(),
	};

	const at = syncedAt(room, timeline);

	const placed: Step =
		room.unsyncedMode === "audio"
			? andThen([{ ...opened, sentence: at }, []], (next) => {
					const index = Option.match(at, {
						onNone: () => next.shown,
						onSome: (sentence) => indexOf(contents, sectionOf(sentence)),
					});

					return turnTo(next, Math.max(0, index));
				})
			: Option.match(at, {
					onNone: () => turnTo(opened, opened.shown),
					onSome: (sentence) => goTo(opened, sentence),
				});

	return andThen(placed, (next) => [
		next,
		[announce("The text now follows the audio"), FocusPageIfLost.make()],
	]);
};

export const openedAfresh = (hub: HubShared, room: Room): Room =>
	ownOr(hub, {
		...roomOf(room.work, room.isKeptHere, room.rate),
		hasOpened: room.hasOpened,
		knowsPlace: room.knowsPlace,
		knownPlace: room.knownPlace,
		kept: room.kept,
		elsewhere: room.elsewhere,
	});

export const opening = (work: WorkId): Step => [
	roomOf(work, false, 1),
	[SeatRoom.make(), OpenCopy.make({ work }), RememberRoom.make({ work })],
];

export const openAgain = (room: Room): Step =>
	Book.guards.Failed(room.book)
		? [{ ...room, book: Book.Opening() }, [OpenCopy.make({ work: room.work })]]
		: [room, []];

export const reopen = (room: Room): Step =>
	Book.match(room.book, {
		Failed: (): Step => [
			{ ...room, book: Book.Opening() },
			[OpenCopy.make({ work: room.work })],
		],
		Open: (): Step =>
			room.hasOpened
				? [room, []]
				: [room, [Stamp.make({ work: room.work, move: "open" })]],
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
	});

export const isAlone = (hub: HubShared, work: string): boolean =>
	!isPersonalWork(work) &&
	Option.exists(hub.shelf, ({ works }) => {
		const entry = works[work];

		return (
			entry !== undefined && editionToCopy((kind) => entry[kind]) !== undefined
		);
	});

export const copyFailureOf = (
	hub: HubShared,
	work: string
): Option.Option<string> => {
	if (isPersonalWork(work)) {
		return Option.flatMap(hub.imports, ({ items }) => {
			const entry = items[work];

			return entry?.status === "failed" && entry.error !== null
				? Option.some(entry.error)
				: Option.none();
		});
	}

	return Option.flatMap(hub.shelf, ({ copies, syncs }) => {
		const made = isAlone(hub, work) ? copies[work] : syncs[work];

		return made?.state === "failed" ? Option.some(made.note) : Option.none();
	});
};

const isPressing = (hub: HubShared, work: string): boolean => {
	if (isPersonalWork(work)) {
		return Option.exists(
			hub.imports,
			({ items }) => items[work]?.status === "importing"
		);
	}

	return Option.exists(hub.shelf, ({ syncs, copies }) =>
		isAlone(hub, work)
			? copies[work]?.state === "copying"
			: syncs[work]?.state === "syncing"
	);
};

export const unmade = (hub: HubShared, room: Room, work: string): Step =>
	withRoom(room, work, (open) =>
		Book.guards.Open(open.book)
			? [{ ...open, isSwitching: false }, []]
			: [
					{
						...open,
						book: Book.Unmade({
							phase: isPressing(hub, work) ? "aligning" : "idle",
						}),
					},
					[],
				]
	);

const syncOf = (hub: HubShared, work: string) =>
	Option.flatMap(hub.shelf, ({ syncs }) => Option.fromUndefinedOr(syncs[work]));

export const isPreparing = (hub: HubShared, room: Room): boolean =>
	hub.isOnline &&
	!isAlone(hub, room.work) &&
	Book.guards.Unmade(room.book) &&
	isPressing(hub, room.work);

export const offersSwitch = (hub: HubShared, room: Room): boolean =>
	hub.isOnline &&
	unsyncedIn(room) &&
	Option.exists(syncOf(hub, room.work), ({ state }) => state === "synced");

export const hasSyncCue = (hub: HubShared, room: Room): boolean =>
	offersSwitch(hub, room) &&
	!room.isSyncCueHidden &&
	Option.isNone(room.returnChapter);

const madeOf = (
	hub: HubShared,
	work: string
): Option.Option<{ readonly state: string; readonly note: string }> =>
	isPersonalWork(work)
		? Option.flatMap(hub.imports, ({ items }) =>
				Option.map(Option.fromUndefinedOr(items[work]), (entry) => ({
					state: entry.status,
					note: entry.revision ?? entry.error ?? "",
				}))
			)
		: Option.flatMap(hub.shelf, ({ copies, syncs }) =>
				Option.fromUndefinedOr(isAlone(hub, work) ? copies[work] : syncs[work])
			);

const isMadeAgain = (was: HubShared, hub: HubShared, work: string): boolean => {
	const before = Option.getOrUndefined(madeOf(was, work));

	return Option.exists(
		madeOf(hub, work),
		(after) => before?.state !== after.state || before.note !== after.note
	);
};

const remakeOf = (hub: HubShared, work: WorkId): HubRequest =>
	isAlone(hub, work)
		? HubRequest.RequestedRemakeCopy({ target: work })
		: HubRequest.RequestedRealignNarration({ target: work });

export const remake = (hub: HubShared, room: Room): Step =>
	isPersonalWork(room.work)
		? [room, []]
		: [
				{
					...awake(withoutPanels(room)),
					book: Book.Unmade({ phase: "asked" }),
					isPlaying: false,
				},
				[remakeOf(hub, room.work)],
			];

export const answeredRemake = (room: Room, phase: "idle" | "aligning"): Room =>
	Book.guards.Unmade(room.book)
		? { ...room, book: Book.Unmade({ phase }) }
		: room;

export const answeredRoom = (
	was: HubShared,
	hub: HubShared,
	room: Room
): Room =>
	Option.match(
		Option.filter(
			hub.roomAnswer,
			(answer) =>
				answer.work === room.work &&
				!Option.exists(was.roomAnswer, ({ seq }) => seq === answer.seq)
		),
		{
			onNone: () => room,
			onSome: ({ kind }) =>
				Match.value(kind).pipe(
					Match.when("opened", (): Room => ({ ...room, hasOpened: true })),
					Match.when("remakeOk", () => answeredRemake(room, "aligning")),
					Match.when("remakeFailed", () => answeredRemake(room, "idle")),
					Match.exhaustive
				),
		}
	);

const reopened = (room: Room): Step => [
	{
		...roomOf(room.work, room.isKeptHere, room.rate),
		hasOpened: room.hasOpened,
	},
	[OpenCopy.make({ work: room.work })],
];

export const realigned = (was: HubShared, hub: HubShared, room: Room): Step =>
	Book.match(room.book, {
		Unmade: ({ phase }): Step => {
			const isBusy = isPressing(hub, room.work);

			if (phase !== "aligning" && isBusy) {
				return [{ ...room, book: Book.Unmade({ phase: "aligning" }) }, []];
			}

			if (isBusy) {
				return [room, []];
			}

			if (phase === "aligning") {
				return reopened(room);
			}

			return phase === "asked" && isMadeAgain(was, hub, room.work)
				? reopened(room)
				: [room, []];
		},
		Opening: (): Step => [room, []],
		Open: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});
