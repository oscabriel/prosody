import { PersonalWorkId } from "@prosody/domain/Import/Import.id";
import {
	PassageFile,
	SpeechFile,
	speechFolder,
	speechMakingFolder,
	SpeechVersion,
	SpeechWorkId,
} from "@prosody/domain/Reading/Speech";
import type {
	SpeechRequest,
	SpeechStatus,
} from "@prosody/domain/Reading/Speech";
import { Context, Effect, Layer, Option, Schema } from "effect";
import type { FileSystem } from "effect";
import type { HttpPlatform } from "effect/http";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { CopiesRoot, serveFileAt } from "./Copies.ts";
import { ImportOwnership } from "./ImportRoutes.ts";
import { PressSpeech } from "./PressSpeech.ts";
import type { SpeechRefused, SpeechUnavailable } from "./PressSpeech.ts";
import { Sessions, signedOut, storeUnavailable } from "./Session.ts";

const PREFIX = "/speech/";

const privately = { "cache-control": "private, no-store" };

const refused = (status: number, error: string) =>
	HttpServerResponse.jsonUnsafe({ error }, { status, headers: privately });

const notFound = refused(404, "Not found");

const methodNotAllowed = (allow: string) =>
	HttpServerResponse.setHeader(
		refused(405, "Method not allowed"),
		"allow",
		allow
	);

const answeredWith = <R>(
	asked: Effect.Effect<SpeechStatus, SpeechRefused | SpeechUnavailable>,
	answer: (
		status: SpeechStatus
	) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>
) =>
	asked.pipe(
		Effect.flatMap(answer),
		Effect.catchTags({
			SpeechRefused: ({ status, error }) =>
				Effect.succeed(refused(status, error)),
			SpeechUnavailable: () =>
				Effect.succeed(
					refused(503, "Generated speech is unavailable right now")
				),
		})
	);

const answered = (
	asked: Effect.Effect<SpeechStatus, SpeechRefused | SpeechUnavailable>
) =>
	answeredWith(asked, (status) =>
		Effect.succeed(
			HttpServerResponse.jsonUnsafe(status, { headers: privately })
		)
	);

export class SpeechRoutes extends Context.Service<
	SpeechRoutes,
	{
		readonly fetch: Effect.Effect<
			HttpServerResponse.HttpServerResponse,
			never,
			| HttpServerRequest.HttpServerRequest
			| FileSystem.FileSystem
			| HttpPlatform.HttpPlatform
		>;
	}
>()("@prosody/server/SpeechRoutes", {
	make: Effect.gen(function* () {
		const sessions = yield* Sessions;
		const ownership = yield* ImportOwnership;
		const press = yield* PressSpeech;
		const root = yield* CopiesRoot;

		const mayRead = ({ reader, work }: SpeechRequest) =>
			Option.match(Schema.decodeOption(PersonalWorkId)(work), {
				onNone: () => Effect.succeed(true),
				onSome: (personal) => ownership.owns(reader, personal),
			});

		const statusRoute = (
			method: string,
			about: SpeechRequest,
			from: Option.Option<string>
		) => {
			if (method === "GET") {
				return answered(press.status(about, from));
			}

			if (method === "POST") {
				return answered(press.start(about, from));
			}

			return method === "DELETE"
				? answered(press.remove(about))
				: Effect.succeed(methodNotAllowed("GET, POST, DELETE"));
		};

		const fileRoute = Effect.fnUntraced(function* (
			method: string,
			about: SpeechRequest,
			rest: ReadonlyArray<string>
		) {
			const version = Schema.decodeUnknownOption(SpeechVersion)(rest[0]);
			const whole = Schema.decodeUnknownOption(SpeechFile)(rest[1]);
			const passage = Schema.decodeUnknownOption(PassageFile)(rest[1]);
			const file = Option.orElse(whole, () => passage);

			if (rest.length !== 2 || Option.isNone(version) || Option.isNone(file)) {
				return notFound;
			}

			const folder = Option.isSome(whole)
				? `${speechFolder(about.reader, about.work)}/${version.value}`
				: speechMakingFolder(version.value);

			const isOffered = ({ state, version: finished, making }: SpeechStatus) =>
				Option.isSome(whole)
					? state === "ready" && finished === version.value
					: making?.version === version.value;

			if (method !== "GET" && method !== "HEAD") {
				return methodNotAllowed("GET, HEAD");
			}

			return yield* answeredWith(press.status(about, Option.none()), (status) =>
				isOffered(status)
					? Effect.map(
							serveFileAt(
								`${root}/${folder}/${file.value}`,
								file.value,
								privately["cache-control"]
							),
							(served) => (served.status === 404 ? notFound : served)
						)
					: Effect.succeed(notFound)
			);
		});

		const fetch = Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest;

			const { pathname, searchParams } = new URL(
				request.url,
				"http://localhost"
			);

			const current = yield* sessions.authenticate(request.headers);

			if (Option.isNone(current)) {
				return signedOut;
			}

			const [workRaw = "", ...rest] = pathname.slice(PREFIX.length).split("/");
			const work = Schema.decodeOption(SpeechWorkId)(workRaw);

			if (!pathname.startsWith(PREFIX) || Option.isNone(work)) {
				return notFound;
			}

			const about = { reader: current.value.user.id, work: work.value };
			const expected = request.headers["x-prosody-reader"];

			if (expected !== undefined && expected !== about.reader) {
				return refused(409, "The signed-in reader changed");
			}

			if (!(yield* mayRead(about))) {
				return notFound;
			}

			return rest.length === 0
				? yield* statusRoute(
						request.method,
						about,
						Option.filter(
							Option.fromNullOr(searchParams.get("from")),
							(from) => from !== ""
						)
					)
				: yield* fileRoute(request.method, about, rest);
		}).pipe(
			Effect.catchTag("AuthStoreError", () => Effect.succeed(storeUnavailable)),
			Effect.withSpan("SpeechRoutes.fetch")
		);

		return { fetch };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}
