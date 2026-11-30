import * as DomainFoldkit from "@alchemy.run/domain/Foldkit";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { editionToCopy } from "@prosody/domain/Reading/CopyEdition.command";
import { Effect, Option, Schema } from "effect";
import { Command } from "foldkit";
import { modifyFields } from "foldkit/struct";

import { forgetLastRoom, saveLastRoom } from "./Appearance.ts";
import { kindOf, OpenCopy } from "./Copy.ts";
import { Book, Message } from "./Model.ts";
import type { Model, Move, Room } from "./Model.ts";
import { Stamp } from "./Nightstand.ts";
import { PRINTED } from "./Pages.ts";
import { isDue, keepIn, placeOn } from "./Places.ts";
import type { Kept } from "./Places.ts";
import { Play, Seek, SetRate } from "./Player.ts";
import { Prosody } from "./Prosody.ts";
import { closed, isOpen, withoutPanels } from "./RoomPanels.ts";
import { awake, sleptThrough } from "./RoomSleep.ts";
import { AppRoute } from "./Route.ts";
import {
	andThen,
	chapterOf,
	chaptersIn,
	goTo,
	inRoom,
	listenFrom,
	roomOf,
	settle,
	spotOf,
	titleOf,
	turnTo,
	withRoom,
} from "./Steps.ts";
import type { Return, Step } from "./Steps.ts";
import { Follow, Show, ToTop } from "./Text.ts";
import {
	bookDuration,
	alignedOf,
	indexOf,
	sectionBounds,
	sectionOf,
	sentenceAt,
	sentenceOf,
	spanOf,
	startOf,
} from "./Timeline.ts";
import type { Aligned } from "./Timeline.ts";

const ECHO = 1;

export const RememberRoom = Command.define("RememberRoom", {
	args: { work: Schema.String },
	messages: [Message.CompletedRoomDom],
	execute: ({ work }) =>
		saveLastRoom(work).pipe(Effect.as(Message.CompletedRoomDom())),
});

export const ForgetRoom = Command.define("ForgetRoom", {
	messages: [Message.CompletedRoomDom],
	execute: forgetLastRoom.pipe(Effect.as(Message.CompletedRoomDom())),
});

const isListening = (room: Room): boolean =>
	Book.match(room.book, {
		Open: ({ contents }) => kindOf(contents) === "audio",
		Opening: () => false,
		Unmade: () => false,
		Failed: () => false,
	});

const isMovedByHand = (room: Room, time: number): boolean =>
	isListening(room) &&
	room.knowsPlace &&
	!room.isPlaying &&
	Option.match(room.kept, {
		onNone: () => time > 0,
		onSome: (kept) => Math.abs((kept.time ?? 0) - time) > 1,
	});

const spokenIn = (room: Room, contents: Contents): Step =>
	Option.match(room.sentence, {
		onNone: () => [room, []],
		onSome: (sentence) => {
			const index = indexOf(contents, sectionOf(sentence));

			return index === room.shown || index === -1
				? [room, []]
				: turnTo(room, index);
		},
	});

const isEcho = (room: Room, contents: Contents, time: number): boolean =>
	kindOf(contents) === "synced" &&
	!room.isPlaying &&
	Math.abs(room.time - time) <= ECHO;

export const follow = (model: Model, time: number, at: number): Return => {
	const step = (room: Room): Step =>
		Book.match<Step>(room.book, {
			Open: ({ contents, timeline }) => {
				const moved = { ...room, time };
				const sentence = sentenceAt(alignedOf(timeline), time);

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
						room.isPlaying ? Follow({ id }) : Show({ id, block: "center" }),
					],
				];
			},
			Opening: () => [{ ...room, time }, []],
			Unmade: () => [{ ...room, time }, []],
			Failed: () => [{ ...room, time }, []],
		});

	const followed = Option.exists(
		model.room,
		(room) => isDue(room, at) || isMovedByHand(room, time)
	)
		? keepIn(model, (room) => {
				const [next, commands] = step(room);

				return Option.map(spotOf(next), (spot) => [next, spot, at, commands]);
			})
		: inRoom(model, step);

	return andThen(followed, (next) => sleptThrough(next, model.room, at));
};

