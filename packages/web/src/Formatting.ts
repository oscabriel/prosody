import type { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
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
import type { DeskPageModel } from "./DeskUpdate.ts";
import { HubKey } from "./HubContract.ts";
import type { FormatChange } from "./Model.ts";
import { SearchAgain } from "./Prosody.ts";
import { toastOf, toOutcome, wantTitleOf } from "./Wants.ts";
import {
	FORMAT_LABEL,
	FORMATS,
	formatOf,
	soughtEditionsOf,
} from "./WantStatus.ts";

type H = Html.H<DeskPageMessage>;

export const WANT_FORMAT = "want-format";

export const formatButtonOf = (work: string): string => `format-${work}`;

const reformatNameOf = (work: string): string => `reformat-${work}`;

export const formatOptionOf = (name: string, format: WantedFormat): string =>
	`${name}-${format}`;

interface Picker<M> {
	readonly name: string;
	readonly format: WantedFormat;
	readonly isDisabled: boolean;
	readonly onPick: (format: WantedFormat) => M;
}

export const formatPickerView = <M>(
	h: Html.H<M>,
	{ name, format, isDisabled, onPick }: Picker<M>
) =>
	h.fieldset
		.class("format-picker")
		.disabled(isDisabled)
		.children(
			h.legend.class("field-label").children("Format"),
			h.div.class("segmented format-options").children(
				FORMATS.map((option) =>
					h.label
						.key(option)
						.class("segmented-btn format-option")
						.children(
							h.input
								.id(formatOptionOf(name, option))
								.class("format-radio")
								.attrs({ type: "radio", name, value: option })
								.checked(option === format)
								.on("change", () => onPick(option)),
							h.span.children(FORMAT_LABEL[option])
						)
				)
			)
		);

export const reformatView = (h: H, change: FormatChange, isOnline: boolean) =>
	h.form
		.class("inline-edit")
		.attrs({ novalidate: "", "aria-label": "Change format" })
		.on("submit", DeskPageMessage.SubmittedFormat())
		.children(
			formatPickerView(h, {
				name: reformatNameOf(change.work),
				format: change.format,
				isDisabled: false,
				onPick: (format) => DeskPageMessage.PickedFormat({ format }),
			}),
			h.div
				.class("inline-edit-actions")
				.children(
					h.button
						.attr("type", "submit")
						.class("btn btn-primary btn-sm")
						.disabled(!isOnline)
						.children("Save"),
					h.button
						.attr("type", "button")
						.class("btn btn-ghost btn-sm")
						.on("click", DeskPageMessage.ClickedCancelFormat())
						.children("Cancel")
				)
		);

export const changeFormatView = (h: H, work: string, isOnline: boolean) =>
	h.button
		.attr("type", "button")
		.id(formatButtonOf(work))
		.class("btn btn-ghost btn-sm")
		.disabled(!isOnline)
		.on("click", DeskPageMessage.ClickedChangeFormat({ work }))
		.children("Change format");

const closed = (model: DeskPageModel): DeskPageModel =>
	changeDesk(model, (desk) => ({ ...desk, reformatting: Option.none() }));

export const clickedChangeFormat = DeskPageDef.update(
	"ClickedChangeFormat",
	($, { work }) =>
		Option.match(
			Option.flatMap($.reads.hub.wanted, ({ wants }) =>
				Option.fromUndefinedOr(wants[work])
			),
			{
				onNone: () => $.model,
				onSome: (book) => {
					const format = formatOf(book);

					return $.set(
						changeDesk($.model, (desk) => ({
							...desk,
							correcting: Option.none(),
							reformatting: Option.some({ work, format }),
						}))
					).run(
						FocusOnDesk.make({
							id: formatOptionOf(reformatNameOf(work), format),
						})
					);
				},
			}
		)
);

export const pickedFormat = DeskPageDef.update(
	"PickedFormat",
	($, { format }) =>
		changeDesk($.model, (desk) => ({
			...desk,
			reformatting: Option.map(desk.reformatting, (change) => ({
				...change,
				format,
			})),
		}))
);

export const clickedCancelFormat = DeskPageDef.update(
	"ClickedCancelFormat",
	($) =>
		Option.match($.model.desk.reformatting, {
			onNone: () => $.model,
			onSome: ({ work }) =>
				$.set(closed($.model)).run(
					FocusOnDesk.make({ id: formatButtonOf(work) })
				),
		})
);

export const submittedFormat = DeskPageDef.update("SubmittedFormat", ($) =>
	Option.match($.model.desk.reformatting, {
		onNone: () => $.model,
		onSome: ({ work, format }) => {
			if (!$.reads.hub.isOnline) {
				return withProblem(
					$.model,
					"Can't reach the desk. Your change is still in the form."
				);
			}

			const focus = FocusOnDesk.make({ id: formatButtonOf(work) });

			const isUnchanged = Option.exists($.reads.hub.wanted, ({ wants }) => {
				const book = wants[work];

				return book !== undefined && formatOf(book) === format;
			});

			if (isUnchanged) {
				return $.set(closed($.model)).run(focus);
			}

			return $.set(
				changeDesk(closed($.model), (desk) => ({
					...desk,
					problem: Option.none(),
				}))
			)
				.run(
					SearchAgain.make({
						input: { work: WorkId.make(work), format },
					}).pipe(Command.map(toOutcome)),
					focus
				)
				.send(
					HubKey,
					toastOf(
						`Requesting ${soughtEditionsOf(format)} of ${wantTitleOf($.reads.hub.wanted, work)}`
					)
				);
		},
	})
);
