import type { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import type { WantedKind } from "@prosody/domain/Acquisition/WantedFormat";
import type { WorkId } from "@prosody/domain/Library/Work.id";
import { Match, Option } from "effect";
import { Command } from "effect/ui";

import { HubKey, HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { WantBook, WantBookOutcome } from "./Prosody.ts";
import type { Failure } from "./Prosody.ts";
import { isAdmin } from "./Readers.ts";
import { Nav } from "./Route.ts";
import { missingEditionOf } from "./ShelfBooks.ts";
import { ShelfPageDef, ShelfPageMessage } from "./ShelfUpdate.ts";

export const EDITION_NOUN: Readonly<Record<WantedKind, string>> = {
	text: "ebook",
	audio: "audiobook",
};

export const SHELF_WANT_OFFLINE = "Can't reach the desk, so nothing was sent.";

export const SHELF_WANT_NOT_SENT = "Not sent: the model could not be reached.";

const toastOf = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

export const wantedOf = (edition: WantedKind, title: string): string =>
	`The ${EDITION_NOUN[edition]} of “${title}” is on your Wants list`;

const entryIn = (hub: HubShared, work: WorkId) =>
	Option.flatMap(hub.shelf, ({ works }) => Option.fromUndefinedOr(works[work]));

const stillMissing = (hub: HubShared, work: WorkId, edition: WantedKind) =>
	Option.filter(entryIn(hub, work), (entry) =>
		Option.contains(missingEditionOf(entry), edition)
	);

export const clickedWantMissing = ShelfPageDef.update(
	"ClickedWantMissing",
	($, { work, edition }) => {
		const { hub } = $.reads;

		if (!isAdmin(hub) || Option.isSome($.model.wanting)) {
			return $.model;
		}

		if (!hub.isOnline) {
			return $.set($.model).send(HubKey, toastOf(SHELF_WANT_OFFLINE));
		}

		return Option.match(stillMissing(hub, work, edition), {
			onNone: () => $.model,
			onSome: ({ title, author }) =>
				$.evolve({ wanting: Option.some(work) }).run(
					WantBook.make({
						input: { work, title, author, format: edition },
					}).pipe(
						Command.map((outcome) =>
							ShelfPageMessage.AnsweredShelfWant({
								work,
								edition,
								title,
								outcome,
							})
						)
					)
				),
		});
	}
);

type ShelfWantRefusal = Extract<
	Failure<typeof WantBookCommand>,
	{ readonly rejection: unknown }
>["rejection"];

export const refusalOf = (rejection: ShelfWantRefusal): string =>
	Match.value(rejection).pipe(
		Match.tag(
			"EmptySearch",
			() => "Not sent: the book has no title or author to search by."
		),
		Match.tag("Forbidden", () => "Not sent: only an admin can want a book."),
		Match.orElse(() => "Not sent: the desk refused it.")
	);

export const answeredShelfWant = ShelfPageDef.update(
	"AnsweredShelfWant",
	($, { edition, title, outcome }) => {
		const settled = $.evolve({ wanting: Option.none() });

		return WantBookOutcome.match(outcome, {
			Succeeded: () =>
				settled
					.run(Nav.Desk.push().pipe(Command.asNoop))
					.send(HubKey, toastOf(wantedOf(edition, title))),
			Failed: ({ failure }) =>
				Match.value(failure).pipe(
					Match.tagsExhaustive({
						Rejected: ({ rejection }) =>
							settled.send(HubKey, toastOf(refusalOf(rejection))),
						Denied: () =>
							settled
								.send(HubKey, toastOf(SHELF_WANT_NOT_SENT))
								.send(HubKey, HubRequest.RequestedRecheck()),
						Unknown: () =>
							settled
								.send(HubKey, toastOf(SHELF_WANT_NOT_SENT))
								.send(HubKey, HubRequest.LostConnection()),
					})
				),
		});
	}
);
