import { Aligner } from "@prosody/aligner/Aligner";
import type { AlignFailed, UnreadableEpub } from "@prosody/aligner/Aligner";
import { Audio } from "@prosody/aligner/Audio";
import type { AlignRequest } from "@prosody/domain/Narration/Aligner.external";
import type { CopyRequest } from "@prosody/domain/Reading/Copier.external";
import { Contents, COVER } from "@prosody/domain/Reading/Copy";
import {
	Array,
	Context,
	Effect,
	FileSystem,
	Layer,
	Match,
	Option,
	Path,
	RcMap,
	Schema,
	Semaphore,
} from "effect";
import type { PlatformError } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Covers } from "./Covers.ts";
import { Pages } from "./Pages.ts";

export const LIBRARY = "/library";

export const COPIES = "/copies";

export const LibraryFolder = Context.Reference<string>(
	"@prosody/press/LibraryFolder",
	{ defaultValue: () => LIBRARY }
);

export const CopiesFolder = Context.Reference<string>(
	"@prosody/press/CopiesFolder",
	{ defaultValue: () => COPIES }
);

const CONTENTS = "contents.json";

const TIMELINE = "timeline.json";

const PREPARING = ".preparing";

const ALIGNING = ".aligning";

const PAIRED = new Set([
	"audio",
	"text",
	COVER,
	CONTENTS,
	TIMELINE,
	PREPARING,
	ALIGNING,
]);

const MP4 = new Set(["m4b", "m4a", "mp4"]);

const ContentsJson = Schema.fromJsonString(Contents);

const encodeContents = Schema.encodeEffect(ContentsJson);

const decodeContents = Schema.decodeEffect(ContentsJson);

export class Unmade extends Schema.TaggedError<Unmade>()("Unmade", {
	reason: Schema.String,
}) {}

export interface Aligned {
	readonly sentences: number;
	readonly matched: number;
	readonly checked: number;
	readonly heard: number;
}

export interface Copied {
	readonly chapters: number;
}

export interface Prepared {
	readonly sections: number;
	readonly chapters: number;
}

const isPair = (contents: Contents): boolean =>
	contents.audio !== null && contents.sections.length > 0;

const secondsOf = (modified: Date): number =>
	Math.floor(modified.getTime() / 1000);

const reasonOf = (error: AlignFailed | Schema.SchemaError): string =>
	Match.valueTags(error, {
		UndecodableAudio: (failed) =>
			`its audio is ${failed.format}, which ffmpeg can't decode whole`,
		AudioCutShort: (failed) =>
			`ffmpeg decoded ${Math.round(failed.decoded)} of its audio's ${Math.round(failed.stated)} seconds`,
		DecodeFailed: (failed) =>
			`ffmpeg stopped decoding its audio (exit code ${failed.exitCode})`,
		UnreadableEpub: (failed) => `its text could not be read: ${failed.reason}`,
		NothingAligned: () => "no sentence was found in the audio",
		CopyFailed: (failed) =>
			`the reading copy could not be written: ${failed.reason}`,
		ListenFailed: (failed) => failed.reason,
		CheckFailed: (failed) => failed.reason,
		PlatformError: (failed) => failed.message,
		SchemaError: () => "its chapters could not be read",
	});

const unmadeBy = (error: PlatformError.PlatformError) =>
	Effect.fail(new Unmade({ reason: error.message }));

const unreadable = (error: UnreadableEpub | Schema.SchemaError) =>
	Effect.fail(new Unmade({ reason: reasonOf(error) }));

export class ReadingCopies extends Context.Service<
	ReadingCopies,
	{
		readonly prepare: (
			request: AlignRequest
		) => Effect.Effect<Prepared, Unmade>;
		readonly make: (request: AlignRequest) => Effect.Effect<Aligned, Unmade>;
		readonly copy: (request: CopyRequest) => Effect.Effect<Copied, Unmade>;
	}
