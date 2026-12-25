import type { WorkId } from "@prosody/domain/Library/Work.id";
import type { ReaderId } from "@prosody/domain/Reader.id";
import { Timeline } from "@prosody/domain/Reading/Copy";
import type { Sentence } from "@prosody/domain/Reading/Sentence";
import {
	passageAudio,
	passageTimeline,
	SPEECH_PLAN,
	SPEECH_TIMELINE,
	SpeechPassage,
	SpeechPlan,
	SpeechStatus,
} from "@prosody/domain/Reading/Speech";
import type { SpeechVersion } from "@prosody/domain/Reading/Speech";
import { Context, Duration, Effect, Option, Schema } from "effect";

import { freshText } from "./KeptText.ts";
import { speechFileUrl, speechUrl } from "./OnDevice.ts";
import type { OpenText } from "./SpeechModel.ts";

const PATIENCE = Duration.seconds(30);

const UNREACHED =
	"Could not reach Prosody. Check your connection and try again.";

const UNREAD = "The answer about this narration could not be read.";

const UNREFRESHED =
	"The latest text for this narration could not be loaded. Try again, or close and reopen the book.";

const REFUSALS = new Set([404, 409, 429, 507]);

export class SpeechMissed extends Schema.TaggedError<SpeechMissed>()(
	"SpeechMissed",
	{ reason: Schema.String, isRefused: Schema.Boolean }
) {}

const StatusJson = Schema.fromJsonString(SpeechStatus);

const TimelineJson = Schema.fromJsonString(Timeline);

const PlanJson = Schema.fromJsonString(SpeechPlan);

const PassageJson = Schema.fromJsonString(SpeechPassage);

const ErrorJson = Schema.fromJsonString(
	Schema.Struct({ error: Schema.String })
);

const missed = (reason: string) =>
	new SpeechMissed({ reason, isRefused: false });

const sentenceOf = (reason: string): string => {
	const text = reason.trim();
	const ending = /[.!?]$/u.test(text) ? "" : ".";

	return `${text.charAt(0).toUpperCase()}${text.slice(1)}${ending}`;
};

const refusalOf = (status: number, body: string): SpeechMissed =>
	new SpeechMissed({
		isRefused: REFUSALS.has(status),
		reason: Option.match(Schema.decodeOption(ErrorJson)(body), {
			onNone: () => `Prosody answered ${status}.`,
			onSome: ({ error }) => sentenceOf(error),
		}),
	});

type Method = "GET" | "POST" | "DELETE";

const answerTo = async (
	url: string,
	method: Method,
	signal: AbortSignal,
	reader: Option.Option<ReaderId>
) => {
	const headers = new Headers();

	if (Option.isSome(reader)) {
		headers.set("x-prosody-reader", reader.value);
	}

	const response = await fetch(url, { method, signal, headers });

	return { status: response.status, body: await response.text() };
};

const textFrom = (
	url: string,
	method: Method,
	reader: Option.Option<ReaderId> = Option.none()
): Effect.Effect<string, SpeechMissed> =>
	Effect.tryPromise({
		try: async (signal) => await answerTo(url, method, signal, reader),
		catch: () => missed(UNREACHED),
	}).pipe(
		Effect.timeoutOrElse({
			duration: PATIENCE,
			orElse: () => Effect.fail(missed(UNREACHED)),
		}),
		Effect.flatMap(({ status, body }) =>
			status === 200
				? Effect.succeed(body)
				: Effect.fail(refusalOf(status, body))
		)
	);

const readOr = <A>(read: Option.Option<A>): Effect.Effect<A, SpeechMissed> =>
	Effect.fromOption(read).pipe(Effect.mapError(() => missed(UNREAD)));

const statusFrom = (
	work: WorkId,
	method: Method,
	reader: Option.Option<ReaderId> = Option.none(),
	from: Option.Option<Sentence> = Option.none()
) =>
	textFrom(
		Option.match(from, {
			onNone: () => speechUrl(work),
			onSome: (sentence) =>
				`${speechUrl(work)}?from=${encodeURIComponent(sentence)}`,
		}),
		method,
		reader
	).pipe(
		Effect.flatMap((body) => readOr(Schema.decodeOption(StatusJson)(body)))
	);

