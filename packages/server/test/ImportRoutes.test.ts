import { BunFileSystem } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { importOf, PersonalWorkId } from "@prosody/domain/Import/Import.id";
import {
	ImportDisplayMeta,
	MAX_IMPORT_BYTES,
	MAX_PDF_BYTES,
} from "@prosody/domain/Import/ImportMeta";
import type {
	StagedImport,
	StageImportRequest,
} from "@prosody/domain/Import/ImportMeta";
import { ReaderId } from "@prosody/domain/Reader.id";
import { Effect, FileSystem, Layer, Ref, Schema } from "effect";
import { Digest } from "effect/crypto";
import {
	Etag,
	HttpPlatform,
	HttpServerRequest,
	HttpServerResponse,
} from "effect/http";

import { ArticleNotCaptured, Articles } from "../src/Articles.ts";
import type { Authenticated } from "../src/AuthStore.ts";
import { AuthStoreError } from "../src/AuthStore.ts";
import { CopiesRoot } from "../src/Copies.ts";
import { ImportOwnership, ImportRoutes } from "../src/ImportRoutes.ts";
import {
	ImportStageRejected,
	PressImportClient,
} from "../src/PressImporter.ts";
import { Sessions } from "../src/Session.ts";

const alice = ReaderId.make("u-alice");

const bob = ReaderId.make("u-bob");

const admin = ReaderId.make("u-admin");

const aliceWork = PersonalWorkId.make("w-p0123456789ab");

const unknownWork = PersonalWorkId.make("w-pffffffffffff");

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
		authenticate: ({ authorization }) => {
			if (authorization === "Bearer broken") {
				return Effect.fail(new AuthStoreError({ reason: "no database" }));
			}

			if (authorization === "Bearer alice") {
				return Effect.succeedSome(signedInAs(alice, "reader"));
			}

			if (authorization === "Bearer bob") {
				return Effect.succeedSome(signedInAs(bob, "reader"));
			}

			if (authorization === "Bearer admin") {
				return Effect.succeedSome(signedInAs(admin, "admin"));
			}

			return Effect.succeedNone;
		},
	})
);

const owned = Ref.makeUnsafe<ReadonlySet<string>>(
	new Set([importOf(alice, aliceWork)])
);

const stagedCalls: Array<StageImportRequest> = [];

const FakeOwnership = Layer.succeed(
	ImportOwnership,
	ImportOwnership.of({
		owns: (reader, work) =>
			Ref.get(owned).pipe(Effect.map((set) => set.has(importOf(reader, work)))),
		activeWorks: (reader) =>
			Ref.get(owned).pipe(
				Effect.map((set) =>
					[...set].flatMap((entry) =>
						entry.startsWith(`${reader}:`)
							? [PersonalWorkId.make(entry.slice(reader.length + 1))]
							: []
					)
				)
			),
	})
);

const FakePressClient = Layer.succeed(
	PressImportClient,
	PressImportClient.of({
		stage: (request) => {
			stagedCalls.push(request);

			if (request.text.trim() === "") {
				return Effect.fail(
					new ImportStageRejected({
						status: 400,
						error: "nothing was provided to save",
					})
				);
			}

			const staged: StagedImport = {
				uploadId: "up-0123456789abcdef01234567",
				work: aliceWork,
				importId: importOf(request.reader, aliceWork),
				format: request.format,
				kind: request.kind,
				bytes: new TextEncoder().encode(request.text).byteLength,
				digest: "sha256:0000",
				preview: {
					title: request.title ?? "Untitled",
					byline: request.byline,
					source: request.source,
					excerpt: request.text.slice(0, 80),
					language: request.language,
					format: request.format,
					kind: request.kind,
					sections: 1,
					sentences: 1,
				},
			};

			return Effect.succeed(staged);
		},
		reclaimReader: () => Effect.void,
	})
);

const FakeArticles = Layer.succeed(
	Articles,
	Articles.of({
		capture: (link) =>
			link.startsWith("https://example.com/")
				? Effect.succeed({
						source: link,
						title: "On Walking Slowly",
						byline: "Clara Reed",
						language: "en",
						html: "<p>Every morning I walk.</p>",
						images: [{ path: "images/1.png", base64: "aGk=" }],
						missingImages: 2,
					})
				: Effect.fail(
						new ArticleNotCaptured({
							problem: link.includes("slow") ? "locked" : "private-link",
						})
					),
	})
);

const aliceMetaJson = Schema.encodeSync(
	Schema.fromJsonString(ImportDisplayMeta)
)({
	work: aliceWork,
	title: "Alice's Private Essay",
	byline: "Alice",
	source: "example.com",
	excerpt: "Private thoughts stay private.",
	language: "en",
	format: "markdown",
	kind: "article",
	revision: "rev-1234",
	sections: 1,
	sentences: 2,
	bytes: 512,
	createdAt: 1000,
	updatedAt: 1000,
});