export const chapterStartOf = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): number => {
	const chapter = chapterOf(room, contents);

	return kindOf(contents) === "audio"
		? (contents.chapters[chapter]?.start ?? 0)
		: (sectionBounds(
				alignedOf(timeline),
				contents.sections[chapter]?.path ?? ""
			)?.start ?? 0);
};

export const played = (model: Model): Return =>
	inRoom(model, (room) => {
		const playing: Room = {
			...room,
			isPlaying: true,
			isFollowing: true,
			returnChapter: Option.none(),
			pausedAt: Option.none(),
			audioStatus: "playing",
			audioEnded: false,
		};

		const atSpeed = SetRate({ rate: room.rate });

		return Book.match<Step>(room.book, {
			Open: ({ contents }) => {
				const [turned, fetches] = spokenIn(playing, contents);

				return [
					turned,
					Option.match(
						Option.filter(room.sentence, () => kindOf(contents) === "synced"),
						{
							onNone: () => [atSpeed, ...fetches],
							onSome: (sentence) => [
								atSpeed,
								...fetches,
								Show({ id: spanOf(sentence), block: "center" }),
							],
						}
					),
				];
			},
			Opening: () => [playing, [atSpeed]],
			Unmade: () => [playing, [atSpeed]],
			Failed: () => [playing, [atSpeed]],
		});
	});

const heardAt = (
	room: Room,
	contents: Contents,
	timeline: Timeline
): Option.Option<number> =>
	Option.flatMap(
		Option.filter(
			room.sentence,
			(sentence) =>
				kindOf(contents) === "synced" &&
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
		kindOf(contents) === "synced" ? alignedOf(timeline)[0] : undefined;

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

	return [turned, [...fetches, Seek({ time: start, play: true })]];
};

export const playFrom = (model: Model): Return =>
	Option.match(model.room, {
		onNone: () => ({ model, commands: [Play()] }),
		onSome: (room) =>
			Book.match<Return>(room.book, {
				Open: ({ contents, timeline }) =>
					room.audioEnded
						? inRoom(model, (open) => restarted(open, contents, timeline))
						: Option.match(heardAt(room, contents, timeline), {
								onNone: () => ({ model, commands: [Play()] }),
								onSome: (start) =>
									inRoom(model, (open) => [
										{ ...open, time: start, pausedAt: Option.none() },
										[Seek({ time: start, play: true })],
									]),
							}),
				Opening: () => ({ model, commands: [Play()] }),
				Unmade: () => ({ model, commands: [Play()] }),
				Failed: () => ({ model, commands: [Play()] }),
			}),
	});

export const backToPlaying = (model: Model): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Open: ({ contents }) => {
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
							Follow({ id: spanOf(sentence) }),
						],
					}),
				];
			},
			Opening: () => [room, []],
			Unmade: () => [room, []],
			Failed: () => [room, []],
		})
	);

export const returnToChapter = (model: Model): Return =>
	inRoom(model, (room) =>
		Option.match(room.returnChapter, {
			onNone: () => [room, []],
			onSome: (index) => {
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
					turned,
					[
						...fetches,
						Option.match(kept, {
							onNone: () => ToTop(),
							onSome: (sentence) =>
								Show({ id: spanOf(sentence), block: "start" }),
						}),
					],
				];
			},
		})
	);

const lookedUp = (room: Room, contents: Contents, index: number): Room => {
	const place = chapterOf(room, contents);

	return {
		...room,
		isFollowing: !room.isPlaying,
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

const turnedTo = (model: Model, index: number): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Open: ({ contents, timeline }) => {
				const isPicked = isOpen(room, "toc");

				const isFromSheet =
					isPicked && room.returnToPlayerSheet && kindOf(contents) === "synced";

				const [left, focus] = isPicked
					? closed(isFromSheet ? room : { ...room, returnToPlayerSheet: false })
					: [room, []];

				if (kindOf(contents) === "audio") {
					const [listened, seeks] = listenFrom(
						left,
						contents.chapters[index]?.start ?? 0
					);

					return [listened, [...seeks, ...focus]];
				}

				if (kindOf(contents) === "pages") {
					const page = contents.headings[index]?.page ?? 1;
					const [turned, fetches] = turnTo(left, page - 1);

					return [
						turned,
						[...fetches, Show({ id: PRINTED, block: "start" }), ...focus],
					];
				}

				if (isFromSheet || isOpen(room, "player")) {
					const entry = firstAlignedIn(contents, timeline, index);

					if (entry === undefined) {
						return [left, focus];
					}

					const [went, commands] = goTo(left, entry.sentence);

					return [went, [...commands, ...focus]];
				}

				const [turned, fetches] = turnTo(
					isPicked
						? lookedUp(left, contents, index)
						: {
								...left,
								isFollowing: !room.isPlaying,
								returnChapter: Option.none(),
							},
					index
				);

				return [
					{ ...turned, chromeHidden: false },
					[...fetches, ToTop(), ...focus],
				];
			},
			Opening: () => [room, []],
			Unmade: () => [room, []],
			Failed: () => [room, []],
		})
	);

