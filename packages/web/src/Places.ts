import { WorkId } from "@prosody/domain/Library/Work.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { readingOf } from "@prosody/domain/Reading/Reading.id";
import type { PlaceAt } from "@prosody/domain/Reading/Sentence";
import { Duration, Effect, Option, Schema, Stream } from "effect";
import { Command, Component } from "effect/ui";

import { doing, stay } from "./Connection.ts";
import type { HubCommand, HubNext } from "./Connection.ts";
import { HubMessage } from "./HubContract.ts";
import type { HubModel } from "./HubContract.ts";
import { Places } from "./Model.ts";
import type { DevicePlace } from "./Model.ts";
import { KeepPlace, next as nextIds } from "./Prosody.ts";
import { placesReaderIn } from "./Readers.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";

const KEEP_EVERY = 15_000;

const PLACE_WAIT = Duration.seconds(3);

export interface PlacesHeld {
	readonly places: Places;
}

export const placesStoreOf = (reader: ReaderId): string =>
	`prosody:places:${reader}`;

const PlacesJson = Schema.fromJsonString(Places);

export const savedPlaces = (reader: Option.Option<ReaderId>) =>
	Effect.sync(() =>
		Option.match(reader, {
			onNone: (): Places => ({}),
			onSome: (owner) =>
				Option.getOrElse(
					Schema.decodeOption(PlacesJson)(
						localStorage.getItem(placesStoreOf(owner)) ?? "{}"
					),
					(): Places => ({})
				),
		})
	);

export const SavePlaces = Command.make(
	"SavePlaces",
	{ args: { reader: ReaderId, places: Places } },
	({ reader, places }) =>
		Effect.sync(() => {
			const json = Schema.encodeOption(PlacesJson)(places);

			if (Option.isSome(json)) {
				localStorage.setItem(placesStoreOf(reader), json.value);
			}

			return Component.noop;
		})
);

export const LoadPlaces = Command.make(
	"LoadPlaces",
	{ args: { reader: ReaderId } },
	({ reader }) =>
		Effect.map(savedPlaces(Option.some(reader)), (places) =>
			HubMessage.LoadedPlaces({ reader, places })
		)
);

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

const send = (
	reader: ReaderId,
	work: WorkId,
	commandId: string,
	place: PlaceAt
): HubCommand =>
	KeepPlace.make({
		input: { reading: readingOf(reader, work), ...place },
		commandId,
	}).pipe(Command.map((outcome) => HubMessage.ReceivedKeepPlace({ outcome })));

const isWorkId = Schema.is(WorkId);

export const sendWaiting = (model: HubModel): ReadonlyArray<HubCommand> =>
	Option.match(placesReaderIn(model), {
		onNone: () => [],
		onSome: (reader) =>
			Object.entries(model.places).flatMap(([work, place]) =>
				place.commandId === null || !isWorkId(work)
					? []
					: [send(reader, work, place.commandId, placeAtOf(place))]
			),
	});

const withPlaces = (model: HubModel, places: Places): HubNext =>
	doing(
		{ ...model, places },
		...Option.match(model.placesReader, {
			onNone: (): ReadonlyArray<HubCommand> => [],
			onSome: (reader) => [SavePlaces.make({ reader, places })],
		})
	);

export const keepIn = (
	model: HubModel,
	work: WorkId,
	place: PlaceAt
): HubNext => {
	const allocation = nextIds(model.commandIds);

	const saved = withPlaces(
		{ ...model, commandIds: allocation.commandIds },
		{
			...model.places,
			[work]: { ...place, commandId: allocation.commandId },
		}
	);

	const sends = Option.match(
		Option.filter(placesReaderIn(model), () => model.isOnline),
		{
			onNone: (): ReadonlyArray<HubCommand> => [],
			onSome: (reader) => [send(reader, work, allocation.commandId, place)],
		}
	);

	return { model: saved.model, commands: [...saved.commands, ...sends] };
};

export const isDue = (room: Room, at: number): boolean =>
	room.isPlaying &&
	room.knowsPlace &&
	Option.match(room.kept, {
		onNone: () => true,
		onSome: (kept) => at - kept.at >= KEEP_EVERY,
	});

export const answered = (model: HubModel, commandId: string): HubNext => {
	const found = Object.entries(model.places).find(
		([, place]) => place.commandId === commandId
	);

	if (found === undefined) {
		return stay(model);
	}

	const [work, place] = found;

	return withPlaces(model, {
		...model.places,
		[work]: { ...place, commandId: null },
	});
};

export const waitForPlace = (work: WorkId): Stream.Stream<RoomMessage> =>
	Stream.fromEffect(
		Effect.sleep(PLACE_WAIT).pipe(
			Effect.as(RoomMessage.WaitedForPlace({ work }))
		)
	);

export const placeOn = (
	held: PlacesHeld,
	work: string
): Option.Option<PlaceAt> =>
	Option.map(Option.fromUndefinedOr(held.places[work]), placeAtOf);

export const learnPlace = (
	model: HubModel,
	work: string,
	place: PlaceAt
): HubNext => {
	const own = model.places[work];

	if (own !== undefined && own.at >= place.at) {
		return stay(model);
	}

	return withPlaces(model, {
		...model.places,
		[work]: {
			sentence: place.sentence,
			time: place.time,
			page: place.page,
			progress: place.progress,
			at: place.at,
			commandId: null,
		},
	});
};
