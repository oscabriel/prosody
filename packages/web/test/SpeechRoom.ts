import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { SpeechVersion } from "@prosody/domain/Reading/Speech";
import type { SpeechStatus } from "@prosody/domain/Reading/Speech";
import { Option, Predicate } from "effect";
import type { Command } from "effect/ui";

import { hubShared } from "../src/Hub.ts";
import { HubRequest } from "../src/HubContract.ts";
import type { HubModel, HubShared } from "../src/HubContract.ts";
import { Book, Section } from "../src/Model.ts";
import { RoomMessage } from "../src/RoomContract.ts";
import type { Room } from "../src/RoomContract.ts";
import { speechSubscriptions, tendSpeech } from "../src/RoomSpeech.ts";
import { hubChanged, updateRoom } from "../src/RoomUpdate.ts";
import type { OpenText } from "../src/SpeechModel.ts";
import { andThen, isCommand, requestsIn } from "../src/Steps.ts";
import type { Commands, RoomCommand, Step } from "../src/Steps.ts";
import {
	audioContents,
	hubModelAs,
	openRoomFixture,
	routeAt,
} from "./Fixtures.ts";
import { adminAda } from "./Readers.ts";

export const ESSAY = WorkId.make("w-p0123456789ab");

export const FIRST = SpeechVersion.make("1111111111111111");

export const SECOND = SpeechVersion.make("2222222222222222");

export const at = (path: string, span: string) =>
	Sentence.make(`${path}#${span}`);

export const ONE = at("ch1.xhtml", "ps-1");

export const TWO = at("ch1.xhtml", "ps-2");

export const THREE = at("ch2.xhtml", "ps-1");

export const essay: Contents = audioContents({
	audio: null,
	synced: false,
	sections: [
		{ path: "ch1.xhtml", title: "One", sentences: 2 },
		{ path: "ch2.xhtml", title: "Two", sentences: 1 },
	],
});

export const spoken: Timeline = [
	{ sentence: ONE, state: "aligned", start: 0, end: 4 },
	{ sentence: TWO, state: "aligned", start: 4.5, end: 9 },
	{ sentence: THREE, state: "aligned", start: 10, end: 15 },
];

export const hubAt = (overrides: Partial<HubModel> = {}): HubShared =>
	hubShared(
		hubModelAs(adminAda, {
			route: routeAt(`/read/${ESSAY}`),
			...overrides,
		})
	);

export const online = hubAt();

export const offline = hubAt({ isOnline: false });

export const keptText = hubAt({
	copies: { [ESSAY]: { title: "Essay", author: "Ada", bytes: 10 } },
});

export const reading = (room: Partial<Room> = {}): Room =>
	openRoomFixture(ESSAY, {
		contents: essay,
		room: { knowsPlace: true, sentence: Option.some(ONE), ...room },
	});

export const stepIn = (
	hub: HubShared,
	room: Room,
	message: RoomMessage
): Step =>
	andThen(updateRoom(hub, room, message), (next) =>
		tendSpeech({ was: hub, hub, before: room }, next)
	);

export const hubStep = (was: HubShared, hub: HubShared, room: Room): Step =>
	andThen(hubChanged(was, hub, room), (next) =>
		tendSpeech({ was, hub, before: room }, next)
	);

export const namesOf = (orders: Commands): ReadonlyArray<string> =>
	orders.map((order) => (isCommand(order) ? order.name : order._tag));

type Issued = Exclude<RoomCommand, Command.Interrupt>;

const isIssued = (order: Commands[number]): order is Issued =>
	isCommand(order) && Predicate.hasProperty(order, "args");

export const commandNamed = (
	orders: Commands,
	name: string
): Issued | undefined =>
	orders.filter(isIssued).find((command) => command.name === name);

export const toastsIn = (orders: Commands) =>
	requestsIn(orders)
		.filter(HubRequest.guards.RequestedToast)
		.map(({ message }) => message);

export const announcedIn = (orders: Commands) =>
	requestsIn(orders)
		.filter(HubRequest.guards.RequestedAnnouncement)
		.map(({ text }) => text);

export const status = (change: Partial<SpeechStatus>): SpeechStatus => ({
	state: "none",
	done: 0,
	total: 0,
	version: null,
	reason: null,
	...change,
});

export const answer = (
	room: Room,
	change: Partial<SpeechStatus>,
	turn = room.speech.turn
): RoomMessage =>
	RoomMessage.ReceivedSpeech({ work: room.work, turn, status: status(change) });

export const textIn = (room: Room): OpenText => ({
	contents: Book.guards.Open(room.book) ? room.book.contents : essay,
	sections: Object.fromEntries(
		Object.entries(room.sections).flatMap(([path, section]) =>
			Section.guards.Fetched(section) ? [[path, section.html]] : []
		)
	),
});

export const press = (id: string) =>
	RoomMessage.PressedSentence({ id, at: 3000 });

export const checkedIn = (hub: HubShared, room: Room): Room =>
	stepIn(hub, room, RoomMessage.Seated())[0];

export const settledIn = (hub: HubShared, room: Room): Room => {
	const checking = checkedIn(hub, room);

	return stepIn(hub, checking, answer(checking, { state: "none" }))[0];
};

export const askedAt = (id: string, room = reading()): Room =>
	stepIn(online, settledIn(online, room), press(id))[0];

export const keysOf = (hub: HubShared, room: Room): ReadonlyArray<string> =>
	speechSubscriptions(hub, room).flatMap((subscription) =>
		subscription === false ? [] : [subscription.name]
	);
