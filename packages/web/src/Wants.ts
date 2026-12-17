import type { AbandonGrab as AbandonGrabCommand } from "@prosody/domain/Acquisition/AbandonGrab.command";
import type { DismissAuthorRelease as DismissAuthorReleaseCommand } from "@prosody/domain/Acquisition/DismissAuthorRelease.command";
import type { GrabRelease as GrabReleaseCommand } from "@prosody/domain/Acquisition/GrabRelease.command";
import type { ReleasePayload as ReleasePayloadCommand } from "@prosody/domain/Acquisition/ReleasePayload.command";
import type { ResumeGrab as ResumeGrabCommand } from "@prosody/domain/Acquisition/ResumeGrab.command";
import type { SearchAgain as SearchAgainCommand } from "@prosody/domain/Acquisition/SearchAgain.command";
import type { UnwatchAuthor as UnwatchAuthorCommand } from "@prosody/domain/Acquisition/UnwatchAuthor.command";
import type { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import type { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import type { WithdrawWant as WithdrawWantCommand } from "@prosody/domain/Acquisition/WithdrawWant.command";
import type { CorrectTitle as CorrectTitleCommand } from "@prosody/domain/Library/CorrectTitle.command";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Match, Option } from "effect";
import { Command } from "effect/ui";

import {
	changeDesk,
	DeskPageDef,
	DeskPageMessage,
	FocusOnDesk,
	forgetAsked,
	MintWork,
	withProblem,
} from "./DeskUpdate.ts";
import type { DeskOutcome, DeskPageModel } from "./DeskUpdate.ts";
import { HubKey, HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { SearchAgain, WantBook, WithdrawWant } from "./Prosody.ts";
import type { Failure } from "./Prosody.ts";
import { DEFAULT_FORMAT, EDITION_LABEL } from "./WantStatus.ts";

export const toastOf = (message: string) =>
	HubRequest.RequestedToast({ message, action: Option.none() });

export const toOutcome = (outcome: DeskOutcome) =>
	DeskPageMessage.ReceivedDeskOutcome({ outcome });

export const OFFLINE_PROBLEM = "Can't reach the desk, so nothing was sent.";

export const EMPTY_SEARCH = "Enter a title, an author, or both.";

export const WANT_TITLE_ID = "want-title";

export const WANT_AUTHOR_ID = "want-author";

export const wantHeadingOf = (work: string): string => `want-${work}`;

export const clearProblem = (model: DeskPageModel): DeskPageModel =>
	changeDesk(model, (desk) => ({ ...desk, problem: Option.none() }));

export type Missing = "title" | "author";

interface Named {
	readonly title: string;
	readonly author: string;
}

export const missingOf = ({ title, author }: Named): Option.Option<Missing> => {
	if (title.trim() === "") {
		return Option.some("title");
	}

	return author.trim() === "" ? Option.some("author") : Option.none();
};

export const givenOf = (missing: Missing): Missing =>
	missing === "title" ? "author" : "title";

export const nameOf = ({ title, author }: Named): string =>
	title.trim() === "" ? author : title;

export const missingNoteOf = (missing: Missing): string =>
	`To grab an offer, add the ${missing} with “Correct the title”.`;

const soughtOf = (format: WantedFormat): string =>
	format === "both" ? "offers" : `the ${EDITION_LABEL[format].toLowerCase()}`;

export const addedOf = (named: Named, format: WantedFormat): string =>
	Option.match(missingOf(named), {
		onNone: () =>
			`Added “${nameOf(named)}” — searching for ${soughtOf(format)}`,
		onSome: (missing) =>
			`Added “${nameOf(named)}” — searching by ${givenOf(missing)} alone`,
	});

export const submittedWant = DeskPageDef.update("SubmittedWant", ($) => {
	const title = $.model.desk.title.trim();
	const author = $.model.desk.author.trim();
	const { format } = $.model.desk;

	if (title === "" && author === "") {
		return $.set(withProblem($.model, EMPTY_SEARCH)).run(
			FocusOnDesk.make({ id: WANT_TITLE_ID })
		);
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
			format: DEFAULT_FORMAT,
			problem: Option.none(),
		}),
		deskUi: (ui) => ({ ...ui, tab: "wants" as const }),
	})
		.run(MintWork.make({ title, author, format }))
		.send(HubKey, toastOf(addedOf({ title, author }, format)));
});

export const mintedWork = DeskPageDef.update(
	"MintedWork",
	($, { work, title, author, format }) =>
		$.run(
			WantBook.make({
				input: { work: WorkId.make(work), title, author, format },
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
			[catalogue[work]?.title, wants[work]?.title, wants[work]?.author].find(
				(name) => name !== undefined && name.trim() !== ""
			) ?? "the book",
	});

export const clickedSearchAgain = DeskPageDef.update(
	"ClickedSearchAgain",
	($, { work }) =>
		$.reads.hub.isOnline
			? $.set(clearProblem($.model))
					.run(
						SearchAgain.make({
							input: { work: WorkId.make(work) },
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
			? $.set(clearProblem(forgetAsked($.model)))
					.run(
						WithdrawWant.make({
							input: { work: WorkId.make(work) },
						}).pipe(Command.map(toOutcome))
					)
					.send(HubKey, toastOf("Withdrew want"))
			: withProblem($.model, OFFLINE_PROBLEM)
	);

type DeskFailure = Failure<
	| typeof AbandonGrabCommand
	| typeof CorrectTitleCommand
	| typeof DismissAuthorReleaseCommand
	| typeof GrabReleaseCommand
	| typeof ReleasePayloadCommand
	| typeof ResumeGrabCommand
	| typeof SearchAgainCommand
	| typeof UnwatchAuthorCommand
	| typeof WantBookCommand
	| typeof WithdrawWantCommand
>;

type Refusal = Extract<
	DeskFailure,
	{ readonly rejection: unknown }
>["rejection"];

export const refusalOf = (rejection: Refusal): Option.Option<string> =>
	Match.value(rejection).pipe(
		Match.tag("IncompleteBook", () =>
			Option.some(
				"Use “Correct the title” to add the missing title or author before grabbing."
			)
		),
		Match.tag("EmptySearch", () => Option.some(EMPTY_SEARCH)),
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
				Failed: ({ failure }) =>
					$.combine(
						DeskPageDef.update((step) => forgetAsked(step.model)),
						deskFailed(failure)
					),
			})
		)
);
