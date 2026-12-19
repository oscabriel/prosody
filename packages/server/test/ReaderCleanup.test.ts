import { assert, layer } from "@effect/vitest";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Context, Effect, Fiber, Layer, Option, Queue, Ref } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { AuthStore, AuthStoreError } from "../src/AuthStore.ts";
import {
	CLEANUP_EVERY,
	PressImportClient,
	ReaderCleanup,
	RECLAIM_TIMEOUT,
} from "../src/PressImporter.ts";
import { FakeAuthStore } from "./FakeAuthStore.ts";

const BEA = ReaderId.make("u-00000000000b");

class Stand extends Context.Service<Stand>()("@prosody/server/test/Stand", {
	make: Effect.gen(function* () {
		return {
			asked: yield* Queue.unbounded<string>(),
			looked: yield* Queue.unbounded<"looked">(),
			finished: yield* Queue.unbounded<ReaderId>(),
			answers: yield* Ref.make<ReadonlyMap<string, Effect.Effect<number>>>(
				new Map()
			),
			isStoreDown: yield* Ref.make(false),
		};
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

const WatchedStore = Layer.effect(
	AuthStore,
	Effect.gen(function* () {
		const store = yield* AuthStore;
		const stand = yield* Stand;

		return {
			...store,
			pendingCleanups: Effect.gen(function* () {
				if (yield* Ref.get(stand.isStoreDown)) {
					return yield* new AuthStoreError({ reason: "the store is down" });
				}

				return yield* store.pendingCleanups;
			}).pipe(Effect.ensuring(Queue.offer(stand.looked, "looked"))),
			finishCleanup: (reader: ReaderId) =>
				store
					.finishCleanup(reader)
					.pipe(Effect.tap(Queue.offer(stand.finished, reader))),
		};
	})
).pipe(Layer.provide(FakeAuthStore));

const PressStand = Layer.effect(
	HttpClient.HttpClient,
	Effect.gen(function* () {
		const stand = yield* Stand;

		return HttpClient.make((request) =>
			Effect.gen(function* () {
				const answers = yield* Ref.get(stand.answers);
				const reader = request.url.split("/").at(-1) ?? "";

				yield* Queue.offer(stand.asked, `${request.method} ${request.url}`);

				const status = yield* answers.get(reader) ?? Effect.succeed(204);

				return HttpClientResponse.fromWeb(
					request,
					new Response(null, { status })
				);
			})
		);
	})
);

const Cleanup = ReaderCleanup.layer.pipe(
	Layer.provideMerge(Layer.effect(PressImportClient, PressImportClient.make)),
	Layer.provide(PressStand),
	Layer.provideMerge(WatchedStore),
	Layer.provideMerge(Stand.layer)
);

const join = (subject: string) =>
	AuthStore.use((store) =>
		store.upsertOidcUser({
			issuer: "https://id.example.com",
			subject,
			usernameHint: subject,
			displayName: subject,
			groups: Option.none(),
			adminGroup: "admins",
		})
	);

const answering = (reader: ReaderId, status: Effect.Effect<number>) =>
	Stand.use(({ answers }) => Ref.set(answers, new Map([[reader, status]])));

const working = ReaderCleanup.use(({ round }) =>
	Effect.forkChild(Effect.forever(round))
);

const routeOf = (reader: ReaderId) =>
	`DELETE http://prosody-press:3000/imports/reader/${reader}`;

layer(Cleanup, { buildPerTest: true })(
	"asking the press to clear a removed reader",
	(test) => {
		test.effect("believes only an empty 204", () =>
			Effect.gen(function* () {
				const press = yield* PressImportClient;

				for (const status of [200, 202, 400, 404, 500, 503]) {
					yield* answering(BEA, Effect.succeed(status));

					const refused = yield* Effect.flip(press.reclaimReader(BEA));

					assert.strictEqual(refused.reason, `press answered ${status}`);
				}

				yield* answering(BEA, Effect.succeed(204));
				yield* press.reclaimReader(BEA);
			})
		);

		test.effect("gives up on a press that never answers", () =>
			Effect.gen(function* () {
				const press = yield* PressImportClient;
				const { asked } = yield* Stand;

				yield* answering(BEA, Effect.never);

				const asking = yield* press
					.reclaimReader(BEA)
					.pipe(Effect.flip, Effect.forkChild);

				yield* Queue.take(asked);
				yield* TestClock.adjust(RECLAIM_TIMEOUT);

				const refused = yield* Fiber.join(asking);

				assert.strictEqual(refused.reason, "press did not answer in time");
			})
		);
	}
);

layer(Cleanup, { buildPerTest: true })(
	"clearing what removed readers leave behind",
	(test) => {
		test.effect("asks again until the press has cleared each reader", () =>
			Effect.gen(function* () {
				const store = yield* AuthStore;
				const { asked, finished } = yield* Stand;

				yield* join("ada");

				const bea = yield* join("bea");
				const cy = yield* join("cy");

				yield* answering(bea.id, Effect.succeed(500));
				yield* store.deleteUser(bea.id);
				yield* store.deleteUser(cy.id);
				yield* working;

				assert.strictEqual(yield* Queue.take(finished), cy.id);
				assert.deepStrictEqual(yield* Queue.takeAll(asked), [
					routeOf(bea.id),
					routeOf(cy.id),
				]);
				assert.deepStrictEqual(yield* store.pendingCleanups, [bea.id]);

				yield* TestClock.adjust(CLEANUP_EVERY);

				assert.deepStrictEqual(yield* Queue.takeAll(asked), [routeOf(bea.id)]);
				assert.deepStrictEqual(yield* store.pendingCleanups, [bea.id]);

				yield* answering(bea.id, Effect.succeed(204));
				yield* TestClock.adjust(CLEANUP_EVERY);

				assert.strictEqual(yield* Queue.take(finished), bea.id);
				assert.deepStrictEqual(yield* store.pendingCleanups, []);

				yield* Queue.clear(asked);
				yield* TestClock.adjust(CLEANUP_EVERY);

				assert.strictEqual(yield* Queue.size(asked), 0);
			})
		);

		test.effect("starts at once when a reader is removed", () =>
			Effect.gen(function* () {
				const store = yield* AuthStore;
				const cleanup = yield* ReaderCleanup;
				const { finished, looked } = yield* Stand;

				yield* join("ada");

				const bea = yield* join("bea");

				yield* working;
				yield* Queue.take(looked);
				yield* store.deleteUser(bea.id);
				yield* cleanup.wake;

				assert.strictEqual(yield* Queue.take(finished), bea.id);
				assert.deepStrictEqual(yield* store.pendingCleanups, []);
			})
		);

		test.effect("keeps looking after the sign-in database fails", () =>
			Effect.gen(function* () {
				const store = yield* AuthStore;
				const { asked, finished, isStoreDown, looked } = yield* Stand;

				yield* join("ada");

				const bea = yield* join("bea");

				yield* store.deleteUser(bea.id);
				yield* Ref.set(isStoreDown, true);
				yield* working;
				yield* Queue.take(looked);

				assert.strictEqual(yield* Queue.size(asked), 0);

				yield* Ref.set(isStoreDown, false);
				yield* TestClock.adjust(CLEANUP_EVERY);

				assert.strictEqual(yield* Queue.take(finished), bea.id);
			})
		);
	}
);