const audioAt = async (url: string, signal: AbortSignal) => {
	const response = await fetch(url, { method: "GET", signal });

	return { status: response.status, blob: await response.blob() };
};

const blobFrom = (url: string): Effect.Effect<Blob, SpeechMissed> =>
	Effect.tryPromise({
		try: async (signal) => await audioAt(url, signal),
		catch: () => missed(UNREACHED),
	}).pipe(
		Effect.timeoutOrElse({
			duration: PATIENCE,
			orElse: () => Effect.fail(missed(UNREACHED)),
		}),
		Effect.flatMap(({ status, blob }) =>
			status === 200 ? Effect.succeed(blob) : Effect.fail(refusalOf(status, ""))
		)
	);

export interface HeardPassage extends SpeechPassage {
	readonly audio: Blob;
}

export interface SpeechCalls {
	readonly status: (
		work: WorkId,
		from: Option.Option<Sentence>
	) => Effect.Effect<SpeechStatus, SpeechMissed>;
	readonly ask: (
		work: WorkId,
		reader: Option.Option<ReaderId>,
		from: Option.Option<Sentence>
	) => Effect.Effect<SpeechStatus, SpeechMissed>;
	readonly remove: (
		work: WorkId,
		reader: Option.Option<ReaderId>
	) => Effect.Effect<SpeechStatus, SpeechMissed>;
	readonly text: (
		work: WorkId,
		paths: ReadonlyArray<string>
	) => Effect.Effect<OpenText, SpeechMissed>;
	readonly timeline: (
		work: WorkId,
		version: SpeechVersion
	) => Effect.Effect<Timeline, SpeechMissed>;
	readonly plan: (
		work: WorkId,
		version: SpeechVersion
	) => Effect.Effect<SpeechPlan, SpeechMissed>;
	readonly passage: (
		work: WorkId,
		version: SpeechVersion,
		passage: number
	) => Effect.Effect<HeardPassage, SpeechMissed>;
}

const overHttp: SpeechCalls = {
	status: Effect.fn("SpeechApi.status")(
		(work: WorkId, from: Option.Option<Sentence>) =>
			statusFrom(work, "GET", Option.none(), from)
	),
	ask: Effect.fn("SpeechApi.ask")(
		(
			work: WorkId,
			reader: Option.Option<ReaderId>,
			from: Option.Option<Sentence>
		) => statusFrom(work, "POST", reader, from)
	),
	remove: Effect.fn("SpeechApi.remove")(
		(work: WorkId, reader: Option.Option<ReaderId>) =>
			statusFrom(work, "DELETE", reader)
	),
	text: Effect.fn("SpeechApi.text")(
		(work: WorkId, paths: ReadonlyArray<string>) =>
			freshText(work, paths).pipe(
				Effect.timeout(PATIENCE),
				Effect.mapError(() => missed(UNREFRESHED))
			)
	),
	timeline: Effect.fn("SpeechApi.timeline")(
		(work: WorkId, version: SpeechVersion) =>
			textFrom(speechFileUrl(work, version, SPEECH_TIMELINE), "GET").pipe(
				Effect.flatMap((body) =>
					readOr(Schema.decodeOption(TimelineJson)(body))
				)
			)
	),
	plan: Effect.fn("SpeechApi.plan")((work: WorkId, version: SpeechVersion) =>
		textFrom(speechFileUrl(work, version, SPEECH_PLAN), "GET").pipe(
			Effect.flatMap((body) => readOr(Schema.decodeOption(PlanJson)(body)))
		)
	),
	passage: Effect.fn("SpeechApi.passage")(
		(work: WorkId, version: SpeechVersion, passage: number) =>
			Effect.all(
				[
					textFrom(
						speechFileUrl(work, version, passageTimeline(passage)),
						"GET"
					).pipe(
						Effect.flatMap((body) =>
							readOr(Schema.decodeOption(PassageJson)(body))
						)
					),
					blobFrom(speechFileUrl(work, version, passageAudio(passage))),
				],
				{ concurrency: 2 }
			).pipe(Effect.map(([heard, audio]) => ({ ...heard, audio })))
	),
};

export const SpeechApi = Context.Reference<SpeechCalls>("prosody/SpeechApi", {
	defaultValue: () => overHttp,
});
