import { isPersonalWork } from "@prosody/domain/Import/Import.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import type { HttpClientError } from "effect/http";
import { Command } from "effect/ui";

import type { UnsyncedMode } from "./Model.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";

export type { UnsyncedMode } from "./Model.ts";

export type Kind = "synced" | "text" | "audio" | "pages";

export const isUnsyncedPair = (contents: Contents): boolean =>
	!contents.synced &&
	contents.audio !== null &&
	contents.sections.length > 0 &&
	contents.pictures.length === 0;

export const activeKindOf = (contents: Contents, mode: UnsyncedMode): Kind => {
	if (isUnsyncedPair(contents)) {
		return mode;
	}

	if (contents.pictures.length > 0) {
		return "pages";
	}

	if (contents.audio === null) {
		return "text";
	}

	return contents.sections.length === 0 ? "audio" : "synced";
};

export const kindOf = (contents: Contents): Kind =>
	activeKindOf(contents, "text");

export const activeKindIn = (
	room: Pick<Room, "unsyncedMode">,
	contents: Contents
): Kind => activeKindOf(contents, room.unsyncedMode);

export const copyUrl = (work: string, file: string): string =>
	isPersonalWork(work) ? `/private/${work}/${file}` : `/copies/${work}/${file}`;

const DROPPED = "script, style, link, meta, title";

export const bodyOf = (xhtml: string, base: string): string => {
	const parsed = new DOMParser().parseFromString(
		xhtml,
		"application/xhtml+xml"
	);

	const document =
		parsed.querySelector("parsererror") === null
			? parsed
			: new DOMParser().parseFromString(xhtml, "text/html");

	const body = document.querySelector("body");

	if (body === null) {
		return "";
	}

	for (const element of body.querySelectorAll(DROPPED)) {
		element.remove();
	}

	for (const element of body.querySelectorAll("[src], [href], [*|href]")) {
		for (const name of ["src", "href", "xlink:href"]) {
			const value = element.getAttribute(name);

			if (value === null) {
				continue;
			}

			if (element.localName === "a") {
				element.removeAttribute(name);
			} else {
				element.setAttribute(name, new URL(value, base).pathname);
			}
		}
	}

	return body.innerHTML;
};

export const filesOf = (html: string): ReadonlyArray<string> => {
	const { body } = new DOMParser().parseFromString(html, "text/html");

	return [...body.querySelectorAll("[src], [href], [*|href]")].flatMap(
		(element) =>
			["src", "href", "xlink:href"].flatMap(
				(name) => element.getAttribute(name) ?? []
			)
	);
};

export type CopyFailure = HttpClientError.HttpClientError | Schema.SchemaError;

export interface OpenedFiles {
	readonly contents: Contents;
	readonly timeline: Timeline;
}

export const AT_ONCE = 4;

export class CopyFiles extends Context.Service<
	CopyFiles,
	{
		readonly open: (
			work: WorkId
		) => Effect.Effect<Option.Option<OpenedFiles>, CopyFailure>;
		readonly section: (
			work: WorkId,
			path: string
		) => Effect.Effect<string, CopyFailure>;
	}
>()("prosody/CopyFiles", {
	make: Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;

		const open = Effect.fn("CopyFiles.open")(function* (work: WorkId) {
			const response = yield* client.get(copyUrl(work, "contents.json"));

			if (response.status === 404) {
				return Option.none<OpenedFiles>();
			}

			const contents = yield* HttpClientResponse.schemaBodyJson(Contents)(
				yield* HttpClientResponse.filterStatusOk(response)
			);

			const timeline: Timeline =
				kindOf(contents) === "synced"
					? yield* client
							.get(copyUrl(work, "timeline.json"))
							.pipe(
								Effect.flatMap(HttpClientResponse.filterStatusOk),
								Effect.flatMap(HttpClientResponse.schemaBodyJson(Timeline))
							)
					: [];

			return Option.some<OpenedFiles>({ contents, timeline });
		});

		const section = Effect.fn("CopyFiles.section")(function* (
			work: WorkId,
			path: string
		) {
			const url = copyUrl(work, `text/${path}`);

			const xhtml = yield* client.get(url).pipe(
				Effect.flatMap(HttpClientResponse.filterStatusOk),
				Effect.flatMap((response) => response.text)
			);

			return bodyOf(xhtml, new URL(url, location.origin).href);
		});

		return { open, section };
	}),
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export class OpenCopy extends Command.Service<OpenCopy>()("OpenCopy", {
	args: { work: WorkId },
	success: RoomMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const files = yield* CopyFiles;

			return ({ work }) =>
				files.open(work).pipe(
					Effect.map(
						Option.match({
							onNone: () => RoomMessage.FoundUnmade({ work }),
							onSome: ({ contents, timeline }) =>
								RoomMessage.OpenedCopy({ work, contents, timeline }),
						})
					),
					Effect.catchCause((cause) =>
						Effect.succeed(
							RoomMessage.FailedOpenCopy({ work, reason: String(cause) })
						)
					)
				);
		})
	);
}

export class FetchSection extends Command.Service<FetchSection>()(
	"FetchSection",
	{
		args: { work: WorkId, path: Schema.String },
		success: RoomMessage,
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const files = yield* CopyFiles;

			return ({ work, path }) =>
				files.section(work, path).pipe(
					Effect.map((html) =>
						RoomMessage.FetchedSection({ work, path, html })
					),
					Effect.catchCause((cause) =>
						Effect.succeed(
							RoomMessage.FailedFetchSection({
								work,
								path,
								reason: String(cause),
							})
						)
					)
				);
		})
	);
}

export class FetchBook extends Command.Service<FetchBook>()("FetchBook", {
	args: { work: WorkId, paths: Schema.Array(Schema.String) },
	success: RoomMessage,
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const files = yield* CopyFiles;

			return ({ work, paths }) =>
				Effect.forEach(
					paths,
					(path) =>
						files.section(work, path).pipe(
							Effect.map((html) => Option.some([path, html] as const)),
							Effect.catchCause(() => Effect.succeedNone)
						),
					{ concurrency: AT_ONCE }
				).pipe(
					Effect.map((found) =>
						RoomMessage.FetchedSections({
							work,
							sections: Object.fromEntries(found.flatMap(Option.toArray)),
						})
					)
				);
		})
	);
}

export const CopyCommands = Layer.mergeAll(
	OpenCopy.layer,
	FetchSection.layer,
	FetchBook.layer
);