export const toChapter = (model: Model, index: number): Return => {
	const turned = turnedTo(model, index);

	const title = Option.flatMap(model.room, (room) =>
		Book.match(room.book, {
			Open: ({ contents }) => Option.some(titleOf(contents, index)),
			Opening: () => Option.none(),
			Unmade: () => Option.none(),
			Failed: () => Option.none(),
		})
	);

	return Option.match(title, {
		onNone: () => turned,
		onSome: (name) => ({
			...turned,
			model: modifyFields(turned.model, {
				announcement: () => `Opened ${name}`,
			}),
		}),
	});
};

export const stepChapter = (model: Model, by: number): Return =>
	Option.match(model.room, {
		onNone: () => ({ model }),
		onSome: (room) =>
			Book.match<Return>(room.book, {
				Open: ({ contents }) => {
					const count = chaptersIn(contents).length;

					const from = ["audio", "pages"].includes(kindOf(contents))
						? chapterOf(room, contents)
						: room.shown;

					const index = from + by;

					return index < 0 || index >= count
						? { model }
						: toChapter(
								modifyFields(model, {
									room: () => Option.some(withoutPanels(room)),
								}),
								index
							);
				},
				Opening: () => ({ model }),
				Unmade: () => ({ model }),
				Failed: () => ({ model }),
			}),
	});

export const chapterBeside = (
	contents: Contents,
	timeline: Timeline,
	from: number,
	by: number
): number | undefined => {
	if (kindOf(contents) === "audio") {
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

export const mediaChapter = (model: Model, by: number): Return =>
	Option.match(model.room, {
		onNone: () => ({ model }),
		onSome: (room) =>
			Book.match<Return>(room.book, {
				Open: ({ contents, timeline }) => {
					if (kindOf(contents) === "audio") {
						return stepChapter(model, by);
					}

					const to =
						kindOf(contents) === "synced"
							? chapterBeside(contents, timeline, chapterOf(room, contents), by)
							: undefined;

					const entry =
						to === undefined
							? undefined
							: firstAlignedIn(contents, timeline, to);

					return entry === undefined
						? { model }
						: inRoom(model, (open) => goTo(open, entry.sentence));
				},
				Opening: () => ({ model }),
				Unmade: () => ({ model }),
				Failed: () => ({ model }),
			}),
	});

export const turnPage = (model: Model, index: number): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Open: ({ contents }) =>
				kindOf(contents) === "pages" &&
				index >= 0 &&
				index < contents.pictures.length
					? turnTo({ ...room, scrubbingTime: Option.none() }, index)
					: [{ ...room, scrubbingTime: Option.none() }, []],
			Opening: () => [room, []],
			Unmade: () => [room, []],
			Failed: () => [room, []],
		})
	);

const isReadText = (contents: Contents): boolean =>
	kindOf(contents) === "synced" || kindOf(contents) === "text";

export const turnTextPage = (model: Model, by: number): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Open: ({ contents }) => {
				if (!isReadText(contents) || by === 0) {
					return [room, []];
				}

				const turned: Room = room.isPlaying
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
			Opening: () => [room, []],
			Unmade: () => [room, []],
			Failed: () => [room, []],
		})
	);

export const measuredPages = (
	model: Model,
	count: number,
	page: number
): Return =>
	inRoom(model, (room) => {
		const pages = Math.max(1, count);

		return [
			{
				...room,
				pageCount: pages,
				pageIndex: Math.min(pages - 1, Math.max(0, page)),
				landAt: "start",
			},
			[],
		];
	});

export const countedPages = (model: Model, count: number): Return =>
	inRoom(model, (room) => {
		const pages = Math.max(1, count);

		return [
			{
				...room,
				pageCount: pages,
				pageIndex: Math.min(pages - 1, room.pageIndex),
			},
			[],
		];
	});

