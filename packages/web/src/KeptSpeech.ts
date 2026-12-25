import type { WorkId } from "@prosody/domain/Library/Work.id";
import type { ReaderId } from "@prosody/domain/Reader.id";
import {
	SPEECH_AUDIO,
	SPEECH_TIMELINE,
	SpeechStatus,
	SpeechVersion,
} from "@prosody/domain/Reading/Speech";
import { Effect, Option, Schema } from "effect";

import { reasonOf } from "./DeviceStorage.ts";
import { changedText, openKeptText, replaceText } from "./KeptText.ts";
import type { KeptTextFailed } from "./KeptText.ts";
import {
	ACTIVE_READER_KEY,
	APP_CACHE,
	freshUrl,
	PIECE,
	pieceOf,
	speechCacheOf,
	speechCacheOwner,
	speechCachesFor,
	speechFileUrl,
	speechUrl,
} from "./OnDevice.ts";
import { download, downloadPart } from "./Transfer.ts";
import type { Interrupted, Unexpected } from "./Transfer.ts";

export class SpeechKeepFailed extends Schema.TaggedError<SpeechKeepFailed>()(
	"SpeechKeepFailed",
	{ reason: Schema.String }
) {}

export class KeepInterrupted extends Schema.TaggedError<KeepInterrupted>()(
	"KeepInterrupted",
	{ held: Schema.Int }
) {}

class SpeechRefused extends Schema.TaggedError<SpeechRefused>()(
	"SpeechRefused",
	{ reason: Schema.String }
) {}

const StatusJson = Schema.fromJsonString(SpeechStatus);

const REFUSALS = new Set([401, 403, 404]);

const attempt = <A>(run: () => Promise<A>) =>
	Effect.tryPromise({
		try: run,
		catch: (cause) => new SpeechKeepFailed({ reason: reasonOf(cause) }),
	});

const answering =
	(what: string) =>
	<A>(answer: Effect.Effect<A, Interrupted | Unexpected>) =>
		Effect.catchTag(answer, "Unexpected", ({ status }) => {
			const reason = `${what} answered ${status}`;

			return Effect.fail(
				REFUSALS.has(status)
					? new SpeechRefused({ reason })
					: new SpeechKeepFailed({ reason })
			);
		});

const isActive = async (reader: ReaderId): Promise<boolean> => {
	const stored = await caches.match(ACTIVE_READER_KEY, {
		cacheName: APP_CACHE,
	});

	const text = await stored?.text();

	return text?.trim() === reader;
};

export const isStillReader = (reader: ReaderId): Effect.Effect<boolean> =>
	attempt(
		async () => !("caches" in globalThis) || (await isActive(reader))
	).pipe(Effect.orElseSucceed(() => false));

const ensureStillKept = (reader: ReaderId, cacheName: string) =>
	attempt(async () => await isActive(reader)).pipe(
		Effect.filterOrFail(
			(active) => active,
			() =>
				new SpeechRefused({
					reason: "another reader is signed in on this device",
				})
		),
		Effect.andThen(attempt(async () => await caches.has(cacheName))),
		Effect.filterOrFail(
			(kept) => kept,
			() => new SpeechKeepFailed({ reason: "it was removed from this device" })
		),
		Effect.asVoid
	);

const rangeSaid = (headers: Headers) => {
	const said = /^bytes (?<from>\d+)-(?<to>\d+)\/(?<size>\d+)$/u.exec(
		headers.get("content-range") ?? ""
	)?.groups;

	return {
		from: Number(said?.from),
		to: Number(said?.to),
		size: Number(said?.size),
	};
};

const statusIn = (cacheName: string, work: WorkId) =>
	attempt(async () => {
		const kept = await caches.match(speechUrl(work), { cacheName });

		return await kept?.text();
	}).pipe(
		Effect.map((json) =>
			Option.flatMap(Option.fromUndefinedOr(json), (text) =>
				Schema.decodeOption(StatusJson)(text)
			)
		),
		Effect.map(
			Option.filter(
				({ state, version }) =>
					state === "ready" &&
					version !== null &&
					version === speechCacheOwner(cacheName)?.version
			)
		)
	);

