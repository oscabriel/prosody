import { describe, expect, it } from "@effect/vitest";
import { Sentence } from "@prosody/domain/Reading/Sentence";
import { Option } from "effect";

import { hubUpdate } from "../src/Hub.ts";
import { HubMessage } from "../src/HubContract.ts";
import type { HubModel } from "../src/HubContract.ts";
import type { Places } from "../src/Model.ts";
import { answered, learnPlace, placeOn, sendWaiting } from "../src/Places.ts";
import { ALICE, CARL, hubModelAs } from "./Fixtures.ts";
import { BEA, adminAda } from "./Readers.ts";

interface Named {
	readonly name: string;
}

const at = (span: string) => Sentence.make(`OEBPS/ch1.xhtml#${span}`);

const place = (span: string, when: number) => ({
	sentence: at(span),
	time: null,
	page: null,
	progress: null,
	at: when,
});

const withPlaces = (places: Places, change: Partial<HubModel> = {}) =>
	hubModelAs(adminAda, { places, ...change });

const names = (commands: ReadonlyArray<Named>) =>
	commands.map((command) => command.name);

describe("your places on the device", () => {
	it("send every place still waiting, and only those", () => {
		const model = withPlaces({
			[CARL]: { ...place("ps-2", 2000), commandId: "s:1" },
			[ALICE]: { ...place("ps-9", 1000), commandId: null },
		});

		expect(names(sendWaiting(model))).toStrictEqual(["KeepPlace"]);
	});

	it("stop waiting once the model answers, and remember that", () => {
		const model = withPlaces({
			[CARL]: { ...place("ps-2", 2000), commandId: "s:1" },
		});

		const { model: next, commands } = answered(model, "s:1");

		expect(next.places[CARL]?.commandId).toBeNull();
		expect(names(commands)).toStrictEqual(["SavePlaces"]);
	});

	it("take a place heard from the model only when it is newer", () => {
		const model = withPlaces({
			[CARL]: { ...place("ps-2", 2000), commandId: "s:1" },
		});

		const older = learnPlace(model, CARL, place("ps-1", 1000));
		const newer = learnPlace(model, CARL, place("ps-7", 3000));

		expect(older.model.places[CARL]?.sentence).toStrictEqual(at("ps-2"));
		expect(older.commands).toStrictEqual([]);
		expect(newer.model.places[CARL]).toStrictEqual({
			...place("ps-7", 3000),
			commandId: null,
		});
	});

	it("keep a newer place heard in the open room on the device", () => {
		const { model, commands } = hubUpdate(
			withPlaces({}),
			HubMessage.LearnedPlace({ work: CARL, place: place("ps-7", 3000) }),
			[]
		);

		expect(model.places[CARL]).toStrictEqual({
			...place("ps-7", 3000),
			commandId: null,
		});
		expect(names(commands)).toStrictEqual(["SavePlaces"]);
	});

	it("save a kept place before sending it, under a new id from the hub's lane", () => {
		const { model, commands } = hubUpdate(
			withPlaces({}),
			HubMessage.KeptPlace({ work: CARL, place: place("ps-3", 4000) }),
			[]
		);

		expect(names(commands)).toStrictEqual(["SavePlaces", "KeepPlace"]);
		expect(model.places[CARL]?.commandId).toBe("s:0");
		expect(model.commandIds).toStrictEqual({ session: "s", sent: 1 });
		expect(placeOn(model, CARL)).toStrictEqual(
			Option.some(place("ps-3", 4000))
		);
	});

	it("keep a place offline without sending it, and send it once back", () => {
		const offline = hubUpdate(
			withPlaces({}, { isOnline: false }),
			HubMessage.KeptPlace({ work: CARL, place: place("ps-3", 4000) }),
			[]
		);

		expect(names(offline.commands)).toStrictEqual(["SavePlaces"]);
		expect(
			names(sendWaiting({ ...offline.model, isOnline: true }))
		).toStrictEqual(["KeepPlace"]);
	});

	it("send no kept place while the places are another reader's", () => {
		const { commands } = hubUpdate(
			withPlaces({}, { placesReader: Option.some(BEA) }),
			HubMessage.KeptPlace({ work: CARL, place: place("ps-3", 4000) }),
			[]
		);

		expect(names(commands)).toStrictEqual(["SavePlaces"]);
	});
});
