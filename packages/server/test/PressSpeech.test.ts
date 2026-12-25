import { assert, describe, it } from "@effect/vitest";
import { ReaderId } from "@prosody/domain/Reader.id";
import { SpeechWorkId } from "@prosody/domain/Reading/Speech";
import type { SpeechStatus } from "@prosody/domain/Reading/Speech";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";

import { PressSpeech } from "../src/PressSpeech.ts";

const none: SpeechStatus = {
	state: "none",
	done: 0,
	total: 0,
	version: null,
	reason: null,
};

const asked: Array<string> = [];

const kept: Array<boolean | undefined> = [];

const answer: typeof globalThis.fetch = async (input, init) => {
	const { method, url } = new Request(input, init);

	asked.push(`${method} ${url}`);
	kept.push(init?.keepalive);

	return await Promise.resolve(Response.json(none));
};

const withPress = Effect.provide(
	PressSpeech.layer.pipe(
		Layer.provide(FetchHttpClient.layer),
		Layer.provideMerge(Layer.succeed(FetchHttpClient.Fetch, answer))
	)
);

describe("asking the press about generated speech", () => {
	it.effect("opens a new connection for every call", () =>
		Effect.gen(function* () {
			const press = yield* PressSpeech;

			const about = {
				reader: ReaderId.make("u-alice"),
				work: SpeechWorkId.make("w-p0123456789ab"),
			};

			yield* press.status(about, Option.some("ch1.xhtml#ps-1"));
			yield* press.start(about, Option.none());
			yield* press.remove(about);

			assert.deepStrictEqual(asked, [
				"GET http://prosody-press:3000/speech/u-alice/w-p0123456789ab?from=ch1.xhtml%23ps-1",
				"POST http://prosody-press:3000/speech/u-alice/w-p0123456789ab",
				"DELETE http://prosody-press:3000/speech/u-alice/w-p0123456789ab",
			]);
			assert.deepStrictEqual(kept, [false, false, false]);
		}).pipe(withPress)
	);
});
