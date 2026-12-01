import { describe, expect, it } from "@effect/vitest";
import { OpenApi } from "effect/http-api";

import { ReaderHttp } from "../src/Http.ts";

const { paths } = OpenApi.fromApi(ReaderHttp.api);

const VIEWS = ["Shelf", "Nightstand", "Place", "Wanted"];

const COMMANDS = [
	"WantBook",
	"WithdrawWant",
	"SearchAgain",
	"CorrectTitle",
	"GrabRelease",
	"ResumeGrab",
	"AbandonGrab",
	"ReleasePayload",
	"RealignNarration",
	"RemakeCopy",
	"KeepPlace",
	"OpenBook",
	"FinishBook",
	"SetAside",
];

describe("the reader's HTTP API", () => {
	it("publishes a read of each view", () => {
		for (const view of VIEWS) {
			expect(paths[`/${view}/{key}`]?.get).toBeDefined();
		}
	});

	it("publishes a live watch of each view", () => {
		for (const view of VIEWS) {
			expect(paths[`/${view}/{key}/watch`]?.get).toBeDefined();
		}
	});

	it("publishes each command", () => {
		for (const command of COMMANDS) {
			expect(paths[`/${command}`]?.post).toBeDefined();
		}
	});
});
