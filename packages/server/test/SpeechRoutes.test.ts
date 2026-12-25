import { BunFileSystem } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { importOf, PersonalWorkId } from "@prosody/domain/Import/Import.id";
import { ReaderId } from "@prosody/domain/Reader.id";
import { SpeechVersion, SpeechWorkId } from "@prosody/domain/Reading/Speech";
import type {
	SpeechRequest,
	SpeechStatus,
} from "@prosody/domain/Reading/Speech";
import { Effect, Fiber, FileSystem, Layer, Option, Ref } from "effect";
import {
	Etag,
	HttpClient,
	HttpClientResponse,
	HttpPlatform,
	HttpServerRequest,
	HttpServerResponse,
} from "effect/http";
import { TestClock } from "effect/testing";

import type { Authenticated } from "../src/AuthStore.ts";
import { AuthStoreError } from "../src/AuthStore.ts";
import { CopiesRoot } from "../src/Copies.ts";
import { ImportOwnership } from "../src/ImportRoutes.ts";
import {
	PressSpeech,
	SpeechRefused,
	SpeechUnavailable,
} from "../src/PressSpeech.ts";
import { isCrossSite, Sessions } from "../src/Session.ts";
import { SpeechRoutes } from "../src/SpeechRoutes.ts";

const alice = ReaderId.make("u-alice");

const bob = ReaderId.make("u-bob");

const personal = PersonalWorkId.make("w-p0123456789ab");

const shared = "w-0123456789ab";

const version = SpeechVersion.make("0123456789abcdef");

const stale = "fedcba9876543210";

const signedInAs = (
	reader: ReaderId,
	role: "admin" | "reader"
): Authenticated => ({
	user: {
		id: reader,
		username: reader,
		displayName: reader,
		role,
		createdAt: 0,
	},
	session: {
		id: `s-${reader}`,
		userId: reader,
		device: "A browser",
		createdAt: 0,
		lastSeenAt: 0,
		expiresAt: 1,
	},
});

const FakeSessions = Layer.succeed(
	Sessions,
	Sessions.of({
		authenticate: (headers) => {
			if (headers.authorization === "Bearer broken") {
				return Effect.fail(new AuthStoreError({ reason: "no database" }));
			}

			if (headers.authorization === "Bearer bob") {
				return Effect.succeedSome(signedInAs(bob, "admin"));
			}

			return headers.authorization === "Bearer alice" ||
				(headers.cookie === "alice" && !isCrossSite(headers))
				? Effect.succeedSome(signedInAs(alice, "reader"))
				: Effect.succeedNone;
		},
	})
);

const FakeOwnership = Layer.succeed(
	ImportOwnership,
	ImportOwnership.of({
		owns: (reader, work) =>
			Effect.succeed(importOf(reader, work) === importOf(alice, personal)),
		activeWorks: () => Effect.succeed([]),
	})
);

const wanted = Ref.makeUnsafe<ReadonlyArray<string>>([]);

const noted = (from: Option.Option<string>) =>
	Ref.update(wanted, (held) => [...held, ...Option.toArray(from)]);

const calls = Ref.makeUnsafe<ReadonlyArray<readonly [string, SpeechRequest]>>(
	[]
);

const asked = (name: string, status: SpeechStatus) => (about: SpeechRequest) =>
	Effect.as(
		Ref.update(calls, (held) => [...held, [name, about] as const]),
		status
	);

const idle: SpeechStatus = {
	state: "none",
	done: 0,
	total: 0,
	version: null,
	reason: null,
};

const ready: SpeechStatus = {
	state: "ready",
	done: 4,
	total: 4,
	version,
	reason: null,
};

const running: SpeechStatus = { ...idle, state: "running", total: 4 };

const held = Ref.makeUnsafe<
	Effect.Effect<SpeechStatus, SpeechRefused | SpeechUnavailable>
>(Effect.succeed(ready));

const FakePress = Layer.succeed(
	PressSpeech,
	PressSpeech.of({
		status: (about, from) =>
			about.reader === bob
				? asked("status", idle)(about)
				: Effect.andThen(
						Effect.andThen(noted(from), asked("status", idle)(about)),
						Effect.flatten(Ref.get(held))
					),
		start: (about, from) =>
			about.reader === bob
				? Effect.fail(new SpeechRefused({ status: 429, error: "Wait" }))
				: Effect.andThen(
						noted(from),
						asked("start", { ...idle, state: "queued", total: 4 })(about)
					),
		remove: (about) =>
			about.reader === bob
				? Effect.fail(new SpeechUnavailable({ reason: "down" }))
				: asked("remove", idle)(about),
	})
);

