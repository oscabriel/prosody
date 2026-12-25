import { assert, describe, it, vi } from "@effect/vitest";

import {
	freshUrl,
	PIECE,
	pieceOf,
	privateCacheOf,
	speechCacheOf,
	speechFileUrl,
	speechUrl,
} from "../src/OnDevice.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";

const work = "w-p0123456789ab";

const origin = "https://example.com";

const request = new Request(`${origin}/private/${work}/contents.json`);

const activeReader = "/_prosody_active_reader";

const worker = async () => {
	const events = Object.assign(new EventTarget(), { location: { origin } });
	vi.stubGlobal("self", events);
	vi.stubGlobal("SHELL", []);
	vi.resetModules();
	await import("../src/Worker.ts");

	const read = async (asked = request) => {
		const response = Promise.withResolvers<Response>();
		events.dispatchEvent(
			Object.assign(new Event("fetch"), {
				request: asked,
				respondWith: response.resolve,
			})
		);

		return await response.promise;
	};

	const signal = async (data: string) => {
		const done = Promise.withResolvers<unknown>();
		events.dispatchEvent(
			Object.assign(new Event("message"), { data, waitUntil: done.resolve })
		);

		return await done.promise;
	};

	const answers = (path: string): boolean => {
		const respondWith = vi.fn<(response: Promise<Response>) => void>();

		events.dispatchEvent(
			Object.assign(new Event("fetch"), {
				request: new Request(`${origin}${path}`),
				respondWith,
			})
		);

		return respondWith.mock.calls.length > 0;
	};

	return { answers, read, signal };
};