const readyStatus = (work: WorkId, version: SpeechVersion) =>
	Effect.gen(function* () {
		const { blob } = yield* download(freshUrl(speechUrl(work)), 200).pipe(
			answering("its voice")
		);

		const json = yield* attempt(async () => await blob.text());
		const status = Schema.decodeOption(StatusJson)(json);

		if (Option.isNone(status)) {
			return yield* new SpeechKeepFailed({
				reason: "its voice could not be read",
			});
		}

		if (status.value.state !== "ready" || status.value.version !== version) {
			return yield* new SpeechRefused({
				reason: "this version of its voice is not ready",
			});
		}

		return json;
	});

const keepTimeline = (cache: Cache, url: string) =>
	Effect.gen(function* () {
		const kept = yield* attempt(async () => await cache.match(url));

		if (kept !== undefined) {
			const blob = yield* attempt(async () => await kept.blob());

			return blob.size;
		}

		const { blob } = yield* download(url, 200).pipe(answering("its timeline"));

		yield* attempt(async () => {
			await cache.put(
				url,
				new Response(blob, { headers: { "content-type": "application/json" } })
			);
		});

		return blob.size;
	});

const keepPiece = (
	cache: Cache,
	audio: string,
	index: number,
	total: Option.Option<number>
) =>
	Effect.gen(function* () {
		const key = pieceOf(audio, index);
		const kept = yield* attempt(async () => await cache.match(key));

		if (kept !== undefined) {
			return rangeSaid(kept.headers).size;
		}

		const from = index * PIECE;

		const { blob, headers } = yield* downloadPart(
			audio,
			from,
			from + PIECE - 1
		).pipe(answering("its audio"));

		const said = rangeSaid(headers);
		const last = Math.min(said.size, from + PIECE) - 1;

		if (
			said.from !== from ||
			said.to !== last ||
			blob.size !== last - from + 1 ||
			Option.exists(total, (size) => size !== said.size)
		) {
			return yield* new SpeechKeepFailed({
				reason: "its audio arrived incomplete",
			});
		}

		yield* attempt(async () => {
			await cache.put(
				key,
				new Response(blob, {
					headers: {
						"content-range": `bytes ${from}-${last}/${said.size}`,
						"content-type": headers.get("content-type") ?? "audio/mp4",
					},
				})
			);
		});

		return said.size;
	});

const dropCaches = (names: ReadonlyArray<string>) =>
	Effect.forEach(
		names,
		(name) =>
			attempt(async () => await caches.delete(name)).pipe(Effect.ignore),
		{ concurrency: 4, discard: true }
	);

const dropOlder = (reader: ReaderId, work: WorkId, cacheName: string) =>
	attempt(async () => await caches.keys()).pipe(
		Effect.map((names) => speechCachesFor(names, reader, work)),
		Effect.map((names) =>
			names.slice(0, Math.max(0, names.indexOf(cacheName)))
		),
		Effect.flatMap(dropCaches),
		Effect.ignore
	);

const dropOtherVoices = (work: WorkId, cacheName: string) =>
	attempt(async () => {
		const names = await caches.keys();

		await Promise.all(
			names
				.filter(
					(name) => name !== cacheName && speechCacheOwner(name)?.work === work
				)
				.map(async (name) => await caches.delete(name))
		);
	});

const asKeepFailure = <A>(
	kept: Effect.Effect<A, KeptTextFailed | Interrupted>
) =>
	Effect.catchTag(kept, "KeptTextFailed", ({ reason }) =>
		Effect.fail(new SpeechKeepFailed({ reason }))
	);

interface Keeping {
	readonly reader: ReaderId;
	readonly work: WorkId;
	readonly version: SpeechVersion;
	readonly cacheName: string;
}

const finishKeeping = (
	{ reader, work, version, cacheName }: Keeping,
	voice: Cache,
	text: Cache
) =>
	Effect.gen(function* () {
		const changed = yield* changedText(text, work).pipe(asKeepFailure);
		const status = yield* readyStatus(work, version);

		yield* ensureStillKept(reader, cacheName);

		if (changed.length > 0) {
			yield* dropOtherVoices(work, cacheName);
			yield* replaceText(text, changed).pipe(asKeepFailure);
			yield* ensureStillKept(reader, cacheName);
		}

		yield* attempt(async () => {
			await voice.put(
				speechUrl(work),
				new Response(status, {
					headers: { "content-type": "application/json" },
				})
			);
		});
	});

