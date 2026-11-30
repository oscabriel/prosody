import { Command } from "@effect/ui";
import type { AbandonGrab as AbandonGrabCommand } from "@prosody/domain/Acquisition/AbandonGrab.command";
import type { GrabRelease as GrabReleaseCommand } from "@prosody/domain/Acquisition/GrabRelease.command";
import type { ReleasePayload as ReleasePayloadCommand } from "@prosody/domain/Acquisition/ReleasePayload.command";
import type { ResumeGrab as ResumeGrabCommand } from "@prosody/domain/Acquisition/ResumeGrab.command";
import type { SearchAgain as SearchAgainCommand } from "@prosody/domain/Acquisition/SearchAgain.command";
import type { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import type { WithdrawWant as WithdrawWantCommand } from "@prosody/domain/Acquisition/WithdrawWant.command";
import type { CorrectTitle as CorrectTitleCommand } from "@prosody/domain/Library/CorrectTitle.command";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Match, Option } from "effect";

import {
	changeDesk,
	DeskPageDef,
	DeskPageMessage,
	MintWork,
	withProblem,
} from "./DeskUpdate.ts";
import type { DeskOutcome, DeskPageModel } from "./DeskUpdate.ts";
import { HubKey, HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { SearchAgain, WantBook, WithdrawWant } from "./Prosody.ts";
import type { Failure } from "./Prosody.ts";

export const toastOf = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

export const toOutcome = (outcome: DeskOutcome) =>
	DeskPageMessage.ReceivedDeskOutcome({ outcome });

export const OFFLINE_PROBLEM = "Can't reach the desk, so nothing was sent.";

export const clearProblem = (model: DeskPageModel): DeskPageModel =>
	changeDesk(model, (desk) => ({ ...desk, problem: Option.none() }));

export const submittedWant = DeskPageDef.update("SubmittedWant", ($) => {
	const title = $.model.desk.title.trim();
	const author = $.model.desk.author.trim();

	if (title === "" || author === "") {
		return withProblem($.model, "Give both a title and an author.");
	}

	if (!$.reads.hub.isOnline) {
		return withProblem(
			$.model,
			"Can't reach the desk. Your book is still in the form."
		);
	}

	return $.evolve({
		desk: (desk) => ({
			...desk,
			title: "",
			author: "",
			problem: Option.none(),
		}),
		deskUi: (ui) => ({ ...ui, tab: "wants" as const }),
	})
		.run(MintWork.make({ title, author }))
		.send(HubKey, toastOf(`Added “${title}” — searching for offers`));
});

export const mintedWork = DeskPageDef.update(
	"MintedWork",
	($, { work, title, author }) =>
		$.run(
			WantBook.make({
				target: WorkId.make(work),
				input: { title, author },
			}).pipe(Command.map(toOutcome))
		)
);

export const wantTitleOf = (
	wanted: HubShared["wanted"],
	work: string
): string =>
	Option.match(wanted, {
		onNone: () => "the book",
		onSome: ({ wants, catalogue }) =>
			catalogue[work]?.title ?? wants[work]?.title ?? "the book",
	});

export const clickedSearchAgain = DeskPageDef.update(
	"ClickedSearchAgain",
	($, { work }) =>
		$.reads.hub.isOnline
			? $.set(clearProblem($.model))
					.run(
						SearchAgain.make({
							target: WorkId.make(work),
							input: {},
						}).pipe(Command.map(toOutcome))
					)
					.send(
						HubKey,
						toastOf(
							`Searching again for ${wantTitleOf($.reads.hub.wanted, work)}`
						)
					)
			: withProblem($.model, OFFLINE_PROBLEM)
);

export const withdrawing = (work: string) =>
	DeskPageDef.update(($) =>
		$.reads.hub.isOnline
			? $.set(clearProblem($.model))
					.run(
						WithdrawWant.make({
							target: WorkId.make(work),
							input: {},
						}).pipe(Command.map(toOutcome))
					)
					.send(HubKey, toastOf("Withdrew want"))
			: withProblem($.model, OFFLINE_PROBLEM)
	);

type DeskFailure = Failure<
	| typeof AbandonGrabCommand
	| typeof CorrectTitleCommand
	| typeof GrabReleaseCommand
	| typeof ReleasePayloadCommand
	| typeof ResumeGrabCommand
	| typeof SearchAgainCommand
	| typeof WantBookCommand
	| typeof WithdrawWantCommand
>;

type Refusal = Extract<
	DeskFailure,
	{ readonly rejection: unknown }
>["rejection"];

export const refusalOf = (rejection: Refusal): Option.Option<string> =>
	Match.value(rejection).pipe(
		Match.tag("ReleaseNotOffered", () =>
			Option.some(
				"That offer is gone. Search again, and grab one of the new offers."
			)
		),
		Match.tag("StillObligated", ({ hours }) =>
			Option.some(`Not released: it owes ${hours} more hours of seeding.`)
		),
		Match.tag("OnTheShelf", () =>
			Option.some("It is on the shelf, so its title stays.")
		),
		Match.orElse(() => Option.none())
	);

const NOT_SENT = "Not sent: the model could not be reached.";

export const deskFailed = (failure: DeskFailure) =>
	DeskPageDef.update(($) =>
		Match.value(failure).pipe(
			Match.tagsExhaustive({
				Rejected: ({ rejection }) =>
					changeDesk($.model, (desk) => ({
						...desk,
						problem: refusalOf(rejection),
					})),
				Denied: () => withProblem($.model, NOT_SENT),
				Unknown: () =>
					$.set(withProblem($.model, NOT_SENT)).send(
						HubKey,
						HubRequest.LostConnection()
					),
			})
		)
	);

export const receivedDeskOutcome = DeskPageDef.update(
	"ReceivedDeskOutcome",
	($, { outcome }) =>
		Match.value(outcome).pipe(
			Match.tagsExhaustive({
				Succeeded: () => $.model,
				Failed: ({ failure }) => $.combine(deskFailed(failure)),
			})
		)
);
