import { ReaderId } from "@prosody/domain/Reader.id";
import { SpeechWorkId } from "@prosody/domain/Reading/Speech";
import type { SpeechStatus } from "@prosody/domain/Reading/Speech";
import { Effect, Option, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { GeneratedSpeech } from "./GeneratedSpeech.ts";

export const SPEECH_PREFIX = "/speech/";

const answered = (status: SpeechStatus) =>
	HttpServerResponse.jsonUnsafe(status, { status: 200 });

const FROM = "from";

const MOST_LETTERS = 512;

const refused = (status: number, error: string) =>
	Effect.succeed(HttpServerResponse.jsonUnsafe({ error }, { status }));

export const answerSpeech = Effect.gen(function* () {
	const speech = yield* GeneratedSpeech;
	const request = yield* HttpServerRequest.HttpServerRequest;
	const { pathname, searchParams } = new URL(request.url, "http://localhost");

	const [readerRaw = "", workRaw = "", ...rest] = pathname
		.slice(SPEECH_PREFIX.length)
		.split("/");

	const reader = Schema.decodeOption(ReaderId)(readerRaw);

	if (Option.isNone(reader)) {
		return yield* refused(404, "Not found");
	}

	const work = Schema.decodeOption(SpeechWorkId)(workRaw);

	if (Option.isNone(work) || rest.length > 0) {
		return yield* refused(404, "Not found");
	}

	const about = { reader: reader.value, work: work.value };
	const from = (searchParams.get(FROM) ?? "").slice(0, MOST_LETTERS);
	const heard = from === "" ? Effect.void : speech.want(about, from);

	if (request.method === "GET") {
		yield* heard;

		return answered(yield* speech.status(about));
	}

	if (request.method === "POST") {
		const started = yield* speech.start(about);

		yield* heard;

		return answered(started);
	}

	if (request.method === "DELETE") {
		return answered(yield* speech.remove(about));
	}

	return yield* refused(405, "Method not allowed");
}).pipe(
	Effect.catchTags({
		SpeechTextMissing: () => refused(404, "This book has no reading copy"),
		Unspeakable: ({ reason }) => refused(409, reason),
		TooManyWaiting: ({ limit }) =>
			refused(429, `Only ${limit} books can wait to be read aloud at once`),
		SpeechStorageFull: ({ scope }) =>
			refused(
				507,
				scope === "reader"
					? "Your storage for generated speech is full"
					: "The host's storage for generated speech is full"
			),
		SpeechUnstored: ({ reason }) =>
			Effect.andThen(
				Effect.logWarning("speech storage failed", reason),
				refused(500, "Generated speech could not be read or saved")
			),
	}),
	Effect.withSpan("SpeechAnswers.answer")
);
