import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Aligner, NothingAligned } from "@prosody/aligner/Aligner";
import type { Pair } from "@prosody/aligner/Aligner";
import { Audio } from "@prosody/aligner/Audio";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Contents } from "@prosody/domain/Reading/Copy";
import {
	Deferred,
	Effect,
	Fiber,
	FileSystem,
	Option,
	Path,
	Schema,
	Stream,
} from "effect";

import { Covers } from "../src/Covers.ts";
import { Pages, Undrawable } from "../src/Pages.ts";
import {
	CopiesFolder,
	LibraryFolder,
	ReadingCopies,
} from "../src/ReadingCopies.ts";

const work = WorkId.make("w-0123456789ab");

const shelfmark = Shelfmark.make("Homer/The Odyssey");

const request = {
	work,
	attempt: 1,
	shelfmark,
	text: "odyssey.epub",
	audio: "odyssey.m4b",
};

const SECTIONS = [{ path: "ch1.xhtml", title: "Book I", sentences: 2 }];

const CHAPTERS = [
	{ title: "One", start: 0, end: 30 },
	{ title: "Two", start: 30, end: 60 },
];

const MARKED = {
	sentences: 2,
	sections: SECTIONS,
	cover: "cover.png",
	assets: ["art.png"],
};

const unused = (name: string) => Effect.die(`${name} is not stubbed`);

interface Bench {
	heard: number;
	isFound: boolean;
	chapters: typeof CHAPTERS;
	during: Effect.Effect<unknown>;
}

const decodeContents = Schema.decodeEffect(Schema.fromJsonString(Contents));

const benchIn = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const path = yield* Path.Path;

	const root = yield* fs.makeTempDirectoryScoped({
		prefix: "prosody-copies-",
	});

	const library = path.join(root, "library");
	const copies = path.join(root, "copies");
	const folder = path.join(copies, work);

	const put = Effect.fnUntraced(function* (file: string, text: string) {
		yield* fs.makeDirectory(path.dirname(file), { recursive: true });
		yield* fs.writeFileString(file, text);
	});

	yield* put(path.join(library, "ebooks", shelfmark, request.text), "epub");
	yield* put(
		path.join(library, "audiobooks", shelfmark, request.audio),
		"audio"
	);

	const bench: Bench = {
		heard: 4,
		isFound: true,
		chapters: CHAPTERS,
		during: Effect.void,
	};

	const mark = Effect.fnUntraced(function* (epub: string, text: string) {
		const written = yield* fs.readFileString(epub);

		yield* put(path.join(text, "ch1.xhtml"), `marked ${written}`);
		yield* put(path.join(text, "cover.png"), "picture");

		return MARKED;
	});

	const align = Effect.fnUntraced(function* (pair: Pair) {
		yield* bench.during;

		if (!bench.isFound) {
			return yield* new NothingAligned();
		}

		yield* fs.writeFileString(pair.copy, "copy");
		yield* fs.writeFileString(pair.timeline, "[]");
		yield* fs.writeFileString(pair.emissions ?? "", "heard");

		const marked = yield* mark(pair.epub, pair.text ?? "");

		return {
			...marked,
			aligned: 2,
			entries: [],
			checked: 4,
			heard: bench.heard,
		};
	});

	const made = yield* ReadingCopies.make.pipe(
		Effect.provideService(LibraryFolder, library),
		Effect.provideService(CopiesFolder, copies),
		Effect.provideService(
			Aligner,
			Aligner.of({
				align,
				mark,
			})
		),
		Effect.provideService(
			Audio,
			Audio.of({
				probe: () =>
					Effect.succeed({ codec: "aac", profile: "LC", seconds: 60 }),
				chapters: () => Effect.sync(() => bench.chapters),
				samples: () => Stream.empty,
				clip: () => unused("clip"),
			})
		),
		Effect.provideService(
			Covers,
			Covers.of({
				make: (source, into) =>
					fs.writeFileString(path.join(into, "cover.jpg"), source).pipe(
						Effect.as(Option.some("cover.jpg")),
						Effect.orElseSucceed(() => Option.none<string>())
					),
			})
		),
		Effect.provideService(
			Pages,
			Pages.of({
				draw: () => Effect.fail(new Undrawable({ reason: "none" })),
				headings: () => Effect.succeed([]),
				about: () => Effect.fail(new Undrawable({ reason: "none" })),
				layout: () => Effect.fail(new Undrawable({ reason: "none" })),
			})
		)
	);

	const read = (file: string) => fs.readFileString(path.join(folder, file));

	return {
		bench,
		folder,
		library,
		copies: made,
		read,
		put,
		contents: Effect.flatMap(read("contents.json"), decodeContents),
		files: Effect.map(fs.readDirectory(folder), (names) => names.toSorted()),
	};
});

const PREPARED = ["audio", "contents.json", "cover.jpg", "text"];

const UNSYNCED = {
	audio: request.audio,
	sections: SECTIONS,
	chapters: CHAPTERS,
	cover: "cover.jpg",
	pictures: [],
	headings: [],
	assets: ["art.png"],
	synced: false,
};