const Stand = Layer.unwrap(
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;

		const root = yield* fs.makeTempDirectoryScoped({
			prefix: "prosody-speech-routes-",
		});

		for (const work of [personal, shared]) {
			const folder = `${root}/.private/speech/${alice}/${work}`;

			yield* fs.makeDirectory(`${folder}/${version}`, { recursive: true });
			yield* fs.writeFileString(`${folder}/speech.json`, "{}");
			yield* fs.writeFileString(`${folder}/${version}/voice.m4a`, "0123456789");
			yield* fs.writeFileString(`${folder}/${version}/timeline.json`, "[]");
			yield* fs.makeDirectory(`${folder}/${stale}`);
			yield* fs.writeFileString(`${folder}/${stale}/voice.m4a`, "stale");
			yield* fs.writeFileString(`${folder}/${stale}/timeline.json`, "[]");
		}

		const making = `${root}/.private/speech/.making/${stale}`;

		yield* fs.makeDirectory(`${making}/whole`, { recursive: true });
		yield* fs.writeFileString(`${making}/plan.json`, "{}");
		yield* fs.writeFileString(`${making}/3.m4a`, "passage");
		yield* fs.writeFileString(`${making}/3.json`, "[]");
		yield* fs.writeFileString(`${making}/voice.m4a`, "unfinished");
		yield* fs.writeFileString(`${making}/passage.partial.m4a`, "draft");

		const base = Layer.mergeAll(
			BunFileSystem.layer,
			Etag.layerWeak,
			FakeSessions,
			FakeOwnership,
			FakePress,
			Layer.succeed(CopiesRoot, root)
		);

		return SpeechRoutes.layer.pipe(
			Layer.provideMerge(HttpPlatform.layer.pipe(Layer.provideMerge(base)))
		);
	})
).pipe(Layer.provide(BunFileSystem.layer));

const AS_ALICE = {
	authorization: "Bearer alice",
};

const ask = Effect.fn("ask")(function* (
	method: string,
	path: string,
	headers: Record<string, string> = AS_ALICE
) {
	const routes = yield* SpeechRoutes;

	return yield* Effect.provideService(
		routes.fetch,
		HttpServerRequest.HttpServerRequest,
		HttpServerRequest.fromWeb(
			new Request(`http://localhost${path}`, { method, headers })
		)
	);
});

const textOf = (response: HttpServerResponse.HttpServerResponse) =>
	Effect.promise(async () => await HttpServerResponse.toWeb(response).text());