describe("the service worker", () => {
	it("never answers a request for fresh files from this device", async () => {
		const { restore } = installMemoryCaches();

		try {
			vi.stubGlobal(
				"fetch",
				vi.fn<() => Promise<Response>>().mockResolvedValue(new Response("host"))
			);

			const { answers } = await worker();

			for (const path of [
				"/copies/w-0123456789ab/contents.json",
				`/private/${work}/contents.json`,
				speechUrl(work),
			]) {
				assert.isTrue(answers(path));
				assert.isFalse(answers(freshUrl(path)));
			}

			await Promise.resolve();
		} finally {
			vi.unstubAllGlobals();
			restore();
		}
	});

	it("hands a share to the app without sending it to the host", async () => {
		const { restore } = installMemoryCaches();
		const host = vi.fn<() => Promise<Response>>();

		try {
			vi.stubGlobal("fetch", host);

			const { read } = await worker();
			const body = new FormData();

			body.set("title", "An essay");
			body.set("text", "https://example.org/essay?a=1&b=2");

			const asked = new Request(`${origin}/add`, { method: "POST", body });

			Object.defineProperty(asked, "mode", { value: "navigate" });

			const answer = await read(asked);
			const sent = new URL(answer.headers.get("location") ?? "");

			assert.strictEqual(answer.status, 303);
			assert.strictEqual(sent.pathname, "/add");
			assert.strictEqual(sent.search, "");
			assert.strictEqual(
				new URLSearchParams(sent.hash.slice(1)).get("text"),
				"https://example.org/essay?a=1&b=2"
			);
			assert.strictEqual(host.mock.calls.length, 0);
		} finally {
			vi.unstubAllGlobals();
			restore();
		}
	});

	it("waits for the current text even when a previous edition is kept", async () => {
		const { storage, restore } = installMemoryCaches();

		try {
			const { read } = await worker();
			const cache = await storage.open("previous");
			const remote = Promise.withResolvers<Response>();

			const asked = new Request(
				`${origin}/copies/w-0123456789ab/text/chapter.xhtml`
			);

			await cache.put(asked, new Response("previous text"));
			vi.stubGlobal("fetch", async () => await remote.promise);
			vi.useFakeTimers();

			const opening = read(asked);

			await vi.advanceTimersByTimeAsync(4000);
			remote.resolve(new Response("current text"));

			const current = await opening;

			assert.strictEqual(await current.text(), "current text");

			vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));

			const offline = await read(asked);

			assert.strictEqual(await offline.text(), "previous text");
		} finally {
			vi.useRealTimers();
			vi.unstubAllGlobals();
			restore();
		}
	});

	it("serves private files offline only for the active reader, even after worker restart and sign-out", async () => {
		const { storage, restore } = installMemoryCaches();

		try {
			const app = await storage.open("app");
			await app.put(activeReader, new Response("u-ada"));
			const kept = await storage.open(privateCacheOf("u-ada", work));
			await kept.put(request, new Response("Ada's essay"));

			const network = vi
				.fn<() => Promise<Response>>()
				.mockRejectedValue(new Error("offline"));

			vi.stubGlobal("fetch", network);
			const { read, signal } = await worker();
			const first = await read();
			assert.strictEqual(await first.text(), "Ada's essay");
			const statuses = [401, 403, 404, 500];

			const answers = await Promise.all(
				statuses.map(async (status) => {
					network.mockResolvedValueOnce(new Response(null, { status }));
					const response = await read();

					return response.status;
				})
			);

			assert.deepStrictEqual(answers, statuses);
			await signal("prosody:reader:u-bea");
			const denied = await read();
			assert.strictEqual(denied.type, "error");
			await signal("prosody:reader:u-ada");
			const restored = await read();
			assert.strictEqual(await restored.text(), "Ada's essay");
			await signal("prosody:clear-private");
			assert.deepStrictEqual(await storage.keys(), ["app"]);
			assert.isUndefined(await app.match(activeReader));
			const signedOut = await read();
			assert.strictEqual(signedOut.type, "error");
		} finally {
			vi.unstubAllGlobals();
			restore();
		}
	});

	it("serves completed speech offline only to its reader", async () => {
		const { storage, restore } = installMemoryCaches();

		try {
			const version = "1111111111111111";
			const partial = "2222222222222222";
			const name = speechCacheOf("u-ada", work, version);
			const size = PIECE + 5;
			const app = await storage.open("app");
			await app.put(activeReader, new Response("u-ada"));

			const voice = speechFileUrl(work, version, "voice.m4a");
			const timeline = speechFileUrl(work, version, "timeline.json");
			const kept = await storage.open(name);

			await kept.put(timeline, new Response("kept timeline"));
			await kept.put(
				pieceOf(voice, 0),
				new Response(new Uint8Array(PIECE).fill(1), {
					headers: {
						"content-range": `bytes 0-${PIECE - 1}/${size}`,
						"content-type": "audio/mp4",
					},
				})
			);
			await kept.put(
				pieceOf(voice, 1),
				new Response(new Uint8Array(5).fill(2))
			);
			await kept.put(speechUrl(work), new Response("kept status"));

			const unfinished = await storage.open(
				speechCacheOf("u-ada", work, partial)
			);

			await unfinished.put(
				speechFileUrl(work, partial, "timeline.json"),
				new Response("partial timeline")
			);

			const network = vi
				.fn<() => Promise<Response>>()
				.mockRejectedValue(new Error("offline"));

			vi.stubGlobal("fetch", network);
			const { read, signal } = await worker();

			const ask = async (path: string, range?: string) =>
				await read(
					new Request(
						`${origin}${path}`,
						range === undefined ? {} : { headers: { range } }
					)
				);

			const textOf = async (path: string) => {
				const response = await ask(path);

				return await response.text();
			};

			assert.strictEqual(await textOf(speechUrl(work)), "kept status");
			assert.strictEqual(await textOf(timeline), "kept timeline");

			const missing = await ask(speechFileUrl(work, partial, "timeline.json"));

			assert.strictEqual(missing.type, "error");
			network.mockClear();

			const across = await ask(
				`${voice}?kept`,
				`bytes=${PIECE - 2}-${PIECE + 1}`
			);

			assert.strictEqual(across.status, 206);
			assert.strictEqual(
				across.headers.get("content-range"),
				`bytes ${PIECE - 2}-${PIECE + 1}/${size}`
			);
			assert.deepStrictEqual(
				[...new Uint8Array(await across.arrayBuffer())],
				[1, 1, 2, 2]
			);

			const beyond = await ask(`${voice}?kept`, `bytes=${size}-`);

			assert.strictEqual(beyond.status, 416);
			assert.strictEqual(network.mock.calls.length, 0);

			const statuses = [401, 403, 404, 500];

			const answers = await Promise.all(
				statuses.map(async (status) => {
					network.mockResolvedValueOnce(new Response(null, { status }));
					const response = await ask(speechUrl(work));

					return response.status;
				})
			);

			assert.deepStrictEqual(answers, statuses);
			network.mockResolvedValueOnce(new Response("fresh status"));
			assert.strictEqual(await textOf(speechUrl(work)), "fresh status");

			await signal("prosody:reader:u-bea");
			const denied = await ask(speechUrl(work));
			assert.strictEqual(denied.type, "error");
			network.mockResolvedValueOnce(new Response(null, { status: 404 }));
			const deniedAudio = await ask(`${voice}?kept`, "bytes=0-1");
			assert.strictEqual(deniedAudio.status, 404);

			await signal("prosody:reader:u-ada");
			assert.strictEqual(await textOf(speechUrl(work)), "kept status");
			await signal("prosody:clear-private");
			assert.deepStrictEqual(await storage.keys(), ["app"]);
			const signedOut = await ask(timeline);
			assert.strictEqual(signedOut.type, "error");
			assert.deepStrictEqual(await storage.keys(), ["app"]);
		} finally {
			vi.unstubAllGlobals();
			restore();
		}
	});
});