const Stand = Layer.unwrap(
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;

		const root = yield* fs.makeTempDirectoryScoped({
			prefix: "prosody-private-routes-",
		});

		const copyDir = `${root}/.private/copies/${alice}/${aliceWork}`;

		yield* fs.makeDirectory(`${copyDir}/text`, { recursive: true });
		yield* fs.writeFileString(
			`${copyDir}/contents.json`,
			'{"audio":null,"pages":[{"path":"section-1.xhtml","title":"Private","sentences":2}]}'
		);
		yield* fs.writeFileString(
			`${copyDir}/text/section-1.xhtml`,
			'<html xmlns="http://www.w3.org/1999/xhtml"><body><p><span id="ps-1">Private sentence.</span></p></body></html>'
		);
		yield* fs.writeFileString(`${copyDir}/meta.json`, aliceMetaJson);
		yield* fs.writeFileString(
			`${copyDir}/sentences.json`,
			'{"revision":"rev-1234","sentences":[]}'
		);

		const base = Layer.mergeAll(
			BunFileSystem.layer,
			Etag.layerWeak,
			FakeSessions,
			FakeOwnership,
			FakePressClient,
			FakeArticles,
			Digest.layerWebCrypto,
			Layer.succeed(CopiesRoot, root)
		);

		const platform = HttpPlatform.layer.pipe(Layer.provideMerge(base));

		return ImportRoutes.layerWithArticles.pipe(Layer.provideMerge(platform));
	})
).pipe(Layer.provide(BunFileSystem.layer));

const ask = (
	path: string,
	options?: {
		readonly method?: string;
		readonly headers?: Record<string, string>;
		readonly body?: string | ReadableStream<Uint8Array>;
	}
) =>
	ImportRoutes.use((routes) =>
		Effect.provideService(
			routes.fetch,
			HttpServerRequest.HttpServerRequest,
			HttpServerRequest.fromWeb(
				new Request(`http://localhost${path}`, {
					method: options?.method ?? "GET",
					headers: options?.headers ?? {},
					body: options?.body ?? null,
					duplex: "half",
				})
			)
		)
	);

const sendLink = (body: string) =>
	ask("/imports/article", {
		method: "POST",
		headers: {
			authorization: "Bearer alice",
			"content-type": "application/json",
		},
		body,
	});

const textOf = (response: HttpServerResponse.HttpServerResponse) =>
	Effect.promise(async () => await HttpServerResponse.toWeb(response).text());