layer(Stand)("generated speech routes", (test) => {
	test.effect("take the reader from the session alone", () =>
		Effect.gen(function* () {
			yield* Ref.set(calls, []);

			const started = yield* ask("POST", `/speech/${personal}`);

			assert.strictEqual(started.status, 200);
			assert.strictEqual(started.headers["cache-control"], "private, no-store");
			assert.strictEqual(
				yield* textOf(started),
				'{"state":"queued","done":0,"total":4,"version":null,"reason":null}'
			);

			yield* ask("GET", `/speech/${shared}`);
			yield* ask("DELETE", `/speech/${personal}`);

			assert.deepStrictEqual(yield* Ref.get(calls), [
				["start", { reader: alice, work: SpeechWorkId.make(personal) }],
				["status", { reader: alice, work: SpeechWorkId.make(shared) }],
				["remove", { reader: alice, work: SpeechWorkId.make(personal) }],
			]);
		})
	);

	test.effect("refuse a delayed change after an account switch", () =>
		Effect.gen(function* () {
			yield* Ref.set(calls, []);

			for (const method of ["POST", "DELETE"]) {
				const response = yield* ask(method, `/speech/${shared}`, {
					...AS_ALICE,
					"x-prosody-reader": bob,
				});

				assert.strictEqual(response.status, 409);
			}

			assert.deepStrictEqual(yield* Ref.get(calls), []);
		})
	);

	test.effect("refuse strangers, other sites and a broken account store", () =>
		Effect.gen(function* () {
			yield* Ref.set(calls, []);

			const path = `/speech/${personal}`;
			const stranger = yield* ask("GET", path, {});

			const otherSite = yield* ask("POST", path, {
				cookie: "alice",
				host: "read.example.com",
				origin: "https://other.example.com",
			});

			const broken = yield* ask("GET", path, {
				authorization: "Bearer broken",
			});

			assert.strictEqual(stranger.status, 401);
			assert.strictEqual(otherSite.status, 401);
			assert.strictEqual(broken.status, 503);
			assert.deepStrictEqual(yield* Ref.get(calls), []);
		})
	);

	test.effect("hide one reader's speech from another, admin or not", () =>
		Effect.gen(function* () {
			yield* Ref.set(calls, []);

			const asBob = { authorization: "Bearer bob" };

			for (const [method, path] of [
				["GET", `/speech/${personal}`],
				["POST", `/speech/${personal}`],
				["DELETE", `/speech/${personal}`],
				["GET", `/speech/${personal}/${version}/voice.m4a`],
				["HEAD", `/speech/${shared}/${version}/voice.m4a`],
				["GET", `/speech/${shared}/${version}/timeline.json`],
			] as const) {
				const response = yield* ask(method, path, asBob);

				assert.strictEqual(response.status, 404, `${method} ${path}`);
			}

			assert.deepStrictEqual(
				yield* Ref.get(calls),
				Array.from(
					{ length: 2 },
					() =>
						[
							"status",
							{ reader: bob, work: SpeechWorkId.make(shared) },
						] as const
				)
			);
			assert.strictEqual(
				(yield* ask("POST", `/speech/${shared}`, asBob)).status,
				429
			);
			assert.strictEqual(
				(yield* ask("DELETE", `/speech/${shared}`, asBob)).status,
				503
			);
		})
	);

	test.effect("serve the owner whole files and byte ranges", () =>
		Effect.gen(function* () {
			const audio = `/speech/${shared}/${version}/voice.m4a`;
			const whole = yield* ask("GET", audio);

			assert.strictEqual(whole.status, 200);
			assert.strictEqual(whole.headers["cache-control"], "private, no-store");
			assert.strictEqual(whole.headers["accept-ranges"], "bytes");
			assert.strictEqual(yield* textOf(whole), "0123456789");

			const part = yield* ask("GET", audio, {
				authorization: "Bearer alice",
				range: "bytes=2-5",
			});

			assert.strictEqual(part.status, 206);
			assert.strictEqual(part.headers["content-range"], "bytes 2-5/10");
			assert.strictEqual(yield* textOf(part), "2345");

			const past = yield* ask("GET", audio, {
				authorization: "Bearer alice",
				range: "bytes=10-",
			});

			assert.strictEqual(past.status, 416);

			const head = yield* ask("HEAD", audio);

			assert.strictEqual(head.status, 200);
			assert.strictEqual(head.headers["content-length"], "10");
			assert.strictEqual(head.headers["content-type"], "audio/mp4");

			const timeline = yield* ask(
				"GET",
				`/speech/${personal}/${version}/timeline.json`
			);

			assert.strictEqual(yield* textOf(timeline), "[]");
		})
	);

	test.effect("pass on where the listener is", () =>
		Effect.gen(function* () {
			yield* Ref.set(wanted, []);

			yield* ask("POST", `/speech/${shared}?from=one.xhtml%23ps-2`);
			yield* ask("GET", `/speech/${shared}?from=one.xhtml%23ps-3`);
			yield* ask("GET", `/speech/${shared}?from=`);
			yield* ask("GET", `/speech/${shared}`);

			assert.deepStrictEqual(yield* Ref.get(wanted), [
				"one.xhtml#ps-2",
				"one.xhtml#ps-3",
			]);
		})
	);

	test.effect("serve finished passages while the rest is made", () =>
		Effect.gen(function* () {
			const folder = `/speech/${shared}/${stale}`;

			yield* Ref.set(
				held,
				Effect.succeed({
					...running,
					making: { version: SpeechVersion.make(stale), made: [3] },
				})
			);

			const audio = yield* ask("GET", `${folder}/3.m4a`);

			assert.strictEqual(audio.status, 200);
			assert.strictEqual(audio.headers["content-type"], "audio/mp4");
			assert.strictEqual(audio.headers["cache-control"], "private, no-store");
			assert.strictEqual(yield* textOf(audio), "passage");
			assert.strictEqual(
				yield* textOf(yield* ask("GET", `${folder}/plan.json`)),
				"{}"
			);

			for (const path of [
				`${folder}/4.m4a`,
				`${folder}/03.m4a`,
				`${folder}/voice.m4a`,
				`${folder}/timeline.json`,
				`${folder}/passage.partial.m4a`,
				`/speech/${shared}/${version}/3.m4a`,
				`/speech/${shared}/${version}/voice.m4a`,
			]) {
				assert.strictEqual((yield* ask("GET", path)).status, 404, path);
			}

			assert.strictEqual(
				(yield* ask("GET", `${folder}/3.m4a`, {
					authorization: "Bearer bob",
				})).status,
				404
			);

			yield* Ref.set(held, Effect.succeed(ready));

			assert.strictEqual((yield* ask("GET", `${folder}/3.m4a`)).status, 404);
		}).pipe(Effect.ensuring(Ref.set(held, Effect.succeed(ready))))
	);

	test.effect("serve nothing the press does not vouch for", () =>
		Effect.gen(function* () {
			const audio = `/speech/${shared}/${version}/voice.m4a`;
			const { etag = "" } = (yield* ask("GET", audio)).headers;

			const asks = [
				["GET", {}],
				["HEAD", {}],
				["GET", { range: "bytes=2-5" }],
				["GET", { range: "bytes=10-" }],
				["GET", { "if-none-match": etag }],
				["HEAD", { "if-none-match": "*" }],
			] as const;

			assert.strictEqual(
				(yield* ask("GET", audio, { ...AS_ALICE, "if-none-match": etag }))
					.status,
				304
			);

			for (const [method, headers] of asks) {
				const response = yield* ask(
					method,
					`/speech/${shared}/${stale}/voice.m4a`,
					{ ...AS_ALICE, ...headers }
				);

				assert.strictEqual(response.status, 404);
			}

			for (const [answer, status] of [
				[Effect.succeed(idle), 404],
				[Effect.succeed(running), 404],
				[Effect.fail(new SpeechUnavailable({ reason: "down" })), 503],
			] as const) {
				yield* Ref.set(held, answer);

				for (const [method, headers] of asks) {
					const response = yield* ask(method, audio, {
						...AS_ALICE,
						...headers,
					});

					assert.strictEqual(response.status, status);
					assert.strictEqual(
						response.headers["cache-control"],
						"private, no-store"
					);
				}
			}
		}).pipe(Effect.ensuring(Ref.set(held, Effect.succeed(ready))))
	);

	test.effect("answer only the exact paths and methods", () =>
		Effect.gen(function* () {
			for (const path of [
				"/speech/",
				"/speech/w-1",
				`/speech/${shared}/`,
				`/speech/${shared}/speech.json`,
				`/speech/${shared}/${version}`,
				`/speech/${shared}/${version}/`,
				`/speech/${shared}/${version}/speech.json`,
				`/speech/${shared}/${version}/%2e%2e%2fspeech.json`,
				`/speech/${shared}/..%2f${shared}/voice.m4a`,
				`/speech/${shared}/ffffffffffffffff/voice.m4a`,
				`/speech/${shared}/${version}/voice.m4a/more`,
			]) {
				const response = yield* ask("GET", path);

				assert.strictEqual(response.status, 404, path);
				assert.strictEqual(
					response.headers["cache-control"],
					"private, no-store"
				);
			}

			assert.strictEqual((yield* ask("PUT", `/speech/${shared}`)).status, 405);
			assert.strictEqual(
				(yield* ask("POST", `/speech/${shared}/${version}/voice.m4a`)).status,
				405
			);
		})
	);
});

