import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { AlignRequest } from "@prosody/domain/Narration/Aligner.external";
import { Effect, FileSystem, Path, Queue, Schema } from "effect";

import { nameOf, Pending, PendingFolder } from "../src/Pending.ts";

const work = WorkId.make("w-0123456789ab");

const shelfmark = Shelfmark.make("Homer/The Odyssey");

const alignment = (attempt: number) => ({
	work,
	attempt,
	shelfmark,
	text: "The Odyssey - Homer.epub",
	audio: "Homer - The Odyssey.m4b",
});

const copying = (attempt: number) => ({
	work,
	attempt,
	shelfmark,
	kind: "text" as const,
	file: "The Odyssey - Homer.epub",
});

const shelving = {
	grab: GrabId.make("w-0123456789ab.1"),
	work,
	kind: "text" as const,
	payload: "The Odyssey",
	shelfmark,
};

const encodeAlignment = Schema.encodeEffect(
	Schema.fromJsonString(AlignRequest)
);

const pendingIn = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;

	const folder = yield* fs.makeTempDirectoryScoped({
		prefix: "prosody-pending-",
	});

	const pending = yield* Effect.provideService(
		Pending.make,
		PendingFolder,
		folder
	);

	return { folder, pending };
});

const filesIn = Effect.fnUntraced(function* (folder: string) {
	const fs = yield* FileSystem.FileSystem;

	return (yield* fs.readDirectory(folder)).toSorted();
});

layer(NodeServices.layer)("the press's queue", (it) => {
	it.effect("names each alignment by its work and attempt", () =>
		Effect.sync(() => {
			assert.strictEqual(nameOf(alignment(3)), "w-0123456789ab.3.json");
			assert.strictEqual(nameOf(copying(3)), "w-0123456789ab.3.copy.json");
			assert.strictEqual(nameOf(shelving), "w-0123456789ab.1.shelve.json");
		})
	);

	it.effect("keeps a second alignment of the same work", () =>
		Effect.gen(function* () {
			const { folder, pending } = yield* pendingIn;

			yield* pending.enqueue(alignment(1));
			yield* pending.enqueue(alignment(2));

			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [
				alignment(1),
				alignment(2),
			]);
			assert.deepStrictEqual(yield* filesIn(folder), [
				"w-0123456789ab.1.json",
				"w-0123456789ab.2.json",
			]);
		})
	);

	it.effect("drops a request it already holds", () =>
		Effect.gen(function* () {
			const { pending } = yield* pendingIn;

			yield* pending.enqueue(alignment(1));
			yield* pending.enqueue(alignment(1));

			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [
				alignment(1),
			]);
		})
	);

	it.effect("forgets a request once it is done", () =>
		Effect.gen(function* () {
			const { folder, pending } = yield* pendingIn;

			yield* pending.enqueue(alignment(1));
			yield* Queue.clear(pending.waiting);
			yield* pending.done(alignment(1));

			assert.deepStrictEqual(yield* filesIn(folder), []);

			yield* pending.enqueue(alignment(1));

			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [
				alignment(1),
			]);
		})
	);

	it.effect("puts shelving in its own queue", () =>
		Effect.gen(function* () {
			const { pending } = yield* pendingIn;

			yield* pending.enqueue(shelving);
			yield* pending.enqueue(copying(1));

			assert.deepStrictEqual(yield* Queue.clear(pending.shelving), [shelving]);
			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [copying(1)]);
		})
	);

	it.effect("resumes copies before alignments, and older attempts first", () =>
		Effect.gen(function* () {
			const { folder, pending } = yield* pendingIn;

			yield* pending.enqueue(alignment(10));
			yield* pending.enqueue(alignment(2));
			yield* pending.enqueue(copying(2));

			const resumed = yield* Effect.provideService(
				Pending.make,
				PendingFolder,
				folder
			);

			yield* resumed.resume;

			assert.deepStrictEqual(yield* Queue.clear(resumed.waiting), [
				copying(2),
				alignment(2),
				alignment(10),
			]);
		})
	);

	it.effect(
		"resumes an alignment saved under its work alone, then saves it under its attempt",
		() =>
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const { folder, pending } = yield* pendingIn;

				yield* fs.writeFileString(
					path.join(folder, "w-0123456789ab.json"),
					yield* encodeAlignment(alignment(4))
				);

				yield* pending.resume;

				assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [
					alignment(4),
				]);
				assert.deepStrictEqual(yield* filesIn(folder), [
					"w-0123456789ab.4.json",
				]);

				yield* pending.done(alignment(4));

				assert.deepStrictEqual(yield* filesIn(folder), []);
			})
	);

	it.effect("passes over a file it cannot read", () =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			const { folder, pending } = yield* pendingIn;

			yield* fs.writeFileString(path.join(folder, "w-0.1.json"), "{");
			yield* fs.writeFileString(
				path.join(folder, nameOf(alignment(1))),
				yield* encodeAlignment(alignment(1))
			);

			yield* pending.resume;

			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [
				alignment(1),
			]);
		})
	);
});
