import { Option } from "effect";

import { Book } from "./Model.ts";
import { isGoing } from "./Passages.ts";
import { Pause } from "./Player.ts";
import type { Room } from "./RoomContract.ts";
import { chapterOf, toast } from "./Steps.ts";
import type { Step } from "./Steps.ts";

const MINUTE = 60_000;

const NATURAL = 12;

export const SLEEP_CHOICES: ReadonlyArray<number> = [15, 30, 45, 60];

export const awake = (room: Room): Room => ({
	...room,
	sleepEndsAt: Option.none(),
	sleepEndOfChapter: false,
	sleepMinutes: Option.none(),
	sleepLeft: Option.none(),
});

const isSleepSet = (room: Room): boolean =>
	room.sleepEndOfChapter || Option.isSome(room.sleepMinutes);

const minutesLeft = (endsAt: number, now: number): number =>
	Math.max(1, Math.ceil((endsAt - now) / MINUTE));

export const sleepAfter = (room: Room, minutes: number): Room => ({
	...awake(room),
	sleepMinutes: Option.some(minutes),
	sleepLeft: Option.some(minutes),
});

export const sleepAtChapterEnd = (room: Room): Room => ({
	...awake(room),
	sleepEndOfChapter: true,
});

export const sleepTag = (room: Room): string => {
	if (room.sleepEndOfChapter) {
		return " · ☾ Ch.";
	}

	return Option.match(room.sleepLeft, {
		onNone: () => "",
		onSome: (left) => ` · ☾ ${left}m`,
	});
};

export const sleepLabel = (room: Room): string => {
	if (room.sleepEndOfChapter) {
		return "End ch.";
	}

	return Option.match(room.sleepLeft, {
		onNone: () => "Sleep",
		onSome: (left) => `${left}m`,
	});
};

export const fallAsleep = (room: Room): Step => {
	if (!isSleepSet(room)) {
		return [room, []];
	}

	const rested = awake(room);

	return isGoing(room)
		? [rested, [toast("Paused by the sleep timer"), Pause.make()]]
		: [rested, []];
};

export const sleepClocked = (room: Room, now: number): Step =>
	Option.match(room.sleepMinutes, {
		onNone: (): Step => [room, []],
		onSome: (minutes): Step => {
			const endsAt = Option.getOrElse(
				room.sleepEndsAt,
				() => now + minutes * MINUTE
			);

			return now >= endsAt
				? fallAsleep(room)
				: [
						{
							...room,
							sleepEndsAt: Option.some(endsAt),
							sleepLeft: Option.some(minutesLeft(endsAt, now)),
						},
						[],
					];
		},
	});

const chapterIn = (room: Room): number =>
	Book.match(room.book, {
		Open: ({ contents }) => chapterOf(room, contents),
		Opening: () => -1,
		Unmade: () => -1,
		Failed: () => -1,
	});

const playedOn = (before: Room, after: Room): boolean => {
	const advance = after.time - before.time;

	return (
		advance > 0 &&
		advance < NATURAL &&
		chapterIn(after) > chapterIn(before) &&
		chapterIn(before) >= 0
	);
};

export const sleptThrough = (was: Room, room: Room, at: number): Step => {
	const isOver = Option.exists(room.sleepEndsAt, (endsAt) => at >= endsAt);

	const isChapterOver =
		room.sleepEndOfChapter && was.isPlaying && playedOn(was, room);

	return isOver || isChapterOver ? fallAsleep(room) : [room, []];
};