const about = { reader: alice, work: SpeechWorkId.make(shared) };

const pressAnswering = (
	answer: () => Effect.Effect<Response>
): Layer.Layer<PressSpeech> =>
	PressSpeech.layer.pipe(
		Layer.provide(
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make((request) =>
					Effect.map(answer(), (response) =>
						HttpClientResponse.fromWeb(request, response)
					)
				)
			)
		)
	);

layer(
	PressSpeech.layer.pipe(
		Layer.provide(
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make((request, url) =>
					Effect.succeed(
						HttpClientResponse.fromWeb(
							request,
							Response.json({ ...idle, reason: url.search })
						)
					)
				)
			)
		)
	)
)("a listening reader", (test) => {
	test.effect("is told to the press", () =>
		Effect.gen(function* () {
			const press = yield* PressSpeech;
			const from = Option.some("one.xhtml#ps-2");

			assert.strictEqual(
				(yield* press.status(about, from)).reason,
				"?from=one.xhtml%23ps-2"
			);
			assert.strictEqual((yield* press.start(about, Option.none())).reason, "");
		})
	);
});

layer(pressAnswering(() => Effect.never))("a silent press", (test) => {
	test.effect("is given up on", () =>
		Effect.gen(function* () {
			const press = yield* PressSpeech;

			const waiting = yield* Effect.forkChild(
				Effect.flip(press.status(about, Option.none())),
				{ startImmediately: true }
			);

			yield* TestClock.adjust("15 seconds");

			assert.strictEqual(
				(yield* Fiber.join(waiting))._tag,
				"SpeechUnavailable"
			);
		})
	);
});

layer(
	pressAnswering(() =>
		Effect.succeed(Response.json({ error: "Full" }, { status: 507 }))
	)
)("a press with no room", (test) => {
	test.effect("is quoted in its own words", () =>
		Effect.gen(function* () {
			const press = yield* PressSpeech;
			const refusal = yield* Effect.flip(press.start(about, Option.none()));

			assert.deepStrictEqual(
				refusal,
				new SpeechRefused({ status: 507, error: "Full" })
			);
		})
	);
});

layer(pressAnswering(() => Effect.succeed(new Response("<html>"))))(
	"a press that makes no sense",
	(test) => {
		test.effect("counts as unavailable", () =>
			Effect.gen(function* () {
				const press = yield* PressSpeech;
				const refusal = yield* Effect.flip(press.remove(about));

				assert.strictEqual(refusal._tag, "SpeechUnavailable");
			})
		);
	}
);
