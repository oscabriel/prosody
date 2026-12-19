import { assert, describe, it, vi } from "@effect/vitest";

import { privateCacheOf } from "../src/OnDevice.ts";
import { installMemoryCaches } from "./MemoryCaches.ts";

const work = "w-p0123456789ab";

const origin = "https://example.com";

const request = new Request(`${origin}/private/${work}/contents.json`);

const activeReader = "/_prosody_active_reader";

const worker = async () => {
	const events = Object.assign(new EventTarget(), { location: { origin } });
	vi.stubGlobal("self", events);
	vi.stubGlobal("SHELL", []);
	await import("../src/Worker.ts");

	const read = async () => {
		const response = Promise.withResolvers<Response>();
		events.dispatchEvent(
			Object.assign(new Event("fetch"), {
				request,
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

	return { read, signal };
};

describe("the service worker", () => {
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
});