const keepVersion = (keeping: Keeping) => {
	const { reader, work, version, cacheName } = keeping;

	return Effect.gen(function* () {
		const cache = yield* attempt(async () => await caches.open(cacheName));

		yield* ensureStillKept(reader, cacheName);

		const complete = yield* statusIn(cacheName, work);

		const text = Option.isSome(complete)
			? Option.none<Cache>()
			: Option.some(yield* openKeptText(work, reader).pipe(asKeepFailure));

		if (Option.isSome(text)) {
			yield* readyStatus(work, version);
		}

		yield* attempt(async () => await navigator.storage.persist()).pipe(
			Effect.ignore
		);

		const timeline = yield* keepTimeline(
			cache,
			speechFileUrl(work, version, SPEECH_TIMELINE)
		);

		const audio = speechFileUrl(work, version, SPEECH_AUDIO);
		const size = yield* keepPiece(cache, audio, 0, Option.none());

		for (let index = 1; index * PIECE < size; index += 1) {
			yield* ensureStillKept(reader, cacheName);
			yield* keepPiece(cache, audio, index, Option.some(size));
		}

		yield* ensureStillKept(reader, cacheName);

		if (Option.isSome(text)) {
			yield* finishKeeping(keeping, cache, text.value);
		}

		yield* ensureStillKept(reader, cacheName);

		if (Option.isNone(yield* statusIn(cacheName, work))) {
			return yield* new SpeechKeepFailed({
				reason: "it was removed from this device",
			});
		}

		yield* dropOlder(reader, work, cacheName);

		return size + timeline;
	}).pipe(
		Effect.catchTag("SpeechRefused", ({ reason }) =>
			dropCaches([cacheName]).pipe(
				Effect.andThen(Effect.fail(new SpeechKeepFailed({ reason })))
			)
		)
	);
};

const filesIn = (cacheName: string) =>
	attempt(async () => {
		const cache = await caches.open(cacheName);
		const files = await cache.keys();

		return files.length;
	}).pipe(Effect.orElseSucceed(() => 0));

export const isSpeechBegun = (
	reader: ReaderId,
	work: WorkId,
	version: SpeechVersion
): Effect.Effect<boolean> =>
	attempt(
		async () => await caches.has(speechCacheOf(reader, work, version))
	).pipe(Effect.orElseSucceed(() => false));

export const keepSpeech = Effect.fn("KeptSpeech.keepSpeech")(function* (
	reader: ReaderId,
	work: WorkId,
	version: string
): Effect.fn.Return<number, SpeechKeepFailed | KeepInterrupted> {
	const known = Schema.decodeOption(SpeechVersion)(version);

	if (Option.isNone(known)) {
		return yield* new SpeechKeepFailed({
			reason: "this version of its voice is not known",
		});
	}

	const cacheName = speechCacheOf(reader, work, known.value);

	return yield* keepVersion({
		reader,
		work,
		version: known.value,
		cacheName,
	}).pipe(
		Effect.catchTag("Interrupted", () =>
			Effect.flatMap(filesIn(cacheName), (held) =>
				Effect.fail(new KeepInterrupted({ held }))
			)
		)
	);
});

export const keptSpeechVersion = Effect.fn("KeptSpeech.keptSpeechVersion")(
	function* (
		reader: ReaderId,
		work: WorkId
	): Effect.fn.Return<string | null, SpeechKeepFailed> {
		const names = yield* attempt(async () => await caches.keys());

		for (const name of speechCachesFor(names, reader, work).toReversed()) {
			const status = yield* statusIn(name, work);

			if (Option.isSome(status)) {
				return status.value.version;
			}
		}

		return null;
	},
	Effect.orElseSucceed(() => null)
);

export const dropSpeech = Effect.fn("KeptSpeech.dropSpeech")(
	function* (
		reader: ReaderId,
		work: WorkId
	): Effect.fn.Return<void, SpeechKeepFailed> {
		const names = yield* attempt(async () => await caches.keys());

		yield* dropCaches(speechCachesFor(names, reader, work));
	},
	(effect) => Effect.ignore(effect)
);
