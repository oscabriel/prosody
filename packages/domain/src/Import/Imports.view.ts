import * as Domain from "@alchemy.run/domain";
import { Effect, Schema } from "effect";

import { ReaderId } from "../Reader.id.ts";
import { asReader, Forbidden, Session } from "../Session.middleware.ts";
import {
	ImportFormat,
	ImportKind,
	PersonalWorkId,
	readerOfImport,
	workOfImport,
} from "./Import.id.ts";
import { PersonalImport } from "./PersonalImport.aggregate.ts";

export const PersonalImportEntry = Schema.Struct({
	work: PersonalWorkId,
	format: ImportFormat,
	kind: ImportKind,
	status: Schema.Literals(["importing", "ready", "failed"]),
	revision: Schema.NullOr(Schema.String),
	sections: Schema.Int,
	sentences: Schema.Int,
	bytes: Schema.Int,
	error: Schema.NullOr(Schema.String),
	createdAt: Schema.Int,
	updatedAt: Schema.Int,
});

export type PersonalImportEntry = typeof PersonalImportEntry.Type;

const ImportList = Schema.Struct({
	items: Schema.Record(Schema.String, PersonalImportEntry),
});

export type ImportList = typeof ImportList.Type;

const without = (
	items: Readonly<Record<string, PersonalImportEntry>>,
	work: string
): Record<string, PersonalImportEntry> =>
	Object.fromEntries(Object.entries(items).filter(([key]) => key !== work));

export class Imports extends Domain.View("Imports", {
	from: [PersonalImport],
	key: ReaderId,
	middleware: [Session],
	rejects: [Forbidden],
	keyOf: { PersonalImport: ({ source }) => readerOfImport(source.id) },
	state: ImportList,
	initial: { items: {} },
	evolve: {
		ImportStarted: (list, e, { source }) => {
			const work = workOfImport(source.id);
			const existing = list.items[work];

			return {
				items: {
					...list.items,
					[work]: {
						work,
						format: e.format,
						kind: e.kind,
						status: "importing" as const,
						revision: existing?.revision ?? null,
						sections: existing?.sections ?? 0,
						sentences: existing?.sentences ?? 0,
						bytes: e.bytes,
						error: null,
						createdAt: existing?.createdAt ?? e.at,
						updatedAt: e.at,
					},
				},
			};
		},
		ImportReady: (list, e, { source }) => {
			const work = workOfImport(source.id);
			const existing = list.items[work];

			if (existing === undefined) {
				return list;
			}

			return {
				items: {
					...list.items,
					[work]: {
						...existing,
						status: "ready" as const,
						revision: e.revision,
						sections: e.sections,
						sentences: e.sentences,
						bytes: e.bytes,
						error: null,
						updatedAt: e.at,
					},
				},
			};
		},
		ImportFailed: (list, e, { source }) => {
			const work = workOfImport(source.id);
			const existing = list.items[work];

			if (existing === undefined) {
				return list;
			}

			return {
				items: {
					...list.items,
					[work]: {
						...existing,
						status: "failed" as const,
						error: e.reason,
						updatedAt: e.at,
					},
				},
			};
		},
		ImportRemoved: (list, _e, { source }) => ({
			items: without(list.items, workOfImport(source.id)),
		}),
	},
}) {}

export const judgeImports = Effect.fn(function* (
	request: Domain.Read.Request<ReaderId>
) {
	yield* asReader(request.key);
});

export const ImportsLive = Imports.toLayer(Effect.succeed(judgeImports));
