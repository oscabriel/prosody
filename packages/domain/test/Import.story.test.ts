import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import { Downloads } from "../src/Acquisition/Downloads.external.ts";
import { Indexer } from "../src/Acquisition/Indexer.external.ts";
import { Wanted } from "../src/Acquisition/Wanted.view.ts";
import { Actor } from "../src/Actor.context.ts";
import {
	ImportId,
	importOf,
	isPersonalWork,
	PersonalWorkId,
	readerOfImport,
	readingOfImport,
	workIdOfPersonal,
	workOfImport,
} from "../src/Import/Import.id.ts";
import { Importer } from "../src/Import/Importer.external.ts";
import { Imports } from "../src/Import/Imports.view.ts";
import { PersonalImport } from "../src/Import/PersonalImport.aggregate.ts";
import {
	ImportReady,
	RecordImport,
} from "../src/Import/RecordImport.command.ts";
import {
	ImportFailed,
	RecordImportFailed,
} from "../src/Import/RecordImportFailed.command.ts";
import {
	ImportRemoved,
	NotImported,
	RemoveImport,
} from "../src/Import/RemoveImport.command.ts";
import {
	ImportAlreadyRemoved,
	ImportConflict,
	ImportStarted,
	SaveImport,
} from "../src/Import/SaveImport.command.ts";
import { Metadata } from "../src/Library/Metadata.external.ts";
import { SHELF, Shelf } from "../src/Library/Shelf.view.ts";
import { Stacks } from "../src/Library/Stacks.external.ts";
import { WorkId } from "../src/Library/Work.id.ts";
import { Aligner } from "../src/Narration/Aligner.external.ts";
import { PressApi } from "../src/PressApi.api.ts";
import { Prosody, ProsodyHandlers } from "../src/Prosody.model.ts";
import { ReaderId } from "../src/Reader.id.ts";
import type { Role } from "../src/Reader.id.ts";
import { ReaderApi } from "../src/ReaderApi.api.ts";
import { ReadingCleared } from "../src/Reading/ClearReading.command.ts";
import { Copier } from "../src/Reading/Copier.external.ts";
import {
	KeepPlace,
	PlaceKept,
	StalePlace,
} from "../src/Reading/KeepPlace.command.ts";
import { Nightstand } from "../src/Reading/Nightstand.view.ts";
import { BookOpened } from "../src/Reading/OpenBook.command.ts";
import { Place } from "../src/Reading/Place.view.ts";
import { Reading } from "../src/Reading/Reading.aggregate.ts";
import { Sentence } from "../src/Reading/Sentence.ts";
import { Forbidden } from "../src/Session.middleware.ts";

const { call, given, provide, rejected, succeed, then, view, when } = Story;

const story = Story.make(Prosody, {
	layer: ProsodyHandlers,
	stub: [Indexer, Downloads, Metadata, Stacks, Aligner, Copier, Importer],
});

const alice = ReaderId.make("u-alice");

const bob = ReaderId.make("u-bob");

const essayWork = PersonalWorkId.make("w-p0123456789ab");

const otherWork = PersonalWorkId.make("w-pfedcba987654");

const aliceEssay = PersonalImport.ref(importOf(alice, essayWork));

const bobEssay = PersonalImport.ref(importOf(bob, otherWork));

const aliceReading = Reading.ref(readingOfImport(aliceEssay.id));

const as = (reader: ReaderId, device: string, role: Role = "reader") =>
	provide(Actor, { reader, role, device });

const saveInput = (
	importId: ImportId,
	uploadId = "up-1",
	at = 1000
): ConstructorParameters<typeof SaveImport>[0] => ({
	importId,
	uploadId,
	format: "markdown",
	kind: "article",
	bytes: 2048,
	digest: "sha256:abcdef0123456789",
	at,
});