layer(NodeServices.layer)("a pair's reading copy", (it) => {
	it.effect("is ready to read and to hear before it is aligned", () =>
		Effect.gen(function* () {
			const { copies, contents, files, read } = yield* benchIn;

			assert.deepStrictEqual(yield* copies.prepare(request), {
				sections: 1,
				chapters: 2,
			});
			assert.deepStrictEqual(yield* contents, UNSYNCED);
			assert.deepStrictEqual(yield* files, PREPARED);
			assert.strictEqual(yield* read("text/ch1.xhtml"), "marked epub");
			assert.strictEqual(yield* read("audio/odyssey.m4b"), "audio");
			assert.match(yield* read("cover.jpg"), /text\/cover\.png$/u);
		})
	);

	it.effect("has one chapter as long as its audio when none are marked", () =>
		Effect.gen(function* () {
			const { bench, copies, contents } = yield* benchIn;

			bench.chapters = [];

			yield* copies.prepare(request);

			assert.deepStrictEqual((yield* contents).chapters, [
				{ title: "", start: 0, end: 60 },
			]);
		})
	);

	it.effect("stays whole while it is aligned, and is then synced", () =>
		Effect.gen(function* () {
			const { bench, copies, contents, files, read } = yield* benchIn;
			const isStarted = yield* Deferred.make<boolean>();
			const isHeard = yield* Deferred.make<boolean>();

			bench.during = Effect.andThen(
				Deferred.succeed(isStarted, true),
				Deferred.await(isHeard)
			);

			yield* copies.prepare(request);

			const aligning = yield* Effect.forkScoped(copies.make(request));

			yield* Deferred.await(isStarted);

			assert.deepStrictEqual(yield* contents, UNSYNCED);
			assert.includeMembers([...(yield* files)], PREPARED);
			assert.strictEqual(yield* read("text/ch1.xhtml"), "marked epub");
			assert.strictEqual(yield* read("audio/odyssey.m4b"), "audio");

			yield* Deferred.succeed(isHeard, true);

			assert.deepStrictEqual(yield* Fiber.join(aligning), {
				sentences: 2,
				matched: 2,
				checked: 4,
				heard: 4,
			});
			assert.deepStrictEqual(yield* contents, {
				...UNSYNCED,
				chapters: [],
				synced: true,
			});
			assert.deepStrictEqual(yield* files, [
				"audio",
				"contents.json",
				"cover.jpg",
				"heard-5.emissions",
				"text",
				"timeline.json",
				`${work}.epub`,
			]);
		})
	);

	it.effect("can still be read and heard when no sentence is found", () =>
		Effect.gen(function* () {
			const { bench, copies, contents, files } = yield* benchIn;

			bench.isFound = false;

			yield* copies.prepare(request);

			const failed = yield* Effect.flip(copies.make(request));

			assert.strictEqual(failed.reason, "no sentence was found in the audio");
			assert.deepStrictEqual(yield* contents, UNSYNCED);
			assert.deepStrictEqual(yield* files, PREPARED);
		})
	);

	it.effect("can still be read and heard when the spot check fails", () =>
		Effect.gen(function* () {
			const { bench, copies, contents, files, read } = yield* benchIn;

			bench.heard = 2;

			yield* copies.prepare(request);

			const failed = yield* Effect.flip(copies.make(request));

			assert.match(failed.reason, /only 2 of 4 sentences/u);
			assert.deepStrictEqual(yield* contents, UNSYNCED);
			assert.deepStrictEqual(yield* files, [
				"audio",
				"contents.json",
				"cover.jpg",
				"heard-5.emissions",
				"text",
			]);
			assert.strictEqual(yield* read("text/ch1.xhtml"), "marked epub");
		})
	);

	it.effect("is aligned from the library when it could not be prepared", () =>
		Effect.gen(function* () {
			const { copies, contents } = yield* benchIn;

			yield* copies.make(request);

			assert.isTrue((yield* contents).synced);
		})
	);

	it.effect("opens unsynced again while it is aligned again", () =>
		Effect.gen(function* () {
			const { copies, contents, files } = yield* benchIn;

			yield* copies.prepare(request);
			yield* copies.make(request);
			yield* copies.prepare({ ...request, attempt: 2 });

			assert.deepStrictEqual(yield* contents, UNSYNCED);
			assert.include(yield* files, "heard-5.emissions");
			assert.include(yield* files, "timeline.json");
		})
	);

	it.effect("takes the place of the copy of one edition", () =>
		Effect.gen(function* () {
			const { copies, contents, files } = yield* benchIn;

			const alone = {
				work,
				attempt: 1,
				shelfmark,
				kind: "audio" as const,
				file: request.audio,
			};

			yield* copies.copy(alone);

			assert.deepStrictEqual((yield* contents).sections, []);
			assert.isTrue((yield* contents).synced);

			yield* copies.prepare(request);
			yield* copies.copy(alone);

			assert.deepStrictEqual(yield* contents, UNSYNCED);
			assert.deepStrictEqual(yield* files, PREPARED);
		})
	);

	it.effect("keeps what it had when the pair cannot be prepared", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const { copies, contents, files, library } = yield* benchIn;

			yield* copies.prepare(request);
			yield* fs.remove(path.join(library, "ebooks", shelfmark, request.text));
			yield* Effect.flip(copies.prepare(request));

			assert.deepStrictEqual(yield* contents, UNSYNCED);
			assert.deepStrictEqual(yield* files, PREPARED);
		})
	);

	it.effect("copies its audio again only once the library's has changed", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const { copies, folder, library, read } = yield* benchIn;
			const source = path.join(library, "audiobooks", shelfmark, request.audio);
			const audio = path.join(folder, "audio", request.audio);

			yield* copies.prepare(request);

			const { ino } = yield* fs.stat(audio);

			yield* copies.make(request);

			assert.deepStrictEqual((yield* fs.stat(audio)).ino, ino);

			yield* fs.writeFileString(source, "another reading");
			yield* fs.utimes(source, 1000, 1000);
			yield* copies.prepare(request);

			assert.strictEqual(yield* read("audio/odyssey.m4b"), "another reading");
		})
	);
});