>()("@prosody/press/ReadingCopies", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const aligner = yield* Aligner;
		const audioFiles = yield* Audio;
		const covers = yield* Covers;
		const pdfs = yield* Pages;
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
		const library = yield* LibraryFolder;
		const copies = yield* CopiesFolder;

		const turns = yield* RcMap.make({
			lookup: (_work: string) => Semaphore.make(1),
		});

		const inTurn =
			(work: string) =>
			<A, E, R>(effect: Effect.Effect<A, E, R>) =>
				Effect.scoped(
					Effect.flatMap(RcMap.get(turns, work), (turn) =>
						turn.withPermit(effect)
					)
				);

		const remuxed = (source: string, audio: string) =>
			spawner
				.exitCode(
					ChildProcess.make("ffmpeg", [
						"-nostdin",
						"-v",
						"error",
						"-y",
						"-i",
						source,
						"-c",
						"copy",
						"-movflags",
						"+faststart",
						audio,
					])
				)
				.pipe(
					Effect.map((exitCode) => exitCode === 0),
					Effect.timeoutOrElse({
						duration: "5 minutes",
						orElse: () => Effect.succeed(false),
					}),
					Effect.orElseSucceed(() => false)
				);

		const copyAudioFile = Effect.fn("ReadingCopies.copyAudioFile")(function* (
			source: string,
			audio: string
		) {
			const extension = path.extname(audio).slice(1).toLowerCase();

			if (MP4.has(extension) && (yield* remuxed(source, audio))) {
				return;
			}

			yield* fs.copyFile(source, audio);
		});

		const editionsOf = (request: AlignRequest) => ({
			audio: path.join(library, "audiobooks", request.shelfmark, request.audio),
			text: path.join(library, "ebooks", request.shelfmark, request.text),
		});

		const staged = (folder: string, name: string) => {
			const staging = path.join(folder, name);

			const clear = fs.remove(staging, { recursive: true, force: true });

			return Effect.acquireRelease(
				Effect.andThen(
					clear,
					Effect.as(fs.makeDirectory(staging, { recursive: true }), staging)
				),
				() => Effect.ignore(clear)
			);
		};

		const replace = Effect.fnUntraced(function* (
			staging: string,
			folder: string,
			name: string
		) {
			const made = path.join(staging, name);
			const live = path.join(folder, name);

			if (!(yield* fs.exists(made))) {
				return;
			}

			const backup = path.join(staging, `.old-${name}`);

			const moved =
				(yield* fs.exists(live)) && (yield* fs.stat(live)).type === "Directory";

			if (moved) {
				yield* fs.rename(live, backup);
			}

			yield* fs
				.rename(made, live)
				.pipe(
					Effect.onError(() =>
						moved ? Effect.ignore(fs.rename(backup, live)) : Effect.void
					)
				);
		});

		const prune = Effect.fnUntraced(function* (
			folder: string,
			keep: (name: string) => boolean
		) {
			for (const name of yield* fs.readDirectory(folder)) {
				if (!keep(name)) {
					yield* fs.remove(path.join(folder, name), {
						recursive: true,
						force: true,
					});
				}
			}
		});

		const audioCopied = Effect.fnUntraced(function* (
			folder: string,
			staging: string,
			source: string,
			file: string
		) {
			const audio = path.join(folder, "audio", file);
			const { mtime } = yield* fs.stat(source);
			const changed = Option.map(mtime, secondsOf);

			const held = Option.flatMap(
				yield* Effect.option(fs.stat(audio)),
				(found) => Option.map(found.mtime, secondsOf)
			);

			if (
				Option.isSome(changed) &&
				Option.exists(held, (seconds) => seconds === changed.value)
			) {
				return audio;
			}

			const made = path.join(staging, file);

			yield* copyAudioFile(source, made);

			if (Option.isSome(changed)) {
				yield* fs.utimes(made, changed.value, changed.value);
			}

			yield* fs.makeDirectory(path.dirname(audio), { recursive: true });
			yield* fs.rename(made, audio);

			return audio;
		});

		const freshFolder = Effect.fnUntraced(function* (
			work: string,
			keep: (name: string) => boolean
		) {
			const folder = path.join(copies, work);

			yield* fs.makeDirectory(folder, { recursive: true });
			yield* prune(folder, keep);

			return folder;
		});

		const coverOf = Effect.fnUntraced(function* (
			folder: string,
			picture: string | undefined,
			audio: string | undefined
		) {
			const fromText =
				picture === undefined
					? Option.none()
					: yield* covers.make(path.join(folder, "text", picture), folder);

			if (Option.isSome(fromText) || audio === undefined) {
				return fromText;
			}

			return yield* covers.make(audio, folder);
		});

		const finish = Effect.fnUntraced(function* (
			folder: string,
			contents: Contents,
			staging: string = folder
		) {
			const json = yield* encodeContents(Contents.make(contents)).pipe(
				Effect.mapError(
					(failed) =>
						new Unmade({
							reason: `its contents could not be written: ${failed.message}`,
						})
				)
			);

			const draft = path.join(staging, `.${CONTENTS}.tmp`);

			yield* fs.writeFileString(draft, json);
			yield* fs.rename(draft, path.join(folder, CONTENTS));
		});

		const chaptersOf = Effect.fnUntraced(function* (audio: string) {
			const marked = yield* audioFiles.chapters(audio);

			return marked.length > 0
				? marked
				: [
						{
							title: "",
							start: 0,
							end: (yield* audioFiles.probe(audio)).seconds,
						},
					];
		});

		const preparePair = Effect.fnUntraced(
			function* (request: AlignRequest) {
				const folder = path.join(copies, request.work);
				const editions = editionsOf(request);
				const staging = yield* staged(folder, PREPARING);
				const epub = path.join(staging, "source.epub");

				yield* fs.copyFile(editions.text, epub);

				const marked = yield* aligner.mark(epub, path.join(staging, "text"));

				if (marked.sections.length === 0) {
					return yield* new Unmade({
						reason: "its text has no sentences to read",
					});
				}

				const audio = yield* audioCopied(
					folder,
					staging,
					editions.audio,
					request.audio
				);

				const chapters = yield* chaptersOf(audio);
				const cover = yield* coverOf(staging, marked.cover, audio);

				for (const name of ["text", ...Option.toArray(cover)]) {
					yield* replace(staging, folder, name);
				}

				yield* finish(
					folder,
					{
						audio: request.audio,
						sections: marked.sections,
						chapters,
						cover: Option.getOrNull(cover),
						pictures: [],
						headings: [],
						assets: marked.assets,
						synced: false,
					},
					staging
				);
				yield* prune(
					folder,
					(name) =>
						PAIRED.has(name) ||
						name.startsWith("heard-") ||
						name === `${request.work}.epub`
				);
				yield* prune(
					path.join(folder, "audio"),
					(name) => name === request.audio
				);

				return {
					sections: marked.sections.length,
					chapters: chapters.length,
				};
			},
			Effect.scoped,
			Effect.catchTags({
				PlatformError: unmadeBy,
				UnreadableEpub: unreadable,
				SchemaError: unreadable,
			})
		);

		const prepare = Effect.fn("ReadingCopies.prepare")(
			(request: AlignRequest) => preparePair(request).pipe(inTurn(request.work))
		);

		const make = Effect.fn("ReadingCopies.make")(
			function* (request: AlignRequest) {
				const folder = path.join(copies, request.work);
				const editions = editionsOf(request);
				const { size } = yield* fs.stat(editions.audio);
				const heard = `heard-${size}.emissions`;
				const epub = `${request.work}.epub`;
				const staging = yield* staged(folder, ALIGNING);
				const text = path.join(staging, "source.epub");

				const audio = yield* audioCopied(
					folder,
					staging,
					editions.audio,
					request.audio
				);

				yield* fs.copyFile(editions.text, text);

				const aligned = yield* aligner
					.align({
						audio: [audio],
						epub: text,
						copy: path.join(staging, epub),
						timeline: path.join(staging, TIMELINE),
						emissions: path.join(folder, heard),
						text: path.join(staging, "text"),
					})
					.pipe(
						Effect.mapError((error) => new Unmade({ reason: reasonOf(error) }))
					);

				if (aligned.checked === 0 || 4 * aligned.heard < 3 * aligned.checked) {
					return yield* new Unmade({
						reason:
							aligned.checked === 0
								? "no sentence was long enough to check"
								: `the spot check heard the right words in only ${aligned.heard} of ${aligned.checked} sentences`,
					});
				}

				const cover = yield* coverOf(staging, aligned.cover, audio);

				yield* Effect.gen(function* () {
					for (const name of [
						"text",
						...Option.toArray(cover),
						epub,
						TIMELINE,
					]) {
						yield* replace(staging, folder, name);
					}

					yield* finish(
						folder,
						{
							audio: request.audio,
							sections: aligned.sections,
							chapters: [],
							cover: Option.getOrNull(cover),
							pictures: [],
							headings: [],
							assets: aligned.assets,
							synced: true,
						},
						staging
					);
					yield* prune(
						folder,
						(name) => PAIRED.has(name) || name === heard || name === epub
					);
					yield* prune(
						path.join(folder, "audio"),
						(name) => name === request.audio
					);
				}).pipe(inTurn(request.work));

				return {
					sentences: aligned.sentences,
					matched: aligned.aligned,
					checked: aligned.checked,
					heard: aligned.heard,
				};
			},
			Effect.scoped,
			Effect.catchTags({ PlatformError: unmadeBy })
		);

		const heldPair = Effect.fnUntraced(function* (work: string) {
			const held = yield* fs
				.readFileString(path.join(copies, work, CONTENTS))
				.pipe(Effect.flatMap(decodeContents), Effect.option);

			return Option.filter(held, isPair);
		});

		const copyText = Effect.fnUntraced(function* (
			folder: string,
			source: string
		) {
			const epub = path.join(folder, "source.epub");

			yield* fs.copyFile(source, epub);

			const marked = yield* aligner.mark(epub, path.join(folder, "text"));

			yield* fs.remove(epub, { force: true });

			if (marked.sections.length === 0) {
				return yield* new Unmade({
					reason: "its text has no sentences to read",
				});
			}

			const cover = yield* coverOf(folder, marked.cover, undefined);

			yield* finish(folder, {
				audio: null,
				sections: marked.sections,
				chapters: [],
				cover: Option.getOrNull(cover),
				pictures: [],
				headings: [],
				assets: marked.assets,
				synced: true,
			});

			return { chapters: marked.sections.length };
		});

		const copyAudio = Effect.fnUntraced(function* (
			folder: string,
			source: string,
			file: string
		) {
			const audio = path.join(folder, "audio", file);

			yield* fs.makeDirectory(path.dirname(audio), { recursive: true });
			yield* copyAudioFile(source, audio);

			const chapters = yield* chaptersOf(audio);
			const cover = yield* covers.make(audio, folder);

			yield* finish(folder, {
				audio: file,
				sections: [],
				chapters,
				cover: Option.getOrNull(cover),
				pictures: [],
				headings: [],
				assets: [],
				synced: true,
			});

			return { chapters: chapters.length };
		});

		const copyPages = Effect.fnUntraced(function* (
			folder: string,
			source: string
		) {
			const pdf = path.join(folder, "source.pdf");
			const drawn = path.join(folder, "pictures");

			yield* fs.copyFile(source, pdf);

			const [pictures, headings] = yield* Effect.all(
				[pdfs.draw(pdf, drawn), pdfs.headings(pdf)],
				{ concurrency: 1 }
			).pipe(Effect.ensuring(Effect.ignore(fs.remove(pdf, { force: true }))));

			const cover = yield* covers.make(
				path.join(drawn, Array.headNonEmpty(pictures)),
				folder
			);

			yield* finish(folder, {
				audio: null,
				sections: [],
				chapters: [],
				cover: Option.getOrNull(cover),
				pictures,
				headings,
				assets: [],
				synced: true,
			});

			return { chapters: headings.length };
		});

		const copyAlone = Effect.fnUntraced(
			function* (request: CopyRequest) {
				const pair = yield* heldPair(request.work);

				if (Option.isSome(pair)) {
					return { chapters: pair.value.sections.length };
				}

				const half = request.kind === "audio" ? "audiobooks" : "ebooks";

				const source = path.join(
					library,
					half,
					request.shelfmark,
					request.file
				);

				const folder = yield* freshFolder(request.work, (name) =>
					name.startsWith("heard-")
				);

				return yield* Match.value(request.kind).pipe(
					Match.when("text", () => copyText(folder, source)),
					Match.when("pages", () => copyPages(folder, source)),
					Match.when("audio", () => copyAudio(folder, source, request.file)),
					Match.exhaustive
				);
			},
			Effect.catchTags({
				PlatformError: unmadeBy,
				UnreadableEpub: unreadable,
				SchemaError: unreadable,
				Undrawable: ({ reason }) =>
					Effect.fail(
						new Unmade({ reason: `its pages could not be drawn: ${reason}` })
					),
			})
		);

		const copy = Effect.fn("ReadingCopies.copy")((request: CopyRequest) =>
			copyAlone(request).pipe(inTurn(request.work))
		);

		return { prepare, make, copy };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(
		Layer.provide(Layer.mergeAll(Aligner.layer, Covers.layer, Pages.layer))
	);
}
