import * as Domain from "@alchemy.run/domain";
import { Effect, Schema } from "effect";

import { asReader } from "../Session.middleware.ts";
import {
	ImportFormat,
	ImportId,
	ImportKind,
	ImportStatus,
	readerOfImport,
} from "./Import.id.ts";
import { ImportReady, RecordImport } from "./RecordImport.command.ts";
import {
	ImportFailed,
	RecordImportFailed,
} from "./RecordImportFailed.command.ts";
import {
	ImportRemoved,
	NotImported,
	RemoveImport,
} from "./RemoveImport.command.ts";
import {
	ImportAlreadyRemoved,
	ImportConflict,
	ImportStarted,
	SaveImport,
} from "./SaveImport.command.ts";

const State = Schema.Struct({
	status: ImportStatus,
	uploadId: Schema.NullOr(Schema.String),
	format: Schema.NullOr(ImportFormat),
	kind: Schema.NullOr(ImportKind),
	bytes: Schema.Int,
	digest: Schema.NullOr(Schema.String),
	revision: Schema.NullOr(Schema.String),
	sections: Schema.Int,
	sentences: Schema.Int,
	attempt: Schema.Int,
	error: Schema.NullOr(Schema.String),
	createdAt: Schema.NullOr(Schema.Int),
	updatedAt: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "PersonalImportState" });

const isImporting = (state: typeof State.Type, attempt: number): boolean =>
	state.status === "importing" && state.attempt === attempt;

export class PersonalImport extends Domain.Aggregate("PersonalImport", {
	id: ImportId,
	state: State,
	initial: {
		status: "none",
		uploadId: null,
		format: null,
		kind: null,
		bytes: 0,
		digest: null,
		revision: null,
		sections: 0,
		sentences: 0,
		attempt: 0,
		error: null,
		createdAt: null,
		updatedAt: null,
	},
	commands: [SaveImport, RecordImport, RecordImportFailed, RemoveImport],
	keyOf: (cmd) => cmd.importId,
	decide: {
		SaveImport: Effect.fn(function* (state, cmd, { id }) {
			const { device } = yield* asReader(readerOfImport(id));

			if (state.status === "removed") {
				return yield* new ImportAlreadyRemoved();
			}

			if (state.status !== "none") {
				if (state.uploadId === cmd.uploadId) {
					return [];
				}

				return yield* new ImportConflict();
			}

			return [
				new ImportStarted({
					uploadId: cmd.uploadId,
					format: cmd.format,
					kind: cmd.kind,
					bytes: cmd.bytes,
					digest: cmd.digest,
					attempt: state.attempt + 1,
					at: cmd.at,
					device,
				}),
			];
		}),
		RecordImport: (state, cmd) =>
			isImporting(state, cmd.attempt)
				? [
						new ImportReady({
							revision: cmd.revision,
							sections: cmd.sections,
							sentences: cmd.sentences,
							bytes: cmd.bytes,
							at: cmd.at,
						}),
					]
				: [],
		RecordImportFailed: (state, cmd) =>
			isImporting(state, cmd.attempt)
				? [new ImportFailed({ reason: cmd.reason, at: cmd.at })]
				: [],
		RemoveImport: Effect.fn(function* (state, cmd, { id }) {
			const { device } = yield* asReader(readerOfImport(id));

			if (state.status === "none") {
				return yield* new NotImported();
			}

			if (state.status === "removed") {
				return [];
			}

			return [new ImportRemoved({ at: cmd.at, device })];
		}),
	},
	evolve: {
		ImportStarted: (state, e) => ({
			...state,
			status: "importing" as const,
			uploadId: e.uploadId,
			format: e.format,
			kind: e.kind,
			bytes: e.bytes,
			digest: e.digest,
			attempt: e.attempt,
			error: null,
			createdAt: state.createdAt ?? e.at,
			updatedAt: e.at,
		}),
		ImportReady: (state, e) => ({
			...state,
			status: "ready" as const,
			revision: e.revision,
			sections: e.sections,
			sentences: e.sentences,
			bytes: e.bytes,
			error: null,
			updatedAt: e.at,
		}),
		ImportFailed: (state, e) => ({
			...state,
			status: "failed" as const,
			error: e.reason,
			updatedAt: e.at,
		}),
		ImportRemoved: (state, e) => ({
			...state,
			status: "removed" as const,
			error: null,
			updatedAt: e.at,
		}),
	},
}) {}
