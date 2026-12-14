import { WorkId } from "@prosody/domain/Library/Work.id";
import { Option } from "effect";
import { Command } from "effect/ui";
import type { Html } from "effect/ui/html";

import {
	changeDesk,
	DeskPageDef,
	DeskPageMessage,
	FocusOnDesk,
	withProblem,
} from "./DeskUpdate.ts";
import { HubKey } from "./HubContract.ts";
import type { Correction } from "./Model.ts";
import { CorrectTitle } from "./Prosody.ts";
import { missingOf, toastOf, toOutcome } from "./Wants.ts";

type H = Html.H<DeskPageMessage>;

const titleFieldOf = (work: string): string => `correct-title-${work}`;

const authorFieldOf = (work: string): string => `correct-author-${work}`;

const correctButtonOf = (work: string): string => `correct-${work}`;

export const correctionView = (
	h: H,
	correction: Correction,
	isOnline: boolean
) =>
	h.form
		.class("inline-edit")
		.attrs({ novalidate: "", "aria-label": "Correct the title" })
		.on("submit", DeskPageMessage.SubmittedCorrection())
		.children(
			h.div.class("field-group").children(
				h.label
					.class("field-label")
					.attr("for", titleFieldOf(correction.work))
					.children("Title"),
				h.input
					.id(titleFieldOf(correction.work))
					.class("input input-compact")
					.attrs({ name: "title", required: "", autocomplete: "off" })
					.value(correction.title)
					.on("input", ({ value }) =>
						DeskPageMessage.ChangedCorrectTitle({ value })
					)
			),
			h.div.class("field-group").children(
				h.label
					.class("field-label")
					.attr("for", authorFieldOf(correction.work))
					.children("Author"),
				h.input
					.id(authorFieldOf(correction.work))
					.class("input input-compact")
					.attrs({ name: "author", required: "", autocomplete: "off" })
					.value(correction.author)
					.on("input", ({ value }) =>
						DeskPageMessage.ChangedCorrectAuthor({ value })
					)
			),
			h.button
				.attr("type", "submit")
				.class("btn btn-primary btn-sm")
				.disabled(!isOnline)
				.children("Save"),
			h.button
				.attr("type", "button")
				.class("btn btn-ghost btn-sm")
				.on("click", DeskPageMessage.ClickedCancelCorrection())
				.children("Cancel")
		);

export const correctView = (
	h: H,
	work: string,
	isFixed: boolean,
	isOnline: boolean
) =>
	!isFixed &&
	h.button
		.attr("type", "button")
		.id(correctButtonOf(work))
		.class("btn btn-ghost btn-sm")
		.disabled(!isOnline)
		.on("click", DeskPageMessage.ClickedCorrect({ work }))
		.children("Correct the title");

export const clickedCorrect = DeskPageDef.update(
	"ClickedCorrect",
	($, { work }) => {
		const named = Option.flatMap($.reads.hub.wanted, ({ wants, catalogue }) =>
			Option.fromUndefinedOr(catalogue[work] ?? wants[work])
		);

		const field = Option.exists(
			Option.flatMap(named, missingOf),
			(missing) => missing === "author"
		)
			? authorFieldOf(work)
			: titleFieldOf(work);

		return $.set(
			changeDesk($.model, (desk) => ({
				...desk,
				reformatting: Option.none(),
				correcting: Option.map(named, ({ title, author }) => ({
					work,
					title,
					author,
				})),
			}))
		).run(FocusOnDesk.make({ id: field }));
	}
);

export const clickedCancelCorrection = DeskPageDef.update(
	"ClickedCancelCorrection",
	($) => {
		const cleared = changeDesk($.model, (desk) => ({
			...desk,
			correcting: Option.none(),
		}));

		return Option.match($.model.desk.correcting, {
			onNone: () => cleared,
			onSome: ({ work }) =>
				$.set(cleared).run(FocusOnDesk.make({ id: correctButtonOf(work) })),
		});
	}
);

export const changedCorrectTitle = DeskPageDef.update(
	"ChangedCorrectTitle",
	($, { value }) =>
		changeDesk($.model, (desk) => ({
			...desk,
			correcting: Option.map(desk.correcting, (correction) => ({
				...correction,
				title: value,
			})),
		}))
);

export const changedCorrectAuthor = DeskPageDef.update(
	"ChangedCorrectAuthor",
	($, { value }) =>
		changeDesk($.model, (desk) => ({
			...desk,
			correcting: Option.map(desk.correcting, (correction) => ({
				...correction,
				author: value,
			})),
		}))
);

export const submittedCorrection = DeskPageDef.update(
	"SubmittedCorrection",
	($) =>
		Option.match($.model.desk.correcting, {
			onNone: () => $.model,
			onSome: ({ work, title, author }) => {
				if (title.trim() === "" || author.trim() === "") {
					return withProblem($.model, "Give both a title and an author.");
				}

				if (!$.reads.hub.isOnline) {
					return withProblem(
						$.model,
						"Can't reach the desk. Your correction is still in the form."
					);
				}

				return $.set(
					changeDesk($.model, (desk) => ({
						...desk,
						correcting: Option.none(),
						problem: Option.none(),
					}))
				)
					.run(
						CorrectTitle.make({
							input: {
								work: WorkId.make(work),
								title: title.trim(),
								author: author.trim(),
							},
						}).pipe(Command.map(toOutcome)),
						FocusOnDesk.make({ id: correctButtonOf(work) })
					)
					.send(HubKey, toastOf("Title updated"));
			},
		})
);