describe("personal import identities", () => {
	it("fit WorkId and ReadingId while staying disjoint from shared library works", () => {
		const id = importOf(alice, essayWork);

		assert.strictEqual(id, "u-alice:w-p0123456789ab");
		assert.strictEqual(readerOfImport(id), alice);
		assert.strictEqual(workOfImport(id), essayWork);
		assert.isTrue(Schema.is(WorkId)(workIdOfPersonal(essayWork)));
		assert.isTrue(isPersonalWork(essayWork));
		assert.isFalse(isPersonalWork("w-0123456789ab"));
		assert.isFalse(Schema.is(PersonalWorkId)("w-0123456789ab"));
		assert.isFalse(Schema.is(ImportId)("u-alice:w-0123456789ab"));
	});
});

describe("saving and preparing a personal import", () => {
	it.effect(
		"records lifecycle facts, dispatches preparation and stays off the shared shelf and desk",
		() =>
			story(
				as(alice, "iphone"),
				when(new SaveImport(saveInput(aliceEssay.id))),
				then(
					aliceEssay,
					new ImportStarted({
						uploadId: "up-1",
						format: "markdown",
						kind: "article",
						bytes: 2048,
						digest: "sha256:abcdef0123456789",
						attempt: 1,
						at: 1000,
						device: "iphone",
					})
				),
				call(Importer.prepare, {
					importId: aliceEssay.id,
					reader: alice,
					work: essayWork,
					uploadId: "up-1",
					format: "markdown",
					kind: "article",
					attempt: 1,
					bytes: 2048,
					digest: "sha256:abcdef0123456789",
				}),
				succeed(Importer.prepare, undefined),
				view(Imports, alice, {
					items: {
						[essayWork]: {
							work: essayWork,
							format: "markdown",
							kind: "article",
							status: "importing",
							revision: null,
							sections: 0,
							sentences: 0,
							bytes: 2048,
							error: null,
							createdAt: 1000,
							updatedAt: 1000,
						},
					},
				}),
				view(Shelf, SHELF, Story.none),
				view(Wanted, SHELF, Story.none),
				view(Nightstand, alice, Story.none)
			)
	);

	it.effect(
		"is idempotent for the same upload and rejects a conflicting upload on the same id",
		() =>
			story(
				as(alice, "iphone"),
				when(new SaveImport(saveInput(aliceEssay.id, "up-1", 1000))),
				then(
					aliceEssay,
					new ImportStarted({
						uploadId: "up-1",
						format: "markdown",
						kind: "article",
						bytes: 2048,
						digest: "sha256:abcdef0123456789",
						attempt: 1,
						at: 1000,
						device: "iphone",
					})
				),
				call(Importer.prepare, {
					importId: aliceEssay.id,
					reader: alice,
					work: essayWork,
					uploadId: "up-1",
					format: "markdown",
					kind: "article",
					attempt: 1,
					bytes: 2048,
					digest: "sha256:abcdef0123456789",
				}),
				succeed(Importer.prepare, undefined),
				when(new SaveImport(saveInput(aliceEssay.id, "up-1", 1500))),
				then(aliceEssay),
				when(new SaveImport(saveInput(aliceEssay.id, "up-other", 1600))),
				rejected(new ImportConflict())
			)
	);

	it.effect("marks an import ready or failed only for the active attempt", () =>
		story(
			given(
				aliceEssay,
				new ImportStarted({
					uploadId: "up-1",
					format: "markdown",
					kind: "article",
					bytes: 2048,
					digest: "sha256:abcdef0123456789",
					attempt: 1,
					at: 1000,
					device: "iphone",
				})
			),
			when(
				new RecordImport({
					importId: aliceEssay.id,
					attempt: 99,
					revision: "rev-stale",
					sections: 1,
					sentences: 5,
					bytes: 3000,
					at: 1500,
				})
			),
			then(aliceEssay),
			when(
				new RecordImport({
					importId: aliceEssay.id,
					attempt: 1,
					revision: "rev-1",
					sections: 1,
					sentences: 18,
					bytes: 4096,
					at: 2000,
				})
			),
			then(
				aliceEssay,
				new ImportReady({
					revision: "rev-1",
					sections: 1,
					sentences: 18,
					bytes: 4096,
					at: 2000,
				})
			),
			view(Imports, alice, {
				items: {
					[essayWork]: {
						work: essayWork,
						format: "markdown",
						kind: "article",
						status: "ready",
						revision: "rev-1",
						sections: 1,
						sentences: 18,
						bytes: 4096,
						error: null,
						createdAt: 1000,
						updatedAt: 2000,
					},
				},
			}),
			when(
				new RecordImportFailed({
					importId: aliceEssay.id,
					attempt: 1,
					reason: "late failure",
					at: 2500,
				})
			),
			then(aliceEssay)
		)
	);

	it.effect("records a failure reason when preparation fails", () =>
		story(
			given(
				aliceEssay,
				new ImportStarted({
					uploadId: "up-1",
					format: "text",
					kind: "note",
					bytes: 64,
					digest: "sha256:0001",
					attempt: 1,
					at: 1000,
					device: "iphone",
				})
			),
			when(
				new RecordImportFailed({
					importId: aliceEssay.id,
					attempt: 1,
					reason: "its text has no sentences to read",
					at: 1200,
				})
			),
			then(
				aliceEssay,
				new ImportFailed({
					reason: "its text has no sentences to read",
					at: 1200,
				})
			),
			view(Imports, alice, {
				items: {
					[essayWork]: {
						work: essayWork,
						format: "text",
						kind: "note",
						status: "failed",
						revision: null,
						sections: 0,
						sentences: 0,
						bytes: 64,
						error: "its text has no sentences to read",
						createdAt: 1000,
						updatedAt: 1200,
					},
				},
			})
		)
	);
});

