import type { MarkedSentence } from "@prosody/aligner/MarkedSections";
import { sentencesIn } from "@prosody/aligner/MarkedText";
import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import type { SpeechRequest } from "@prosody/domain/Reading/Speech";
import {
	Context,
	Effect,
	FileSystem,
	Layer,
	Option,
	Path,
	Schema,
} from "effect";
import { Digest } from "effect/crypto";

import { PRIVATE_ROOT } from "./PersonalImports.ts";
import { CopiesFolder } from "./ReadingCopies.ts";

const ContentsJson = Schema.fromJsonString(Contents);

const SentencesJson = Schema.fromJsonString(
	Schema.Struct({
		revision: Schema.String,
		sentences: Schema.Array(
			Schema.Struct({ key: Schema.String, text: Schema.String })
		),
	})
);

const RevisionJson = Schema.fromJsonString(
	Schema.Struct({ revision: Schema.String })
);

export class NothingToRead extends Schema.TaggedError<NothingToRead>()(
	"NothingToRead",
	{}
) {}

export class UnreadableText extends Schema.TaggedError<UnreadableText>()(
	"UnreadableText",
	{ reason: Schema.String }
) {}

export interface ReadText {
	readonly revision: string;
	readonly stamp: string;
	readonly recorded: boolean;
	readonly sentences: ReadonlyArray<MarkedSentence>;
}

const unreadable = (reason: string) => new UnreadableText({ reason });

const changing = unreadable("its text is being prepared again");

export class SpeechText extends Context.Service<
	SpeechText,
	{
		readonly stamp: (
			request: SpeechRequest
		) => Effect.Effect<Option.Option<string>>;
		readonly read: (
			request: SpeechRequest
		) => Effect.Effect<ReadText, NothingToRead | UnreadableText>;
	}
>()("@prosody/press/SpeechText", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const digest = yield* Digest.Digest;
		const copies = yield* CopiesFolder;

		const folderOf = ({ reader, work }: SpeechRequest) =>
			isPersonalWork(work)
				? path.join(copies, PRIVATE_ROOT, "copies", reader, work)
				: path.join(copies, work);

		const held = (file: string) =>
			fs
				.readFileString(file)
				.pipe(Effect.mapError(() => unreadable("its text could not be read")));

		const digestOf = (text: string) =>
			digest.digestHex(Digest.sha256, new TextEncoder().encode(text));

		const markOf = (file: string) =>
			fs.stat(file).pipe(
				Effect.map(({ ino, mtime, size }) =>
					[
						Option.getOrElse(ino, () => 0),
						Option.match(mtime, {
							onNone: () => 0,
							onSome: (modified) => modified.getTime(),
						}),
						size,
					].join("-")
				),
				Effect.mapError(() => unreadable("its text could not be read"))
			);

		const survey = Effect.fnUntraced(function* (request: SpeechRequest) {
			const folder = folderOf(request);
			const listing = path.join(folder, "contents.json");
			const listed = yield* markOf(listing);

			const contents = yield* Schema.decodeEffect(ContentsJson)(
				yield* held(listing)
			);

			const saved = isPersonalWork(request.work)
				? ["sentences.json", "meta.json"]
				: [];

			const marks = yield* Effect.forEach(
				[
					...saved,
					...contents.sections.map((section) =>
						path.join("text", section.path)
					),
				],
				(name) => markOf(path.join(folder, name)),
				{ concurrency: 8 }
			);

			return {
				contents,
				stamp: yield* digestOf([listed, ...marks].join("\n")),
			};
		});

		const stamp = Effect.fn("SpeechText.stamp")((request: SpeechRequest) =>
			survey(request).pipe(
				Effect.map((surveyed) => surveyed.stamp),
				Effect.option
			)
		);

		const savedSentences = Effect.fnUntraced(function* (folder: string) {
			const saved = yield* Schema.decodeEffect(SentencesJson)(
				yield* held(path.join(folder, "sentences.json"))
			);

			const meta = yield* Schema.decodeEffect(RevisionJson)(
				yield* held(path.join(folder, "meta.json"))
			);

			return saved.revision === meta.revision
				? saved.sentences
				: yield* changing;
		});

		const markedSentences = Effect.fnUntraced(function* (
			folder: string,
			contents: Contents
		) {
			const sentences: Array<MarkedSentence> = [];

			for (const section of contents.sections) {
				const found = sentencesIn(
					yield* held(path.join(folder, "text", section.path)),
					"ps-"
				);

				if (Option.isNone(found)) {
					return yield* unreadable(
						"its own markup clashes with its sentence markers"
					);
				}

				if (found.value.length !== section.sentences) {
					return yield* unreadable(
						"its sentences do not match its reading copy"
					);
				}

				for (const { id, text } of found.value) {
					sentences.push({ key: `${section.path}#${id}`, text });
				}
			}

			return sentences;
		});

		const read = Effect.fn("SpeechText.read")(
			function* (request: SpeechRequest) {
				const folder = folderOf(request);

				const isHere = yield* fs
					.exists(path.join(folder, "contents.json"))
					.pipe(Effect.orElseSucceed(() => true));

				if (!isHere) {
					return yield* new NothingToRead();
				}

				const { contents, stamp: before } = yield* survey(request);

				if (contents.sections.length === 0) {
					return yield* unreadable("it has no text to read aloud");
				}

				const sentences = isPersonalWork(request.work)
					? yield* savedSentences(folder)
					: yield* markedSentences(folder, contents);

				const counted = contents.sections.reduce(
					(total, section) => total + section.sentences,
					0
				);

				if (sentences.length === 0 || sentences.length !== counted) {
					return yield* unreadable(
						"its sentences do not match its reading copy"
					);
				}

				const after = yield* stamp(request);

				if (!Option.contains(after, before)) {
					return yield* changing;
				}

				const revision = yield* digestOf(
					sentences.map(({ key, text }) => `${key}\0${text}`).join("\n")
				);

				return {
					revision,
					stamp: before,
					recorded: contents.audio !== null,
					sentences,
				};
			},
			Effect.tapErrorTag("SchemaError", () =>
				Effect.logWarning("a reading copy's sentences could not be decoded")
			),
			Effect.catchTag("SchemaError", () =>
				Effect.fail(unreadable("its text could not be read"))
			)
		);

		return { stamp, read };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
