import { describe, expect, it } from "@effect/vitest";
import { OpenApi } from "effect/http-api";

import { ReaderHttp } from "../src/Http.ts";

const { paths } = OpenApi.fromApi(ReaderHttp.api);

const VIEWS = ["Shelf", "Nightstand", "Place", "Wanted", "Imports"];

const COMMANDS = [
	"WantBook",
	"WithdrawWant",
	"SearchAgain",
	"CorrectTitle",
	"GrabRelease",
	"ResumeGrab",
	"AbandonGrab",
	"ReleasePayload",
	"WatchAuthor",
	"UnwatchAuthor",
	"DismissAuthorRelease",
	"RealignNarration",
	"RemakeCopy",
	"KeepPlace",
	"OpenBook",
	"FinishBook",
	"SetAside",
	"SaveImport",
	"RemoveImport",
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

	it("keeps what is for the press alone off the list", () => {
		const published = Object.keys(paths);

		for (const name of [
			"WatchedAuthors",
			"RecordAuthorReleases",
			"RecordImport",
			"RecordImportFailed",
			"ClearReading",
		]) {
			expect(published.filter((path) => path.includes(name))).toStrictEqual([]);
		}
	});

	it("publishes each command", () => {
		for (const command of COMMANDS) {
			expect(paths[`/${command}`]?.post).toBeDefined();
		}
	});
});