describe("removing a personal import", () => {
	it.effect(
		"hides the entry, clears place and nightstand, reclaims files and rejects stale writes",
		() =>
			story(
				as(alice, "iphone"),
				given(
					aliceEssay,
					new ImportStarted({
						uploadId: "up-1",
						format: "markdown",
						kind: "article",
						bytes: 2048,
						digest: "sha256:abcdef0123456789",
						attempt: 1,
						at: 1000,
						device: "iphone",
					}),
					new ImportReady({
						revision: "rev-1",
						sections: 1,
						sentences: 18,
						bytes: 4096,
						at: 1100,
					})
				),
				given(
					aliceReading,
					new BookOpened({ at: 1500, device: "iphone" }),
					new PlaceKept({
						sentence: Sentence.make("section-1.xhtml#ps-5"),
						time: null,
						page: null,
						progress: 0.3,
						at: 1600,
						device: "iphone",
					})
				),
				when(new RemoveImport({ importId: aliceEssay.id, at: 3000 })),
				then(aliceEssay, new ImportRemoved({ at: 3000, device: "iphone" })),
				then(aliceReading, new ReadingCleared({ at: 3000 })),
				call(Importer.reclaim, {
					importId: aliceEssay.id,
					reader: alice,
					work: essayWork,
					uploadId: "up-1",
				}),
				succeed(Importer.reclaim, undefined),
				view(Imports, alice, { items: {} }),
				view(Place, aliceReading, { place: null }),
				view(Nightstand, alice, { works: {} }),
				when(new RemoveImport({ importId: aliceEssay.id, at: 3100 })),
				then(aliceEssay),
				when(new SaveImport(saveInput(aliceEssay.id, "up-1", 3200))),
				rejected(new ImportAlreadyRemoved()),
				when(
					new KeepPlace({
						reading: aliceReading.id,
						sentence: Sentence.make("section-1.xhtml#ps-6"),
						time: null,
						page: null,
						progress: 0.4,
						at: 2900,
					})
				),
				rejected(new StalePlace({ keptAt: 3000 })),
				when(
					new RecordImport({
						importId: aliceEssay.id,
						attempt: 1,
						revision: "rev-late",
						sections: 1,
						sentences: 18,
						bytes: 4096,
						at: 3500,
					})
				),
				then(aliceEssay)
			)
	);

	it.effect("rejects removing an import that does not exist", () =>
		story(
			as(alice, "iphone"),
			when(new RemoveImport({ importId: aliceEssay.id, at: 1000 })),
			rejected(new NotImported())
		)
	);
});

