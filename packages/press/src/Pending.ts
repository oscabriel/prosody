import {
	PrepareImportRequest,
	ReclaimImportRequest,
} from "@prosody/domain/Import/Importer.external";
import { ShelveRequest } from "@prosody/domain/Library/Stacks.external";
import { AlignRequest } from "@prosody/domain/Narration/Aligner.external";
import { CopyRequest } from "@prosody/domain/Reading/Copier.external";
import {
	Context,
	Effect,
	FileSystem,
	HashSet,
	Layer,
	Path,
	Queue,
	Ref,
	Schema,
} from "effect";
import type { PlatformError } from "effect";

import { COPIES } from "./ReadingCopies.ts";

const PressRequest = Schema.Union([
	AlignRequest,
	CopyRequest,
	ShelveRequest,
	PrepareImportRequest,
	ReclaimImportRequest,
]);

type PressRequest = typeof PressRequest.Type;

export const isCopy = Schema.is(CopyRequest);

const isShelve = Schema.is(ShelveRequest);

export const isPrepareImport = Schema.is(PrepareImportRequest);

export const isReclaimImport = Schema.is(ReclaimImportRequest);

export const nameOf = (request: PressRequest) => {
	if (isPrepareImport(request)) {
		return `${request.importId.replace(":", "_")}.${request.attempt}.import.json`;
	}

	if (isReclaimImport(request)) {
		return `${request.importId.replace(":", "_")}.reclaim.json`;
	}

	if (isShelve(request)) {
		return `${request.grab}.shelve.json`;
	}

	return isCopy(request)
		? `${request.work}.${request.attempt}.copy.json`
		: `${request.work}.${request.attempt}.json`;
};

const inOrder = new Intl.Collator("en", { numeric: true }).compare;

const decodeRequest = Schema.decodeUnknownEffect(
	Schema.fromJsonString(PressRequest)
);

const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(PressRequest));

export const PendingFolder = Context.Reference<string>(
	"@prosody/press/PendingFolder",
	{ defaultValue: () => `${COPIES}/.pending` }
);

export class Pending extends Context.Service<
	Pending,
	{
		readonly preparing: Queue.Queue<AlignRequest>;
		readonly waiting: Queue.Queue<AlignRequest | CopyRequest>;
		readonly shelving: Queue.Queue<ShelveRequest>;
		readonly importing: Queue.Queue<
			PrepareImportRequest | ReclaimImportRequest
		>;
		readonly enqueue: (
			request: PressRequest
		) => Effect.Effect<void, PlatformError.PlatformError | Schema.SchemaError>;
		readonly prepareNext: <A, E, R>(
			prepare: (request: AlignRequest) => Effect.Effect<A, E, R>
		) => Effect.Effect<void, never, R>;
		readonly resume: Effect.Effect<void, PlatformError.PlatformError>;
		readonly done: (
			request: PressRequest
		) => Effect.Effect<void, PlatformError.PlatformError>;
	}
>()("@prosody/press/Pending", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const folder = yield* PendingFolder;
		const preparing = yield* Queue.unbounded<AlignRequest>();
		const waiting = yield* Queue.unbounded<AlignRequest | CopyRequest>();
		const shelving = yield* Queue.unbounded<ShelveRequest>();

		const importing = yield* Queue.unbounded<
			PrepareImportRequest | ReclaimImportRequest
		>();

		const asked = yield* Ref.make(HashSet.empty<string>());

		const queued = (request: PressRequest) => {
			if (isPrepareImport(request) || isReclaimImport(request)) {
				return Queue.offer(importing, request);
			}

			if (isShelve(request)) {
				return Queue.offer(shelving, request);
			}

			return isCopy(request)
				? Queue.offer(waiting, request)
				: Queue.offer(preparing, request);
		};

		const enqueue = Effect.fn("Pending.enqueue")(function* (
			request: PressRequest
		) {
			const key = nameOf(request);

			const isNew = yield* Ref.modify(asked, (seen) =>
				HashSet.has(seen, key) ? [false, seen] : [true, HashSet.add(seen, key)]
			);

			if (isNew) {
				yield* fs.makeDirectory(folder, { recursive: true });
				yield* fs.writeFileString(
					path.join(folder, key),
					yield* encodeRequest(request)
				);
				yield* queued(request);
			}
		});

		const prepareNext = Effect.fn("Pending.prepareNext")(function* <A, E, R>(
			prepare: (request: AlignRequest) => Effect.Effect<A, E, R>
		) {
			const request = yield* Queue.take(preparing);

			yield* prepare(request).pipe(Effect.catchCause(Effect.logWarning));
			yield* Queue.offer(waiting, request);
		});

		const resumeFile = Effect.fn("Pending.resumeFile")(function* (
			name: string
		) {
			const request = yield* decodeRequest(
				yield* fs.readFileString(path.join(folder, name))
			);

			yield* enqueue(request);

			if (name !== nameOf(request)) {
				yield* fs.remove(path.join(folder, name), { force: true });
			}
		});

		const resume = Effect.gen(function* () {
			yield* fs.makeDirectory(folder, { recursive: true });

			for (const name of (yield* fs.readDirectory(folder)).toSorted(inOrder)) {
				yield* resumeFile(name).pipe(Effect.catchCause(Effect.logWarning));
			}
		}).pipe(Effect.withSpan("Pending.resume"));

		const done = Effect.fn("Pending.done")(function* (request: PressRequest) {
			const key = nameOf(request);

			yield* fs.remove(path.join(folder, key), { force: true });
			yield* Ref.update(asked, HashSet.remove(key));
		});

		return {
			preparing,
			waiting,
			shelving,
			importing,
			enqueue,
			prepareNext,
			resume,
			done,
		};
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
