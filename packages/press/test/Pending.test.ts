import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { GrabId } from "@prosody/domain/Acquisition/Grab.id";
import { Shelfmark } from "@prosody/domain/Library/Shelfmark";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { AlignRequest } from "@prosody/domain/Narration/Aligner.external";
import { Deferred, Effect, FileSystem, Path, Queue, Schema } from "effect";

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

			assert.deepStrictEqual(yield* Queue.clear(pending.preparing), [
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

			assert.deepStrictEqual(yield* Queue.clear(pending.preparing), [
				alignment(1),
			]);
		})
	);

	it.effect("forgets a request once it is done", () =>
		Effect.gen(function* () {
			const { folder, pending } = yield* pendingIn;

			yield* pending.enqueue(alignment(1));
			yield* Queue.clear(pending.preparing);
			yield* pending.done(alignment(1));

			assert.deepStrictEqual(yield* filesIn(folder), []);

			yield* pending.enqueue(alignment(1));

			assert.deepStrictEqual(yield* Queue.clear(pending.preparing), [
				alignment(1),
			]);
		})
	);

	it.effect("prepares an alignment before it waits its turn", () =>
		Effect.gen(function* () {
			const { folder, pending } = yield* pendingIn;
			const prepared: Array<number> = [];

			yield* pending.enqueue(alignment(1));

			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), []);

			yield* pending.enqueue(alignment(1));
			yield* pending.prepareNext(({ attempt }) =>
				Effect.sync(() => {
					prepared.push(attempt);
				})
			);

			assert.deepStrictEqual(prepared, [1]);
			assert.strictEqual(yield* Queue.size(pending.preparing), 0);
			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [
				alignment(1),
			]);
			assert.deepStrictEqual(yield* filesIn(folder), ["w-0123456789ab.1.json"]);
		})
	);

	it.effect("still aligns a pair it could not prepare", () =>
		Effect.gen(function* () {
			const { pending } = yield* pendingIn;

			yield* pending.enqueue(alignment(1));
			yield* pending.prepareNext(() => Effect.fail("its text is unreadable"));

			assert.deepStrictEqual(yield* Queue.clear(pending.waiting), [
				alignment(1),
			]);
		})
	);

	it.effect("prepares the next pairs while a long alignment runs", () =>
		Effect.gen(function* () {
			const { pending } = yield* pendingIn;
			const prepared: Array<number> = [];
			const isAligning = yield* Deferred.make<boolean>();

			yield* pending
				.prepareNext(({ attempt }) =>
					Effect.sync(() => {
						prepared.push(attempt);
					})
				)
				.pipe(Effect.forever, Effect.forkScoped);

			yield* Queue.take(pending.waiting).pipe(
				Effect.andThen(Deferred.succeed(isAligning, true)),
				Effect.andThen(Effect.never),
				Effect.forkScoped
			);

			yield* pending.enqueue(alignment(1));
			yield* Deferred.await(isAligning);
			yield* pending.enqueue(alignment(2));
			yield* pending.enqueue(alignment(3));

			assert.deepStrictEqual(yield* Queue.takeN(pending.waiting, 2), [
				alignment(2),
				alignment(3),
			]);
			assert.deepStrictEqual(prepared, [1, 2, 3]);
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

			assert.deepStrictEqual(yield* Queue.clear(resumed.waiting), [copying(2)]);
			assert.deepStrictEqual(yield* Queue.clear(resumed.preparing), [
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

				assert.deepStrictEqual(yield* Queue.clear(pending.preparing), [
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

			assert.deepStrictEqual(yield* Queue.clear(pending.preparing), [
				alignment(1),
			]);
		})
	);
});