layer(Stand)("private import routes", (test) => {
	test.effect("refuse signed-out callers and surface auth store outages", () =>
		Effect.gen(function* () {
			const noAuth = yield* ask(`/private/${aliceWork}/contents.json`);
			const metaNoAuth = yield* ask("/imports/meta");

			const uploadNoAuth = yield* ask("/imports/upload", {
				method: "POST",
				body: '{"format":"text","text":"Hi."}',
			});

			const broken = yield* ask(`/private/${aliceWork}/contents.json`, {
				headers: { authorization: "Bearer broken" },
			});

			assert.strictEqual(noAuth.status, 401);
			assert.strictEqual(metaNoAuth.status, 401);
			assert.strictEqual(uploadNoAuth.status, 401);
			assert.strictEqual(broken.status, 503);
		})
	);

	test.effect(
		"serve private files, ranges, HEAD and conditional requests to the owner only",
		() =>
			Effect.gen(function* () {
				const whole = yield* ask(`/private/${aliceWork}/text/section-1.xhtml`, {
					headers: { authorization: "Bearer alice" },
				});

				assert.strictEqual(whole.status, 200);
				assert.strictEqual(whole.headers["cache-control"], "private, no-cache");
				assert.include(yield* textOf(whole), "Private sentence.");

				const partial = yield* ask(
					`/private/${aliceWork}/text/section-1.xhtml`,
					{
						headers: {
							authorization: "Bearer alice",
							range: "bytes=0-19",
						},
					}
				);

				assert.strictEqual(partial.status, 206);

				const notModified = yield* ask(
					`/private/${aliceWork}/text/section-1.xhtml`,
					{
						headers: {
							authorization: "Bearer alice",
							"if-none-match": whole.headers.etag ?? "",
						},
					}
				);

				assert.strictEqual(notModified.status, 304);

				const head = yield* ask(`/private/${aliceWork}/contents.json`, {
					method: "HEAD",
					headers: { authorization: "Bearer alice" },
				});

				assert.strictEqual(head.status, 200);
				assert.strictEqual(head.body._tag, "Empty");
			})
	);

	test.effect(
		"return identical 404s to another reader and an admin for guessed urls and range requests",
		() =>
			Effect.gen(function* () {
				const bobFile = yield* ask(`/private/${aliceWork}/contents.json`, {
					headers: { authorization: "Bearer bob" },
				});

				const bobRange = yield* ask(
					`/private/${aliceWork}/text/section-1.xhtml`,
					{
						headers: { authorization: "Bearer bob", range: "bytes=0-10" },
					}
				);

				const adminFile = yield* ask(`/private/${aliceWork}/contents.json`, {
					headers: { authorization: "Bearer admin" },
				});

				const missing = yield* ask(`/private/${unknownWork}/contents.json`, {
					headers: { authorization: "Bearer alice" },
				});

				assert.strictEqual(bobFile.status, 404);
				assert.strictEqual(bobRange.status, 404);
				assert.strictEqual(adminFile.status, 404);
				assert.strictEqual(missing.status, 404);
				assert.strictEqual(yield* textOf(bobFile), yield* textOf(missing));
				assert.strictEqual(yield* textOf(adminFile), yield* textOf(missing));
			})
	);

	test.effect(
		"never expose private sidecars, staging files or traversal paths even to the owner",
		() =>
			Effect.gen(function* () {
				for (const path of [
					`/private/${aliceWork}/meta.json`,
					`/private/${aliceWork}/sentences.json`,
					`/private/${aliceWork}/text/../meta.json`,
					`/private/${aliceWork}/text/%2e%2e/meta.json`,
					"/private/w-0123456789ab/contents.json",
				]) {
					const response = yield* ask(path, {
						headers: { authorization: "Bearer alice" },
					});

					assert.strictEqual(response.status, 404, path);
				}
			})
	);

	test.effect(
		"returns batch display metadata for the owner alone and none for other readers or admins",
		() =>
			Effect.gen(function* () {
				const aliceMeta = yield* ask("/imports/meta", {
					headers: { authorization: "Bearer alice" },
				});

				const bobMeta = yield* ask("/imports/meta", {
					headers: { authorization: "Bearer bob" },
				});

				const adminMeta = yield* ask("/imports/meta", {
					headers: { authorization: "Bearer admin" },
				});

				assert.strictEqual(aliceMeta.status, 200);
				assert.include(yield* textOf(aliceMeta), "Alice's Private Essay");
				assert.strictEqual(yield* textOf(bobMeta), '{"items":{}}');
				assert.strictEqual(yield* textOf(adminMeta), '{"items":{}}');
			})
	);

	test.effect(
		"derives the uploader from the session, enforces byte limits and forwards retry keys",
		() =>
			Effect.gen(function* () {
				stagedCalls.length = 0;

				const ok = yield* ask("/imports/upload", {
					method: "POST",
					headers: {
						authorization: "Bearer bob",
						"content-type": "application/json",
						"idempotency-key": "retry-1",
					},
					body: '{"format":"markdown","kind":"article","text":"# Hello\\n\\nBody."}',
				});

				assert.strictEqual(ok.status, 200);
				assert.strictEqual(stagedCalls[0]?.reader, bob);
				assert.strictEqual(stagedCalls[0]?.retryKey, "retry-1");

				const tooLarge = yield* ask("/imports/upload", {
					method: "POST",
					headers: {
						authorization: "Bearer bob",
						"content-length": String(MAX_IMPORT_BYTES + 100_000),
					},
					body: "x",
				});

				assert.strictEqual(tooLarge.status, 413);
			})
	);

	test.effect("sends a PDF to the press for the signed-in reader", () =>
		Effect.gen(function* () {
			stagedCalls.length = 0;

			yield* ask("/imports/pdf", {
				method: "POST",
				headers: {
					authorization: "Bearer bob",
					"content-type": "application/pdf",
					"idempotency-key": "retry-pdf",
					"x-prosody-title": "Caf%C3%A9%20notes",
					"x-prosody-byline": "Zo%C3%AB",
				},
				body: "%PDF-1.4",
			});

			const [sent] = stagedCalls;

			assert.deepInclude(sent, {
				reader: bob,
				format: "pdf",
				title: "Café notes",
				byline: "Zoë",
				retryKey: "retry-pdf",
				file: "JVBERi0xLjQ=",
			});

			const tooLarge = yield* ask("/imports/pdf", {
				method: "POST",
				headers: {
					authorization: "Bearer bob",
					"content-length": String(MAX_PDF_BYTES + 1),
				},
				body: "x",
			});

			assert.strictEqual(tooLarge.status, 413);
		})
	);

	test.effect(
		"stages a captured article for the signed-in reader and binds retries to the link",
		() =>
			Effect.gen(function* () {
				stagedCalls.length = 0;

				const saved = yield* sendLink(
					'{"url":"https://example.com/a?token=secret","retryKey":"key-1"}'
				);

				yield* sendLink(
					'{"url":"https://example.com/a?token=secret","retryKey":"key-1"}'
				);
				yield* sendLink('{"url":"https://example.com/b","retryKey":"key-1"}');

				assert.strictEqual(saved.status, 200);

				const [first, repeat, other] = stagedCalls;

				assert.strictEqual(first?.reader, alice);
				assert.strictEqual(first?.format, "html");
				assert.strictEqual(first?.kind, "article");
				assert.strictEqual(first?.byline, "Clara Reed");
				assert.strictEqual(first?.source, "https://example.com/a?token=secret");
				assert.strictEqual(first?.missingImages, 2);
				assert.strictEqual(first?.images?.length, 1);
				assert.strictEqual(first?.retryKey, repeat?.retryKey);
				assert.notStrictEqual(first?.retryKey, other?.retryKey);
			})
	);

	test.effect("explains a failed capture without repeating the link", () =>
		Effect.gen(function* () {
			stagedCalls.length = 0;

			const signedOut = yield* ask("/imports/article", {
				method: "POST",
				body: '{"url":"https://example.com/a"}',
			});

			const read = yield* ask("/imports/article", {
				headers: { authorization: "Bearer alice" },
			});

			const damaged = yield* sendLink("{}");

			const oversized = yield* sendLink(
				`{"url":"https://example.com/${"a".repeat(10_000)}"}`
			);

			const hidden = yield* sendLink('{"url":"http://router.example/x"}');
			const locked = yield* sendLink('{"url":"https://slow.example/x"}');

			assert.strictEqual(signedOut.status, 401);
			assert.strictEqual(read.status, 405);
			assert.strictEqual(damaged.status, 400);
			assert.strictEqual(oversized.status, 413);
			assert.strictEqual(hidden.status, 400);
			assert.strictEqual(locked.status, 422);
			assert.notInclude(yield* textOf(hidden), "router");
			assert.deepStrictEqual(stagedCalls, []);
		})
	);

	test.effect("stops reading a body that passes its limit", () =>
		Effect.gen(function* () {
			stagedCalls.length = 0;

			for (const [path, headers, limit] of [
				["/imports/article", {}, 8192],
				["/imports/article", { "content-length": "10" }, 8192],
				["/imports/upload", {}, MAX_IMPORT_BYTES + 65_536],
			] as const) {
				let sent = 0;

				const body = new ReadableStream<Uint8Array>({
					pull: (controller) => {
						sent += 4096;
						controller.enqueue(new Uint8Array(4096).fill(0x61));
					},
				});

				const response = yield* ask(path, {
					method: "POST",
					headers: { ...headers, authorization: "Bearer alice" },
					body,
				});

				assert.strictEqual(response.status, 413);
				assert.isAtMost(sent, limit + 4 * 4096);
			}

			const wide = yield* sendLink(
				`{"url":"https://example.com/${"é".repeat(5000)}"}`
			);

			assert.strictEqual(wide.status, 413);
			assert.deepStrictEqual(stagedCalls, []);
		})
	);

	test.effect("keeps article markup out of the upload route", () =>
		Effect.gen(function* () {
			const response = yield* ask("/imports/upload", {
				method: "POST",
				headers: {
					authorization: "Bearer alice",
					"content-type": "application/json",
				},
				body: '{"format":"html","text":"<p>Hello there.</p>"}',
			});

			assert.strictEqual(response.status, 400);
		})
	);

	test.effect("serves private files that cannot run or sniff as a page", () =>
		Effect.gen(function* () {
			const response = yield* ask(
				`/private/${aliceWork}/text/section-1.xhtml`,
				{ headers: { authorization: "Bearer alice" } }
			);

			assert.include(
				response.headers["content-security-policy"] ?? "",
				"default-src 'none'"
			);
			assert.strictEqual(response.headers["x-content-type-options"], "nosniff");
		})
	);

	test.effect(
		"immediately revokes private file and metadata access when ownership ends",
		() =>
			Effect.gen(function* () {
				yield* Ref.set(owned, new Set());

				const file = yield* ask(`/private/${aliceWork}/contents.json`, {
					headers: { authorization: "Bearer alice" },
				});

				const meta = yield* ask("/imports/meta", {
					headers: { authorization: "Bearer alice" },
				});

				assert.strictEqual(file.status, 404);
				assert.strictEqual(yield* textOf(meta), '{"items":{}}');

				yield* Ref.set(owned, new Set([importOf(alice, aliceWork)]));
			})
	);
});