export const resumedFollow = (model: Model): Return =>
	inRoom(model, (room) => [
		room.isPlaying && !room.isFollowing
			? { ...room, isFollowing: true, returnChapter: Option.none() }
			: room,
		[],
	]);

export const showedPage = (model: Model, index: number, at: number): Return =>
	keepIn(model, (room) => {
		const was = Option.match(room.kept, {
			onNone: () => 1,
			onSome: (kept) => kept.page,
		});

		return Option.map(
			Option.filter(
				spotOf(room),
				(spot) =>
					room.knowsPlace && spot.page === index + 1 && spot.page !== was
			),
			(spot) => [room, spot, at, []] as const
		);
	});

export const bookEnd = (contents: Contents, timeline: Timeline): number =>
	kindOf(contents) === "audio"
		? (contents.chapters.at(-1)?.end ?? 0)
		: bookDuration(alignedOf(timeline));

export const skip = (model: Model, seconds: number): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Open: ({ contents, timeline }) => {
				const end = bookEnd(contents, timeline);
				const on = Math.max(0, room.time + seconds);

				return listenFrom(room, end > 0 ? Math.min(end, on) : on);
			},
			Opening: () => [room, []],
			Unmade: () => [room, []],
			Failed: () => [room, []],
		})
	);

export const scrubbed = (model: Model, time: number, at: number): Return => {
	const landed = inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Open: ({ contents, timeline }) => {
				const [listened, seeks] = listenFrom(
					{ ...room, scrubbingTime: Option.none() },
					Math.min(Math.max(0, time), bookEnd(contents, timeline))
				);

				const sentence = sentenceAt(alignedOf(timeline), listened.time);

				if (sentence === undefined) {
					return [listened, seeks];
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
						Show({ id: spanOf(sentence), block: "center" }),
					],
				];
			},
			Opening: () => [{ ...room, scrubbingTime: Option.none() }, []],
			Unmade: () => [{ ...room, scrubbingTime: Option.none() }, []],
			Failed: () => [{ ...room, scrubbingTime: Option.none() }, []],
		})
	);

	return andThen(landed, (next) =>
		keepIn(next, (room) =>
			Option.map(
				Option.filter(spotOf(room), () => room.knowsPlace),
				(spot) => [room, spot, at, []] as const
			)
		)
	);
};

const isQuiet = (room: Room): boolean =>
	room.isPlaying ||
	!room.knowsPlace ||
	Option.isSome(room.openPanel) ||
	Option.isSome(room.returnChapter);

export const readTo = (model: Model, id: string, at: number): Return =>
	Option.exists(model.room, isQuiet)
		? { model }
		: keepIn(model, (room) =>
				Book.match<Option.Option<Kept>>(room.book, {
					Open: ({ contents }) => {
						const sentence = sentenceOf(
							contents.sections[room.shown]?.path ?? "",
							id
						);

						return Option.some([
							{
								...room,
								sentence: Option.some(sentence),
								pausedAt: Option.none(),
								audioEnded: false,
							},
							{ sentence, time: null, page: null },
							at,
							[],
						] as const);
					},
					Opening: () => Option.none(),
					Unmade: () => Option.none(),
					Failed: () => Option.none(),
				})
			);

export const stampIn = (model: Model, move: Move): Return =>
	inRoom(model, (room) => [
		move === "finish" ? { ...room, audioEnded: false } : room,
		[Stamp({ work: room.work, move })],
	]);

export const hearOwn = (model: Model): Return =>
	inRoom(model, (room) =>
		room.knowsPlace
			? [room, []]
			: settle({
					...room,
					knowsPlace: true,
					knownPlace: placeOn(model, room.work),
				})
	);

const openRoom = (model: Model, next: AppRoute, work: string): Return => {
	const opened = {
		model: modifyFields(model, {
			route: () => next,
			room: () =>
				Option.some(roomOf(work, model.copies[work] !== undefined, model.rate)),
		}),
		commands: [OpenCopy({ work }), RememberRoom({ work })],
	};

	return model.isOnline ? opened : andThen(opened, hearOwn);
};

export const openAgain = (model: Model): Return =>
	inRoom(model, (room) =>
		Book.guards.Failed(room.book)
			? [{ ...room, book: Book.Opening() }, [OpenCopy({ work: room.work })]]
			: [room, []]
	);

