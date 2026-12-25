import type { WorkId } from "@prosody/domain/Library/Work.id";
import type { ReaderId } from "@prosody/domain/Reader.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import { Effect, Option, Schema } from "effect";

import { bodyOf, copyUrl, filesOf } from "./Copy.ts";
import { reasonOf } from "./DeviceStorage.ts";
import { cacheFor, freshUrl } from "./OnDevice.ts";
import type { OpenText } from "./SpeechModel.ts";
import { download } from "./Transfer.ts";
import type { Interrupted } from "./Transfer.ts";

const AT_ONCE = 6;

export class KeptTextFailed extends Schema.TaggedError<KeptTextFailed>()(
	"KeptTextFailed",
	{ reason: Schema.String }
) {}

const ContentsJson = Schema.fromJsonString(Contents);

const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
	Effect.tryPromise({
		try: run,
		catch: (cause) => new KeptTextFailed({ reason: reasonOf(cause) }),
	});

export interface TextFile {
	readonly url: string;
	readonly blob: Blob;
}

export interface SectionText {
	readonly url: string;
	readonly xhtml: string;
}

export const assetUrlsOf = (
	work: string,
	{ assets }: Contents,
	sections: ReadonlyArray<SectionText>
): ReadonlyArray<string> => {
	const shown =
		assets.length > 0
			? assets.map((asset) =>
					copyUrl(
						work,
						`text/${asset.split("/").map(encodeURIComponent).join("/")}`
					)
				)
			: sections.flatMap(({ url, xhtml }) =>
					filesOf(bodyOf(xhtml, new URL(url, location.origin).href))
				);

	const prefix = copyUrl(work, "");

	return [...new Set(shown.filter((file) => file.startsWith(prefix)))];
};

export const openKeptText = Effect.fn("KeptText.openKeptText")(function* (
	work: WorkId,
	reader: ReaderId
) {
	const name = cacheFor(work, reader);

	if (!(yield* attempt(async () => await caches.has(name)))) {
		return yield* new KeptTextFailed({
			reason: "its text is not on this device",
		});
	}

	return yield* attempt(async () => await caches.open(name));
});

const downloadOnce = (url: string) =>
	attempt(async (signal): Promise<TextFile> => {
		const response = await fetch(freshUrl(url), { signal });

		if (response.status !== 200) {
			throw new Error(`its text answered ${response.status}`);
		}

		return { url, blob: await response.blob() };
	});

const downloadSteadily = (url: string) =>
	download(freshUrl(url), 200).pipe(
		Effect.map(({ blob }): TextFile => ({ url, blob })),
		Effect.catchTag("Unexpected", ({ status }) =>
			Effect.fail(new KeptTextFailed({ reason: `its text answered ${status}` }))
		)
	);

const downloadAll = (urls: ReadonlyArray<string>) =>
	Effect.forEach(urls, downloadSteadily, { concurrency: AT_ONCE });

const openTextBy = Effect.fnUntraced(function* (
	read: (url: string) => Effect.Effect<string, KeptTextFailed>,
	work: WorkId,
	paths: ReadonlyArray<string>
): Effect.fn.Return<OpenText, KeptTextFailed> {
	const json = yield* read(copyUrl(work, "contents.json"));
	const contents = Schema.decodeOption(ContentsJson)(json);

	if (Option.isNone(contents)) {
		return yield* new KeptTextFailed({ reason: "its text could not be read" });
	}

	const listed = new Set(contents.value.sections.map(({ path }) => path));

	const sections = yield* Effect.forEach(
		paths.filter((path) => listed.has(path)),
		(path) => {
			const url = copyUrl(work, `text/${path}`);

			return read(url).pipe(
				Effect.map(
					(xhtml) =>
						[path, bodyOf(xhtml, new URL(url, location.origin).href)] as const
				)
			);
		},
		{ concurrency: AT_ONCE }
	);

	return { contents: contents.value, sections: Object.fromEntries(sections) };
});

export const freshText = Effect.fn("KeptText.freshText")(
	(work: WorkId, paths: ReadonlyArray<string>) =>
		openTextBy(
			(url) =>
				downloadOnce(url).pipe(
					Effect.flatMap(({ blob }) => attempt(async () => await blob.text()))
				),
			work,
			paths
		)
);

export const keptText = Effect.fn("KeptText.keptText")(function* (
	work: WorkId,
	reader: ReaderId,
	paths: ReadonlyArray<string>
) {
	const cache = yield* openKeptText(work, reader);

	return yield* openTextBy(
		(url) =>
			attempt(async () => {
				const kept = await cache.match(url);

				if (kept === undefined) {
					throw new Error("part of its text is not on this device");
				}

				return await kept.text();
			}),
		work,
		paths
	);
});

const isKeptAs = (cache: Cache, { url, blob }: TextFile) =>
	attempt(async () => {
		const kept = await cache.match(url);

		return kept !== undefined && (await kept.text()) === (await blob.text());
	});

export const changedText = Effect.fn("KeptText.changedText")(function* (
	cache: Cache,
	work: WorkId
): Effect.fn.Return<ReadonlyArray<TextFile>, KeptTextFailed | Interrupted> {
	const listed = yield* downloadSteadily(copyUrl(work, "contents.json"));
	const json = yield* attempt(async () => await listed.blob.text());
	const contents = Schema.decodeOption(ContentsJson)(json);

	if (Option.isNone(contents)) {
		return yield* new KeptTextFailed({ reason: "its text could not be read" });
	}

	if (contents.value.audio !== null) {
		return yield* new KeptTextFailed({
			reason: "it has a published audiobook now",
		});
	}

	const sections = yield* downloadAll(
		contents.value.sections.map(({ path }) => copyUrl(work, `text/${path}`))
	);

	const isCurrent = yield* Effect.forEach(
		[listed, ...sections],
		(file) => isKeptAs(cache, file),
		{ concurrency: AT_ONCE }
	);

	if (isCurrent.every(Boolean)) {
		return [];
	}

	const texts = yield* Effect.forEach(
		sections,
		({ url, blob }) => attempt(async () => ({ url, xhtml: await blob.text() })),
		{ concurrency: AT_ONCE }
	);

	const { cover } = contents.value;
	const covers = cover === null ? [] : [copyUrl(work, cover)];

	const pictured = yield* downloadAll([
		...covers,
		...assetUrlsOf(work, contents.value, texts),
	]);

	return [...pictured, ...sections, listed];
});

export const replaceText = Effect.fn("KeptText.replaceText")(function* (
	cache: Cache,
	files: ReadonlyArray<TextFile>
) {
	const before = yield* Effect.forEach(
		files,
		({ url }) =>
			attempt(async () => ({ url, response: await cache.match(url) })),
		{ concurrency: AT_ONCE }
	);

	const restore = Effect.forEach(
		before,
		({ url, response }) =>
			attempt(async () => {
				await (response === undefined
					? cache.delete(url)
					: cache.put(url, response));
			}).pipe(Effect.ignore),
		{ concurrency: 1, discard: true }
	);

	yield* Effect.forEach(
		files,
		({ url, blob }) =>
			attempt(async () => {
				await cache.put(
					url,
					new Response(blob, { headers: { "content-type": blob.type } })
				);
			}),
		{ concurrency: 1, discard: true }
	).pipe(Effect.tapError(() => restore));
}, Effect.uninterruptible);