describe("two-reader isolation on personal imports", () => {
	it.effect("keeps each reader's imports separate", () =>
		story(
			as(alice, "iphone"),
			when(new SaveImport(saveInput(aliceEssay.id, "up-alice", 1000))),
			then(
				aliceEssay,
				new ImportStarted({
					uploadId: "up-alice",
					format: "markdown",
					kind: "article",
					bytes: 2048,
					digest: "sha256:abcdef0123456789",
					attempt: 1,
					at: 1000,
					device: "iphone",
				})
			),
			call(Importer.prepare, {
				importId: aliceEssay.id,
				reader: alice,
				work: essayWork,
				uploadId: "up-alice",
				format: "markdown",
				kind: "article",
				attempt: 1,
				bytes: 2048,
				digest: "sha256:abcdef0123456789",
			}),
			succeed(Importer.prepare, undefined),
			as(bob, "pixel"),
			when(new SaveImport(saveInput(bobEssay.id, "up-bob", 2000))),
			then(
				bobEssay,
				new ImportStarted({
					uploadId: "up-bob",
					format: "markdown",
					kind: "article",
					bytes: 2048,
					digest: "sha256:abcdef0123456789",
					attempt: 1,
					at: 2000,
					device: "pixel",
				})
			),
			call(Importer.prepare, {
				importId: bobEssay.id,
				reader: bob,
				work: otherWork,
				uploadId: "up-bob",
				format: "markdown",
				kind: "article",
				attempt: 1,
				bytes: 2048,
				digest: "sha256:abcdef0123456789",
			}),
			succeed(Importer.prepare, undefined),
			view(Imports, alice, {
				items: {
					[essayWork]: {
						work: essayWork,
						format: "markdown",
						kind: "article",
						status: "importing",
						revision: null,
						sections: 0,
						sentences: 0,
						bytes: 2048,
						error: null,
						createdAt: 1000,
						updatedAt: 1000,
					},
				},
			}),
			view(Imports, bob, {
				items: {
					[otherWork]: {
						work: otherWork,
						format: "markdown",
						kind: "article",
						status: "importing",
						revision: null,
						sections: 0,
						sentences: 0,
						bytes: 2048,
						error: null,
						createdAt: 2000,
						updatedAt: 2000,
					},
				},
			})
		)
	);

	it.effect(
		"forbids another reader and even an admin from saving or removing Alice's import",
		() =>
			story(
				given(
					aliceEssay,
					new ImportStarted({
						uploadId: "up-1",
						format: "markdown",
						kind: "article",
						bytes: 2048,
						digest: "sha256:abcdef0123456789",
						attempt: 1,
						at: 1000,
						device: "iphone",
					})
				),
				as(bob, "pixel", "reader"),
				when(new SaveImport(saveInput(aliceEssay.id, "up-bob", 2000))),
				rejected(new Forbidden()),
				when(new RemoveImport({ importId: aliceEssay.id, at: 2000 })),
				rejected(new Forbidden()),
				as(bob, "laptop", "admin"),
				when(new SaveImport(saveInput(aliceEssay.id, "up-admin", 2500))),
				rejected(new Forbidden()),
				when(new RemoveImport({ importId: aliceEssay.id, at: 2500 })),
				rejected(new Forbidden())
			)
	);

	it("keeps reader and press commands on their respective APIs", () => {
		const reader = new Set<string>(ReaderApi.commands.map(({ tag }) => tag));
		const press = new Set<string>(PressApi.commands.map(({ tag }) => tag));

		const checked = [
			"SaveImport",
			"RemoveImport",
			"RecordImport",
			"RecordImportFailed",
			"ClearReading",
		];

		expect(checked.filter((name) => reader.has(name))).toStrictEqual([
			"SaveImport",
			"RemoveImport",
		]);
		expect(checked.filter((name) => press.has(name))).toStrictEqual([
			"RecordImport",
			"RecordImportFailed",
		]);
	});

	it("decodes old Reading snapshots without clearedAt", () => {
		const state = Schema.decodeSync(Reading.definition.state)({
			place: null,
			stage: "reading",
		});

		expect(state.clearedAt).toBeNull();
	});
});