export const reopen = (model: Model): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Failed: () => [
				{ ...room, book: Book.Opening() },
				[OpenCopy({ work: room.work })],
			],
			Open: () =>
				room.hasOpened
					? [room, []]
					: [room, [Stamp({ work: room.work, move: "open" })]],
			Opening: () => [room, []],
			Unmade: () => [room, []],
		})
	);

const leaveRoom = (model: Model, next: AppRoute): Return => ({
	model: modifyFields(model, {
		route: () => next,
		room: () => Option.none(),
	}),
});

const putAway = (model: Model, next: AppRoute): Return => ({
	model: modifyFields(model, {
		route: () => next,
		room: () => Option.none(),
	}),
	commands: Option.isSome(model.room) ? [ForgetRoom()] : [],
});

export const route = (model: Model, next: AppRoute): Return =>
	AppRoute.match<Return>(next, {
		Room: ({ work }) =>
			Option.exists(model.room, (room) => room.work === work)
				? { model: modifyFields(model, { route: () => next }) }
				: openRoom(model, next, work),
		Shelf: () => putAway(model, next),
		Desk: () => putAway(model, next),
		NotFound: () => leaveRoom(model, next),
		Login: () => leaveRoom(model, next),
		Setup: () => leaveRoom(model, next),
		Invite: () => leaveRoom(model, next),
		Account: () => putAway(model, next),
	});

export const isAlone = (model: Model, work: string): boolean =>
	Option.exists(model.shelf, ({ works }) => {
		const entry = works[work];

		return (
			entry !== undefined && editionToCopy((kind) => entry[kind]) !== undefined
		);
	});

export const copyFailureOf = (
	model: Model,
	work: string
): Option.Option<string> =>
	Option.flatMap(model.shelf, ({ copies, syncs }) => {
		const made = isAlone(model, work) ? copies[work] : syncs[work];

		return made?.state === "failed" ? Option.some(made.note) : Option.none();
	});

const isPressing = (model: Model, work: string): boolean =>
	Option.exists(model.shelf, ({ syncs, copies }) =>
		isAlone(model, work)
			? copies[work]?.state === "copying"
			: syncs[work]?.state === "syncing"
	);

export const unmade = (model: Model, work: string): Return =>
	withRoom(model, work, (room) => [
		{
			...room,
			book: Book.Unmade({
				phase: isPressing(model, work) ? "aligning" : "idle",
			}),
		},
		[],
	]);

const toMessage = (result: typeof Prosody.Message.Type) =>
	Message.ReceivedResult({ result });

export const remake = (model: Model): Return =>
	Option.match(model.room, {
		onNone: () => ({ model }),
		onSome: (room) => {
			const allocation = DomainFoldkit.next(model.commandIds);

			const args = {
				target: WorkId.make(room.work),
				input: {},
				commandId: allocation.commandId,
			};

			return {
				model: modifyFields(model, {
					commandIds: () => allocation.commandIds,
					room: () =>
						Option.some({
							...awake(withoutPanels(room)),
							book: Book.Unmade({ phase: "asked" }),
							isPlaying: false,
						}),
				}),
				commands: [
					isAlone(model, room.work)
						? Command.mapMessage(Prosody.RemakeCopy(args), toMessage)
						: Command.mapMessage(Prosody.RealignNarration(args), toMessage),
				],
			};
		},
	});

export const answeredRemake = (
	model: Model,
	phase: "idle" | "aligning"
): Return =>
	inRoom(model, (room) => [
		Book.guards.Unmade(room.book)
			? { ...room, book: Book.Unmade({ phase }) }
			: room,
		[],
	]);

export const realigned = (model: Model): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Unmade: ({ phase }) => {
				const isBusy = isPressing(model, room.work);

				if (phase !== "aligning" && isBusy) {
					return [{ ...room, book: Book.Unmade({ phase: "aligning" }) }, []];
				}

				if (phase === "aligning" && !isBusy) {
					return [
						{
							...roomOf(room.work, room.isKeptHere, room.rate),
							hasOpened: room.hasOpened,
						},
						[OpenCopy({ work: room.work })],
					];
				}

				return [room, []];
			},
			Opening: () => [room, []],
			Open: () => [room, []],
			Failed: () => [room, []],
		})
	);
