import { Audio, SAMPLE_RATE } from "@prosody/aligner/Audio";
import type { MarkedSentence } from "@prosody/aligner/MarkedSections";
import { validateTimelineEntries } from "@prosody/aligner/SpeechTimeline";
import { isSpeakable, sayable } from "@prosody/aligner/SpeechWords";
import { ReaderId } from "@prosody/domain/Reader.id";
import {
	SPEECH_AUDIO,
	SPEECH_PLAN,
	SPEECH_TIMELINE,
	speechFolder,
	speechMakingFolder,
	SpeechVersion,
	SpeechWorkId,
} from "@prosody/domain/Reading/Speech";
import type {
	SpeechMaking,
	SpeechRequest,
	SpeechStatus,
} from "@prosody/domain/Reading/Speech";
import {
	Clock,
	Context,
	Deferred,
	Effect,
	FileSystem,
	Layer,
	Option,
	Path,
	Queue,
	Ref,
	Schema,
	Semaphore,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { CpuTurns } from "./CpuTurns.ts";
import { PRIVATE_ROOT } from "./PersonalImports.ts";
import { CopiesFolder } from "./ReadingCopies.ts";
import { SpeechEngine, WHOLE } from "./SpeechEngine.ts";
import { madeOf } from "./SpeechPassages.ts";
import { SpeechText } from "./SpeechText.ts";

const RECORD = "speech.json";

const FILES = new Set([SPEECH_AUDIO, SPEECH_TIMELINE]);

const MAX_REASON = 240;

const SECONDS_APART = 3;

const GIB = 1024 * 1024 * 1024;

export interface SpeechBounds {
	readonly maxWorkBytes: number;
	readonly maxReaderBytes: number;
	readonly maxHostBytes: number;
	readonly maxWaiting: number;
	readonly maxStarts: number;
	readonly stallMs: number;
	readonly turnPassages: number;
	readonly listeningMs: number;
}

export const SpeechLimits = Context.Reference<SpeechBounds>(
	"@prosody/press/SpeechLimits",
	{
		defaultValue: () => ({
			maxWorkBytes: GIB,
			maxReaderBytes: 2 * GIB,
			maxHostBytes: 10 * GIB,
			maxWaiting: 3,
			maxStarts: 5,
			stallMs: 20 * 60 * 1000,
			turnPassages: 12,
			listeningMs: 2 * 60 * 1000,
		}),
	}
);

export class SpeechTextMissing extends Schema.TaggedError<SpeechTextMissing>()(
	"SpeechTextMissing",
	{}
) {}

export class Unspeakable extends Schema.TaggedError<Unspeakable>()(
	"Unspeakable",
	{ reason: Schema.String }
) {}

export class TooManyWaiting extends Schema.TaggedError<TooManyWaiting>()(
	"TooManyWaiting",
	{ limit: Schema.Int }
) {}

export class SpeechStorageFull extends Schema.TaggedError<SpeechStorageFull>()(
	"SpeechStorageFull",
	{ scope: Schema.Literals(["reader", "host"]) }
) {}

export class SpeechUnstored extends Schema.TaggedError<SpeechUnstored>()(
	"SpeechUnstored",
	{ reason: Schema.String }
) {}

export class SpeechUnmade extends Schema.TaggedError<SpeechUnmade>()(
	"SpeechUnmade",
	{ reason: Schema.String }
) {}

const Job = Schema.Struct({
	attempt: SpeechVersion,
	state: Schema.Literals(["queued", "failed"]),
	revision: Schema.NullOr(Schema.String),
	total: Schema.Int,
	starts: Schema.Int,
	done: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
	reason: Schema.NullOr(Schema.String),
	requestedAt: Schema.Int,
});

type Job = typeof Job.Type;

const Published = Schema.Struct({
	version: SpeechVersion,
	revision: Schema.String,
	stamp: Schema.String,
	sentences: Schema.Int,
	publishedAt: Schema.Int,
});

type Published = typeof Published.Type;

const SpeechRecord = Schema.Struct({
	job: Schema.NullOr(Job),
	published: Schema.NullOr(Published),
});

type SpeechRecord = typeof SpeechRecord.Type;

const RecordJson = Schema.fromJsonString(SpeechRecord);

const TimelineJson = Schema.fromJsonString(
	Schema.Array(
		Schema.Struct({
			sentence: Schema.String,
			state: Schema.Literals(["aligned", "unaligned"]),
			start: Schema.optionalKey(Schema.Finite),
			end: Schema.optionalKey(Schema.Finite),
		})
	)
);

interface Waiting extends SpeechRequest {
	readonly attempt: SpeechVersion;
}

interface Running extends Waiting {
	readonly done: number;
	readonly cancelled: Deferred.Deferred<true>;
}

interface Wanted {
	readonly sentence: string;
	readonly at: number;
}

const EMPTY: SpeechRecord = { job: null, published: null };

const NONE: SpeechStatus = {
	state: "none",
	done: 0,
	total: 0,
	version: null,
	reason: null,
};

const leaving =
	(attempt: SpeechVersion) =>
	<A>(held: ReadonlyMap<SpeechVersion, A>): ReadonlyMap<SpeechVersion, A> =>
		new Map([...held].filter(([each]) => each !== attempt));

const isSame = (one: SpeechRequest, other: SpeechRequest) =>
	one.reader === other.reader && one.work === other.work;

const jobStatus = (
	job: Job,
	running: Option.Option<Running>,
	making: Option.Option<SpeechMaking>
): SpeechStatus => {
	if (job.state === "failed") {
		return {
			state: "failed",
			done: 0,
			total: job.total,
			version: null,
			reason: job.reason,
		};
	}

	const current = Option.filter(
		running,
		({ attempt }) => attempt === job.attempt
	);

	const status: SpeechStatus = {
		state: Option.isSome(current) ? "running" : "queued",
		done: Math.min(
			Option.match(current, {
				onNone: () => job.done,
				onSome: ({ done }) => Math.max(done, job.done),
			}),
			job.total
		),
		total: job.total,
		version: null,
		reason: null,
	};

	return Option.match(making, {
		onNone: () => status,
		onSome: (held) => ({ ...status, making: held }),
	});
};

const statusOf = (
	record: SpeechRecord,
	running: Option.Option<Running>,
	making: Option.Option<SpeechMaking>
): SpeechStatus => {
	if (record.published !== null) {
		return {
			state: "ready",
			done: record.published.sentences,
			total: record.published.sentences,
			version: record.published.version,
			reason: null,
		};
	}

	return record.job === null ? NONE : jobStatus(record.job, running, making);
};

export type StartSpeechError =
	| SpeechTextMissing
	| Unspeakable
	| TooManyWaiting
	| SpeechStorageFull
	| SpeechUnstored;

export class GeneratedSpeech extends Context.Service<
	GeneratedSpeech,
	{
		readonly status: (
			request: SpeechRequest
		) => Effect.Effect<SpeechStatus, SpeechUnstored>;
		readonly start: (
			request: SpeechRequest
		) => Effect.Effect<SpeechStatus, StartSpeechError>;
		readonly want: (
			request: SpeechRequest,
			sentence: string
		) => Effect.Effect<void, SpeechUnstored>;
		readonly remove: (
			request: SpeechRequest
		) => Effect.Effect<SpeechStatus, SpeechUnstored>;
		readonly removeReader: (
			reader: ReaderId
		) => Effect.Effect<void, SpeechUnstored>;
		readonly resume: Effect.Effect<void, SpeechUnstored>;
		readonly runNext: Effect.Effect<void>;
	}
>()("@prosody/press/GeneratedSpeech", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const random = yield* SecureRandom.SecureRandom;
		const copies = yield* CopiesFolder;
		const limits = yield* SpeechLimits;
		const texts = yield* SpeechText;
		const engine = yield* SpeechEngine;
		const audio = yield* Audio;
		const turns = yield* CpuTurns;

		const waiting = yield* Queue.unbounded<Waiting>();
		const running = yield* Ref.make(Option.none<Running>());

		const asked = yield* Ref.make<ReadonlyMap<SpeechVersion, ReaderId>>(
			new Map()
		);

		const wants = yield* Ref.make<ReadonlyMap<SpeechVersion, Wanted>>(
			new Map()
		);

		const removed = (reader: ReaderId) =>
			path.join(copies, PRIVATE_ROOT, "removed", reader);

		const turn = yield* Semaphore.make(1);

		const root = path.join(copies, PRIVATE_ROOT, "speech");
		const making = path.join(root, ".making");

		const stagingOf = (attempt: SpeechVersion) =>
			path.join(copies, speechMakingFolder(attempt));

		const folderOf = ({ reader, work }: SpeechRequest) =>
			path.join(copies, speechFolder(reader, work));

		const unstored = Effect.mapError(
			(failed: { readonly message: string }) =>
				new SpeechUnstored({ reason: failed.message })
		);

		const namesIn = (folder: string) =>
			fs
				.readDirectory(folder)
				.pipe(Effect.orElseSucceed((): Array<string> => []));

		const discard = (target: string) =>
			fs.remove(target, { recursive: true, force: true });

		const bytesIn = (folder: string): Effect.Effect<number> =>
			Effect.gen(function* () {
				let total = 0;

				for (const name of yield* namesIn(folder)) {
					const target = path.join(folder, name);
					const info = yield* fs.stat(target).pipe(Effect.option);

					if (Option.isSome(info)) {
						total +=
							info.value.type === "Directory"
								? yield* bytesIn(target)
								: Number(info.value.size);
					}
				}

				return total;
			});

		const load = Effect.fnUntraced(function* (request: SpeechRequest) {
			const file = path.join(folderOf(request), RECORD);

			if (!(yield* fs.exists(file))) {
				return EMPTY;
			}

			return yield* Schema.decodeEffect(RecordJson)(
				yield* fs.readFileString(file)
			);
		}, unstored);

		const save = Effect.fnUntraced(function* (
			request: SpeechRequest,
			record: SpeechRecord
		) {
			const folder = folderOf(request);
			const draft = path.join(folder, `.${RECORD}.tmp`);

			yield* fs.makeDirectory(folder, { recursive: true });
			yield* fs.writeFileString(
				draft,
				yield* Schema.encodeEffect(RecordJson)(record)
			);
			yield* fs.rename(draft, path.join(folder, RECORD));
		}, unstored);

		const forget = (attempt: SpeechVersion) =>
			Effect.andThen(
				Ref.update(asked, leaving(attempt)),
				Ref.update(wants, leaving(attempt))
			);

		const isFilled = Effect.fnUntraced(function* (file: string) {
			if (!(yield* fs.exists(file))) {
				return false;
			}

			const { size, type } = yield* fs.stat(file);

			return type === "File" && Number(size) > 0;
		});

		const hasFiles = (folder: string) =>
			Effect.map(
				Effect.forEach(
					[...FILES],
					(name) => isFilled(path.join(folder, name)),
					{ concurrency: 1 }
				),
				(filled) => filled.every(Boolean)
			);

		const isCurrent = Effect.fnUntraced(function* (
			request: SpeechRequest,
			{ stamp, version }: Published
		) {
			return (
				Option.contains(yield* texts.stamp(request), stamp) &&
				(yield* hasFiles(path.join(folderOf(request), version)))
			);
		}, unstored);

		const withdraw = Effect.fnUntraced(function* (
			request: SpeechRequest,
			version: SpeechVersion
		) {
			yield* save(request, EMPTY);
			yield* discard(path.join(folderOf(request), version)).pipe(unstored);

			return EMPTY;
		});

		const verified = Effect.fnUntraced(function* (
			request: SpeechRequest,
			record: SpeechRecord
		) {
			const { published } = record;

			if (published === null) {
				return record;
			}

			const { version } = published;

			if (
				!(yield* hasFiles(path.join(folderOf(request), version)).pipe(unstored))
			) {
				return yield* withdraw(request, version);
			}

			if (Option.contains(yield* texts.stamp(request), published.stamp)) {
				return record;
			}

			const text = yield* texts.read(request).pipe(Effect.option);

			if (Option.isNone(text)) {
				return { ...record, published: null };
			}

			if (text.value.revision !== published.revision) {
				return yield* withdraw(request, version);
			}

			const next: SpeechRecord = {
				...record,
				published: { ...published, stamp: text.value.stamp },
			};

			yield* save(request, next);

			return next;
		});

		const makingOf = Effect.fnUntraced(function* ({
			job,
			published,
		}: SpeechRecord) {
			if (job?.state !== "queued" || published !== null) {
				return Option.none<SpeechMaking>();
			}

			const names = yield* namesIn(stagingOf(job.attempt));

			return names.includes(SPEECH_PLAN)
				? Option.some<SpeechMaking>({
						version: job.attempt,
						made: madeOf(names),
					})
				: Option.none<SpeechMaking>();
		});

		const shown = (record: SpeechRecord) =>
			Effect.zipWith(Ref.get(running), makingOf(record), (current, made) =>
				statusOf(record, current, made)
			);

		const status = Effect.fn("GeneratedSpeech.status")(function* (
			request: SpeechRequest
		) {
			const record = yield* load(request);

			if (
				record.published === null ||
				(yield* isCurrent(request, record.published))
			) {
				return yield* shown(record);
			}

			return yield* turn.withPermit(
				Effect.flatMap(load(request), (current) =>
					Effect.flatMap(verified(request, current), shown)
				)
			);
		});

		const want = Effect.fn("GeneratedSpeech.want")(function* (
			request: SpeechRequest,
			sentence: string
		) {
			const { job } = yield* load(request);

			if (job?.state === "queued") {
				const at = yield* Clock.currentTimeMillis;

				yield* Ref.update(wants, (held) =>
					new Map(held).set(job.attempt, { sentence, at })
				);
			}
		});

		const roomLeft = Effect.fnUntraced(function* (
			reader: ReaderId,
			own: Option.Option<SpeechVersion>
		) {
			let staged = 0;

			for (const [attempt, owner] of yield* Ref.get(asked)) {
				if (owner === reader && !Option.contains(own, attempt)) {
					staged += yield* bytesIn(stagingOf(attempt));
				}
			}

			const kept = yield* Option.match(own, {
				onNone: () => Effect.succeed(0),
				onSome: (attempt) => bytesIn(stagingOf(attempt)),
			});

			const ofReader =
				limits.maxReaderBytes -
				staged -
				(yield* bytesIn(path.join(root, reader)));

			const ofHost = limits.maxHostBytes + kept - (yield* bytesIn(root));

			if (ofReader <= 0 || ofHost <= 0) {
				return yield* new SpeechStorageFull({
					scope: ofReader <= 0 ? "reader" : "host",
				});
			}

			return Math.min(limits.maxWorkBytes, ofReader, ofHost);
		});

		const newAttempt = Effect.map(random.randomBytes(8), (bytes) =>
			SpeechVersion.make(
				Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
			)
		);

		const enqueue = (request: SpeechRequest, attempt: SpeechVersion) =>
			Effect.andThen(
				Ref.update(asked, (held) => new Map(held).set(attempt, request.reader)),
				Queue.offer(waiting, {
					reader: request.reader,
					work: request.work,
					attempt,
				})
			);

		const begin = Effect.fnUntraced(function* (request: SpeechRequest) {
			if (yield* fs.exists(removed(request.reader)).pipe(unstored)) {
				return yield* new SpeechTextMissing();
			}

			const record = yield* verified(request, yield* load(request));

			if (record.published !== null) {
				return yield* shown(record);
			}

			if (record.job?.state === "queued") {
				const { attempt } = record.job;

				if (!(yield* Ref.get(asked)).has(attempt)) {
					yield* enqueue(request, attempt);
				}

				return yield* shown(record);
			}

			const text = yield* texts.read(request);

			if (text.recorded) {
				return yield* new Unspeakable({
					reason: "it already has a recording",
				});
			}

			const held = [...(yield* Ref.get(asked)).values()].filter(
				(reader) => reader === request.reader
			);

			if (held.length >= limits.maxWaiting) {
				return yield* new TooManyWaiting({ limit: limits.maxWaiting });
			}

			yield* roomLeft(request.reader, Option.none());

			const attempt = yield* newAttempt;

			const next: SpeechRecord = {
				published: null,
				job: {
					attempt,
					state: "queued",
					revision: text.revision,
					total: text.sentences.length,
					starts: 0,
					done: 0,
					reason: null,
					requestedAt: yield* Clock.currentTimeMillis,
				},
			};

			yield* Effect.uninterruptible(
				Effect.andThen(save(request, next), enqueue(request, attempt))
			);

			return yield* shown(next);
		});

		const start = Effect.fn("GeneratedSpeech.start")((request: SpeechRequest) =>
			turn.withPermit(begin(request)).pipe(
				Effect.catchTags({
					NothingToRead: () => Effect.fail(new SpeechTextMissing()),
					UnreadableText: ({ reason }) =>
						Effect.fail(new Unspeakable({ reason })),
				})
			)
		);

		const drop = Effect.fnUntraced(function* (request: SpeechRequest) {
			const folder = folderOf(request);
			const record = yield* load(request).pipe(Effect.option);

			yield* fs
				.remove(path.join(folder, RECORD), { force: true })
				.pipe(unstored);

			const attempt = Option.flatMapNullishOr(
				record,
				({ job }) => job?.attempt
			);

			const current = yield* Ref.get(running);

			const isRunning =
				Option.isSome(current) && isSame(current.value, request);

			if (Option.isSome(attempt)) {
				yield* forget(attempt.value);
			}

			if (isRunning) {
				yield* Deferred.succeed(current.value.cancelled, true);
			} else if (Option.isSome(attempt)) {
				yield* discard(stagingOf(attempt.value)).pipe(unstored);
			}

			yield* discard(folder).pipe(unstored);
		}, Effect.uninterruptible);

		const remove = Effect.fn("GeneratedSpeech.remove")(
			(request: SpeechRequest) =>
				turn.withPermit(Effect.as(drop(request), NONE))
		);

		const worksOf = Effect.fnUntraced(function* (reader: ReaderId) {
			return (yield* namesIn(path.join(root, reader))).flatMap((name) =>
				Option.toArray(Schema.decodeOption(SpeechWorkId)(name))
			);
		});

		const removeReader = Effect.fn("GeneratedSpeech.removeReader")(function* (
			reader: ReaderId
		) {
			yield* fs
				.makeDirectory(removed(reader), { recursive: true })
				.pipe(unstored);

			yield* turn.withPermit(
				Effect.gen(function* () {
					for (const work of yield* worksOf(reader)) {
						yield* drop({ reader, work });
					}

					yield* discard(path.join(root, reader)).pipe(unstored);
				})
			);
		});

		const checked = Effect.fnUntraced(
			function* (
				folder: string,
				total: number,
				sentences: Option.Option<ReadonlyArray<MarkedSentence>>
			) {
				if (!(yield* hasFiles(folder))) {
					return yield* new SpeechUnmade({
						reason: "its audio or timeline is missing or empty",
					});
				}

				const timeline = yield* Schema.decodeEffect(TimelineJson)(
					yield* fs.readFileString(path.join(folder, SPEECH_TIMELINE))
				);

				yield* validateTimelineEntries(timeline);

				const isWhole =
					timeline.length === total &&
					Option.match(sentences, {
						onNone: () => true,
						onSome: (read) =>
							read.length === total &&
							read.every(({ key, text }, index) => {
								const entry = timeline[index];

								return (
									entry?.sentence === key &&
									(entry.state === "aligned" || !isSpeakable(sayable(text)))
								);
							}),
					});

				if (!isWhole) {
					return yield* new SpeechUnmade({
						reason: "its timeline leaves out part of the text",
					});
				}

				const { seconds } = yield* audio.probe(path.join(folder, SPEECH_AUDIO));
				const spoken = timeline.findLast(({ end }) => end !== undefined)?.end;

				if (seconds <= 0 || Math.abs(seconds - (spoken ?? 0)) > SECONDS_APART) {
					return yield* new SpeechUnmade({
						reason: "its audio does not match its timeline",
					});
				}

				const tail = Math.min(seconds, 1);

				const samples = yield* audio.clip(
					path.join(folder, SPEECH_AUDIO),
					seconds - tail,
					seconds
				);

				if (samples.length < tail * SAMPLE_RATE * 0.9) {
					return yield* new SpeechUnmade({ reason: "its audio ends early" });
				}

				return seconds;
			},
			Effect.catchTags({
				DecodeFailed: () =>
					Effect.fail(
						new SpeechUnmade({ reason: "its audio could not be decoded" })
					),
				SchemaError: () =>
					Effect.fail(
						new SpeechUnmade({ reason: "its timeline could not be read" })
					),
				InvalidSpeechTimeline: ({ reason }) =>
					Effect.andThen(
						Effect.logWarning("speech timeline refused", reason),
						Effect.fail(
							new SpeechUnmade({ reason: "its timeline is not valid" })
						)
					),
			})
		);

		const finished = Effect.fnUntraced(
			function* (
				staging: string,
				sentences: ReadonlyArray<MarkedSentence>,
				maxBytes: number
			) {
				const seconds = yield* checked(
					staging,
					sentences.length,
					Option.some(sentences)
				);

				const { size } = yield* fs.stat(path.join(staging, SPEECH_AUDIO));

				if (Number(size) > maxBytes) {
					return yield* new SpeechUnmade({
						reason: "its audio would exceed the storage limit",
					});
				}

				for (const name of yield* fs.readDirectory(staging)) {
					if (!FILES.has(name)) {
						yield* discard(path.join(staging, name));
					}
				}

				return seconds;
			},
			Effect.catchTag("PlatformError", ({ message }) =>
				Effect.andThen(
					Effect.logWarning("speech could not be checked", message),
					Effect.fail(
						new SpeechUnmade({ reason: "its audio could not be checked" })
					)
				)
			)
		);

		const unfinished = Effect.fnUntraced(function* (
			request: SpeechRequest,
			{ job }: SpeechRecord
		) {
			if (job?.state !== "queued" || job.revision === null) {
				return Option.none<Published>();
			}

			const isMoved = yield* fs
				.exists(path.join(folderOf(request), job.attempt))
				.pipe(unstored);

			return isMoved
				? Option.some<Published>({
						version: job.attempt,
						revision: job.revision,
						stamp: "",
						sentences: job.total,
						publishedAt: yield* Clock.currentTimeMillis,
					})
				: Option.none<Published>();
		});

		const salvaged = Effect.fnUntraced(function* (
			request: SpeechRequest,
			record: SpeechRecord
		) {
			const held = Option.fromNullOr(record.published);

			const found = Option.isSome(held)
				? held
				: yield* unfinished(request, record);

			if (Option.isNone(found)) {
				return record;
			}

			const without: SpeechRecord = { ...record, published: null };
			const text = yield* texts.read(request).pipe(Effect.option);

			if (
				Option.isNone(text)
					? Option.isNone(held)
					: text.value.revision !== found.value.revision ||
						(Option.isNone(held) && text.value.recorded)
			) {
				return without;
			}

			return yield* checked(
				path.join(folderOf(request), found.value.version),
				found.value.sentences,
				Option.map(text, ({ sentences }) => sentences)
			).pipe(
				Effect.as<SpeechRecord>({
					job: null,
					published: {
						...found.value,
						stamp: Option.match(text, {
							onNone: () => found.value.stamp,
							onSome: ({ stamp }) => stamp,
						}),
					},
				}),
				Effect.catchTag("SpeechUnmade", ({ reason }) =>
					Effect.as(
						Effect.logWarning("stored speech was discarded", {
							work: request.work,
							reason,
						}),
						without
					)
				),
				unstored
			);
		});

		const recovered = Effect.fnUntraced(function* (request: SpeechRequest) {
			const folder = folderOf(request);
			const record = yield* load(request);
			const next = yield* salvaged(request, record);

			if (next !== record) {
				yield* save(request, next);
			}

			for (const name of yield* namesIn(folder)) {
				if (name !== RECORD && name !== next.published?.version) {
					yield* discard(path.join(folder, name)).pipe(unstored);
				}
			}

			return next.job?.state === "queued" ? [{ request, job: next.job }] : [];
		});

		const resume = Effect.gen(function* () {
			const readers = (yield* namesIn(root)).flatMap((name) =>
				Option.toArray(Schema.decodeOption(ReaderId)(name))
			);

			const held: Array<{
				readonly request: SpeechRequest;
				readonly job: Job;
			}> = [];

			for (const reader of readers) {
				const gone = yield* fs
					.exists(removed(reader))
					.pipe(Effect.tapError(Effect.logWarning), Effect.option);

				if (Option.isNone(gone)) {
					continue;
				}

				if (gone.value) {
					yield* removeReader(reader).pipe(Effect.catch(Effect.logWarning));
					continue;
				}

				for (const work of yield* worksOf(reader)) {
					held.push(
						...(yield* turn.withPermit(recovered({ reader, work })).pipe(
							Effect.tapError(Effect.logWarning),
							Effect.orElseSucceed(() => [])
						))
					);
				}
			}

			yield* turn.withPermit(
				Effect.gen(function* () {
					const known = yield* Ref.get(asked);

					for (const { request, job } of held.toSorted(
						(one, other) => one.job.requestedAt - other.job.requestedAt
					)) {
						if (!known.has(job.attempt)) {
							yield* enqueue(request, job.attempt);
						}
					}

					const wanted = yield* Ref.get(asked);

					for (const name of yield* namesIn(making)) {
						const attempt = Schema.decodeOption(SpeechVersion)(name);

						if (Option.isNone(attempt) || !wanted.has(attempt.value)) {
							yield* discard(path.join(making, name)).pipe(unstored);
						}
					}
				})
			);
		}).pipe(Effect.withSpan("GeneratedSpeech.resume"));

		const amend = Effect.fnUntraced(function* (
			ask: Waiting,
			change: (job: Job) => SpeechRecord
		) {
			const { job } = yield* load(ask);

			if (
				job === null ||
				job.attempt !== ask.attempt ||
				job.state !== "queued"
			) {
				return Option.none<Job>();
			}

			const next = change(job);

			yield* save(ask, next);

			return Option.fromNullOr(next.job);
		});

		const fail = (ask: Waiting, reason: string) =>
			turn.withPermit(
				amend(ask, (job) => ({
					published: null,
					job: { ...job, state: "failed", reason: reason.slice(0, MAX_REASON) },
				}))
			);

		const textFor = (ask: Waiting, revision: string | null) =>
			texts.read(ask).pipe(
				Effect.filterOrFail(
					({ recorded }) => !recorded,
					() =>
						new SpeechUnmade({
							reason: "a recording arrived before it was read aloud",
						})
				),
				Effect.filterOrFail(
					(text) => text.revision === revision,
					() =>
						new SpeechUnmade({
							reason: "its text changed after it was asked for",
						})
				),
				Effect.catchTags({
					NothingToRead: () =>
						Effect.fail(
							new SpeechUnmade({ reason: "its text is no longer here" })
						),
					UnreadableText: ({ reason }) =>
						Effect.fail(new SpeechUnmade({ reason })),
				})
			);

		const publish = Effect.fnUntraced(function* (
			ask: Waiting,
			staging: string
		) {
			const { job } = yield* load(ask);

			if (job?.attempt !== ask.attempt) {
				return false;
			}

			const text = yield* textFor(ask, job.revision);

			const publishedAt = yield* Clock.currentTimeMillis;

			yield* fs.rename(staging, path.join(folderOf(ask), ask.attempt)).pipe(
				unstored,
				Effect.andThen(
					save(ask, {
						job: null,
						published: {
							version: ask.attempt,
							revision: text.revision,
							stamp: text.stamp,
							sentences: text.sentences.length,
							publishedAt,
						},
					})
				),
				Effect.uninterruptible
			);

			return true;
		});

		const isListenedTo = Effect.fnUntraced(function* (attempt: SpeechVersion) {
			const wanted = (yield* Ref.get(wants)).get(attempt);

			return (
				wanted !== undefined &&
				(yield* Clock.currentTimeMillis) - wanted.at <= limits.listeningMs
			);
		});

		const mayKeepTurn = Effect.fnUntraced(function* (
			attempt: SpeechVersion,
			made: number
		) {
			const others = [...(yield* Ref.get(asked)).keys()].filter(
				(other) => other !== attempt
			);

			if (others.length === 0) {
				return true;
			}

			const listened = yield* Effect.filter(others, isListenedTo);
			const isHeard = yield* isListenedTo(attempt);

			return listened.length > 0 === isHeard
				? made < limits.turnPassages
				: isHeard;
		});

		const render = Effect.fnUntraced(function* (
			ask: Waiting,
			sentences: ReadonlyArray<MarkedSentence>,
			staging: string,
			maxBytes: number
		) {
			const moves = yield* Ref.make(0);
			const paused = yield* Ref.make(false);
			const made = yield* Ref.make(0);

			const progress = Effect.fnUntraced(function* (done: number) {
				yield* Ref.update(
					running,
					Option.map((current) =>
						current.attempt === ask.attempt
							? { ...current, done: Math.max(current.done, Math.trunc(done)) }
							: current
					)
				);
				yield* Ref.set(paused, true);
				yield* turns.giveWay;
				yield* Ref.set(paused, false);
				yield* Ref.update(moves, (count) => count + 1);
			});

			const mayGoOn = Effect.gen(function* () {
				const current = yield* Ref.get(running);

				yield* turn
					.withPermit(
						amend(ask, (job) => ({
							published: null,
							job: {
								...job,
								starts: 0,
								done: Option.match(current, {
									onNone: () => job.done,
									onSome: ({ done }) => Math.max(done, job.done),
								}),
							},
						}))
					)
					.pipe(
						Effect.catchTag("SpeechUnstored", ({ reason }) =>
							Effect.logWarning("speech progress was not saved", reason)
						)
					);

				return yield* mayKeepTurn(
					ask.attempt,
					yield* Ref.updateAndGet(made, (count) => count + 1)
				);
			});

			const wanted = Effect.map(Ref.get(wants), (held) =>
				Option.map(
					Option.fromUndefinedOr(held.get(ask.attempt)),
					({ sentence }) => sentence
				)
			);

			const stalled = Effect.gen(function* () {
				while (true) {
					const before = yield* Ref.get(moves);

					yield* Effect.sleep(limits.stallMs);

					const isStill =
						!(yield* Ref.get(paused)) && (yield* Ref.get(moves)) === before;

					if (isStill) {
						return yield* new SpeechUnmade({
							reason: "the voice stopped responding",
						});
					}
				}
			});

			return yield* engine
				.render({
					sentences,
					directory: staging,
					maxBytes,
					wanted,
					progress,
					mayGoOn,
				})
				.pipe(Effect.raceFirst(stalled));
		});

		const generate = Effect.fnUntraced(function* (
			ask: Waiting,
			revision: string | null
		) {
			const text = yield* textFor(ask, revision);

			const maxBytes = yield* roomLeft(
				ask.reader,
				Option.some(ask.attempt)
			).pipe(
				Effect.catchTag("SpeechStorageFull", () =>
					Effect.fail(
						new SpeechUnmade({ reason: "there is no room left for its audio" })
					)
				)
			);

			const staging = stagingOf(ask.attempt);

			yield* fs.makeDirectory(staging, { recursive: true }).pipe(unstored);

			if (!(yield* render(ask, text.sentences, staging, maxBytes))) {
				return true;
			}

			const whole = path.join(staging, WHOLE);
			const seconds = yield* finished(whole, text.sentences, maxBytes);

			if (yield* turn.withPermit(publish(ask, whole))) {
				yield* Effect.log("read aloud", {
					work: ask.work,
					sentences: text.sentences.length,
					seconds: Math.round(seconds),
				});
			}

			return false;
		});

		const claim = Effect.fnUntraced(function* (ask: Waiting) {
			const job = yield* amend(ask, (found) => ({
				published: null,
				job:
					found.starts >= limits.maxStarts
						? {
								...found,
								state: "failed",
								reason: "it was interrupted too many times",
							}
						: { ...found, starts: found.starts + 1 },
			}));

			if (Option.isNone(job) || job.value.state !== "queued") {
				return Option.none();
			}

			const current: Running = {
				...ask,
				done: job.value.done,
				cancelled: yield* Deferred.make<true>(),
			};

			yield* Ref.set(running, Option.some(current));

			return Option.some({
				cancelled: current.cancelled,
				revision: job.value.revision,
			});
		});

		const rested = Effect.fnUntraced(function* (ask: Waiting) {
			const { job } = yield* load(ask);

			if (job?.attempt !== ask.attempt || job.state !== "queued") {
				return false;
			}

			yield* Ref.set(running, Option.none());
			yield* Queue.offer(waiting, ask);

			return true;
		}, Effect.uninterruptible);

		const carryOut = Effect.fnUntraced(function* (ask: Waiting) {
			const claimed = yield* turn.withPermit(claim(ask));

			if (Option.isNone(claimed)) {
				return false;
			}

			yield* Effect.log("reading aloud", { work: ask.work });

			const failedWith = (reason: string) =>
				Effect.as(fail(ask, reason), false);

			const isUnfinished = yield* generate(ask, claimed.value.revision).pipe(
				Effect.catchTags({
					SpeechFailed: ({ reason }) => failedWith(reason),
					SpeechUnmade: ({ reason }) => failedWith(reason),
					SpeechUnstored: ({ reason }) =>
						Effect.andThen(
							Effect.logWarning("speech was not stored", reason),
							failedWith("its audio could not be stored")
						),
				}),
				Effect.catchCause((cause) =>
					Effect.andThen(
						Effect.logError("speech stopped unexpectedly", cause),
						failedWith("the voice stopped unexpectedly")
					)
				),
				Effect.raceFirst(
					Effect.as(Deferred.await(claimed.value.cancelled), false)
				)
			);

			return isUnfinished && (yield* turn.withPermit(rested(ask)));
		});

		const nextAsk = Effect.uninterruptibleMask((restore) =>
			Effect.gen(function* () {
				const asks = yield* restore(Queue.takeAll(waiting));

				const heard = yield* Effect.filter(asks, ({ attempt }) =>
					isListenedTo(attempt)
				);

				const next = heard[0] ?? asks[0];

				yield* Queue.offerAll(
					waiting,
					asks.filter((ask) => ask !== next)
				);

				return next;
			})
		);

		const runNext = Effect.gen(function* () {
			const ask = yield* nextAsk;

			const isResting = yield* turns.spare(carryOut(ask)).pipe(
				Effect.catchCause((cause) => Effect.as(Effect.logError(cause), false)),
				Effect.ensuring(Ref.set(running, Option.none()))
			);

			if (!isResting) {
				yield* Effect.ignore(discard(stagingOf(ask.attempt)));
				yield* forget(ask.attempt);
			}
		}).pipe(Effect.withSpan("GeneratedSpeech.runNext"));

		return { status, start, want, remove, removeReader, resume, runNext };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
