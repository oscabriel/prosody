import {
	MAX_IMPORT_BYTES,
	MAX_PDF_BYTES,
} from "@prosody/domain/Import/ImportMeta";
import type { StagedImport } from "@prosody/domain/Import/ImportMeta";
import { Clock, Effect, Match, Option, Queue, Stream } from "effect";
import { Command, Component, Mount } from "effect/ui";

import { focusSelector } from "./Dom.ts";
import { HubKey, HubRequest } from "./HubContract.ts";
import {
	AllocateRetryKey,
	StageArticle,
	StageImport,
	StagePdf,
} from "./ImportApi.ts";
import type { ImportApiError } from "./ImportApi.ts";
import { SaveImport, SaveImportOutcome } from "./Prosody.ts";
import {
	ADD_IMPORT_TEXT_ID,
	EMPTY_ADD_IMPORT,
	ShelfPageDef,
	ShelfPageMessage,
} from "./ShelfUpdate.ts";
import type { AddImportDraft } from "./ShelfUpdate.ts";

const StampSave = Command.make("StampSaveImport", {}, () =>
	Clock.currentTimeMillis.pipe(
		Effect.map((at) => ShelfPageMessage.StampedSaveImport({ at }))
	)
);

const FocusImportText = Command.make("FocusImportText", {}, () =>
	focusSelector(`#${ADD_IMPORT_TEXT_ID}`).pipe(Effect.as(Component.noop))
);

const linkOf = (value: string): string => {
	const trimmed = value.trim();

	return trimmed === "" || /^[a-z][a-z\d+.-]*:/iu.test(trimmed)
		? trimmed
		: `https://${trimmed}`;
};

const cleanOptional = (value: string): string | null => {
	const trimmed = value.trim();

	return trimmed === "" ? null : trimmed;
};

const formatForFilename = (name: string): "markdown" | "text" =>
	/\.(?:md|markdown|mdown|mkd)$/iu.test(name) ? "markdown" : "text";

const isPdf = ({ name, type }: File): boolean =>
	type === "application/pdf" || /\.pdf$/iu.test(name);

const titleFromFilename = (name: string): string =>
	name
		.replace(/\.[^.]+$/u, "")
		.replaceAll(/[-_]+/gu, " ")
		.trim();

export const ReadImportFile = Mount.makeStream(
	"ReadImportFile",
	{},
	(node: HTMLElement) =>
		Stream.callback<ShelfPageMessage>((queue) =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const onChange = () => {
						if (!(node instanceof HTMLInputElement)) {
							return;
						}

						const file = node.files?.[0];

						if (file === undefined) {
							return;
						}

						if (isPdf(file)) {
							Queue.offerUnsafe(
								queue,
								file.size > MAX_PDF_BYTES
									? ShelfPageMessage.FailedImportFile({
											reason: "This PDF is larger than 20 MB.",
										})
									: ShelfPageMessage.ChosePdf({ file })
							);
							node.value = "";

							return;
						}

						if (file.size > MAX_IMPORT_BYTES) {
							Queue.offerUnsafe(
								queue,
								ShelfPageMessage.FailedImportFile({
									reason: "This file is larger than the 2 MB import limit.",
								})
							);
							node.value = "";

							return;
						}

						const format = formatForFilename(file.name);

						const read = async () => {
							try {
								const text = await file.text();

								Queue.offerUnsafe(
									queue,
									ShelfPageMessage.LoadedImportFile({
										name: file.name,
										format,
										text,
									})
								);
							} catch {
								Queue.offerUnsafe(
									queue,
									ShelfPageMessage.FailedImportFile({
										reason: "Could not read the selected file",
									})
								);
							}
						};

						void read();

						node.value = "";
					};

					node.addEventListener("change", onChange);

					return onChange;
				}),
				(onChange) =>
					Effect.sync(() => {
						node.removeEventListener("change", onChange);
					})
			)
		)
);

const invalidatePreview = (draft: AddImportDraft): AddImportDraft => ({
	...draft,
	retrySeq: draft.retrySeq + 1,
	retryKey: "",
	isStaging: false,
	staged: Option.none(),
	problem: Option.none(),
});

export const openedAddImport = ShelfPageDef.update("OpenedAddImport", ($) =>
	$.evolve({
		adding: {
			...$.model.adding,
			isOpen: true,
			problem: Option.none(),
		},
	})
);

export const closedAddImport = ShelfPageDef.update("ClosedAddImport", ($) =>
	$.model.adding.isSaving
		? $.model
		: $.evolve({
				adding: {
					...$.model.adding,
					isOpen: false,
					isStaging: false,
					retrySeq: $.model.adding.isStaging
						? $.model.adding.retrySeq + 1
						: $.model.adding.retrySeq,
					retryKey: $.model.adding.isStaging ? "" : $.model.adding.retryKey,
					problem: Option.none(),
				},
			})
);

export const selectedImportMode = ShelfPageDef.update(
	"SelectedImportMode",
	($, { mode }) =>
		$.model.adding.mode === mode
			? $.model
			: $.evolve({
					adding: invalidatePreview({ ...$.model.adding, mode }),
				})
);

export const changedImportLink = ShelfPageDef.update(
	"ChangedImportLink",
	($, { value }) =>
		$.evolve({
			adding: invalidatePreview({ ...$.model.adding, link: value }),
		})
);

export const chosePastingInstead = ShelfPageDef.update(
	"ChosePastingInstead",
	($) => {
		const { adding } = $.model;

		return $.evolve({
			adding: invalidatePreview({
				...adding,
				mode: "text",
				source:
					adding.source.trim() === "" ? linkOf(adding.link) : adding.source,
			}),
		}).run(FocusImportText.make());
	}
);

export const changedImportFormat = ShelfPageDef.update(
	"ChangedImportFormat",
	($, { format }) =>
		$.evolve({
			adding: invalidatePreview({ ...$.model.adding, format }),
		})
);

export const changedImportKind = ShelfPageDef.update(
	"ChangedImportKind",
	($, { kind }) =>
		$.evolve({
			adding: invalidatePreview({ ...$.model.adding, kind }),
		})
);

export const changedImportText = ShelfPageDef.update(
	"ChangedImportText",
	($, { value }) =>
		$.evolve({
			adding: invalidatePreview({ ...$.model.adding, text: value }),
		})
);

export const changedImportTitle = ShelfPageDef.update(
	"ChangedImportTitle",
	($, { value }) =>
		$.evolve({
			adding: invalidatePreview({ ...$.model.adding, title: value }),
		})
);

export const changedImportByline = ShelfPageDef.update(
	"ChangedImportByline",
	($, { value }) =>
		$.evolve({
			adding: invalidatePreview({ ...$.model.adding, byline: value }),
		})
);

export const changedImportSource = ShelfPageDef.update(
	"ChangedImportSource",
	($, { value }) =>
		$.evolve({
			adding: invalidatePreview({ ...$.model.adding, source: value }),
		})
);

export const loadedImportFile = ShelfPageDef.update(
	"LoadedImportFile",
	($, { name, format, text }) => {
		const inferred = titleFromFilename(name);

		const title =
			$.model.adding.title.trim() === "" ? inferred : $.model.adding.title;

		return $.evolve({
			adding: invalidatePreview({
				...$.model.adding,
				format,
				text,
				title,
			}),
		});
	}
);

export const chosePdf = ShelfPageDef.update("ChosePdf", ($, { file }) =>
	$.evolve({
		adding: invalidatePreview({
			...$.model.adding,
			pdf: Option.some(file),
			kind: "document",
		}),
	})
);

export const removedPdf = ShelfPageDef.update("RemovedPdf", ($) =>
	$.evolve({
		adding: invalidatePreview({ ...$.model.adding, pdf: Option.none() }),
	})
);

export const failedImportFile = ShelfPageDef.update(
	"FailedImportFile",
	($, { reason }) =>
		$.evolve({
			adding: { ...$.model.adding, problem: Option.some(reason) },
		})
);

const stageDraftCommand = (draft: AddImportDraft, retryKey: string) => {
	const outcome = {
		onSuccess: (staged: StagedImport) =>
			ShelfPageMessage.ReceivedStagedImport({ staged, retryKey }),
		onFailure: ({ reason }: ImportApiError) =>
			ShelfPageMessage.FailedStageImport({ reason, retryKey }),
	};

	if (draft.mode === "link") {
		return Command.match(
			StageArticle.make({ url: linkOf(draft.link), retryKey }),
			outcome
		);
	}

	if (Option.isSome(draft.pdf)) {
		return Command.match(
			StagePdf.make({
				file: draft.pdf.value,
				title: draft.title.trim(),
				byline: draft.byline.trim(),
				retryKey,
			}),
			outcome
		);
	}

	return Command.match(
		StageImport.make({
			format: draft.format,
			kind: draft.kind,
			text: draft.text,
			title: cleanOptional(draft.title),
			byline: cleanOptional(draft.byline),
			language: null,
			source: cleanOptional(draft.source),
			retryKey,
		}),
		outcome
	);
};

export const requestedPreviewImport = ShelfPageDef.update(
	"RequestedPreviewImport",
	($) => {
		const { adding } = $.model;

		if (adding.isStaging || adding.isSaving) {
			return $.model;
		}

		const isLink = adding.mode === "link";

		const isBlank = isLink
			? adding.link.trim() === ""
			: Option.isNone(adding.pdf) && adding.text.trim() === "";

		if (isBlank) {
			return $.evolve({
				adding: {
					...adding,
					problem: Option.some(
						isLink
							? "Paste a link first."
							: "Paste text or choose a file first."
					),
				},
			});
		}

		if (adding.retryKey === "") {
			return $.evolve({
				adding: {
					...adding,
					isStaging: true,
					problem: Option.none(),
				},
			}).run(
				AllocateRetryKey.make().pipe(
					Command.map((retryKey) =>
						ShelfPageMessage.AllocatedRetryKey({ retryKey })
					)
				)
			);
		}

		const next: AddImportDraft = {
			...adding,
			isStaging: true,
			problem: Option.none(),
		};

		return $.evolve({ adding: next }).run(
			stageDraftCommand(next, next.retryKey)
		);
	}
);

export const allocatedRetryKey = ShelfPageDef.update(
	"AllocatedRetryKey",
	($, { retryKey }) => {
		const { adding } = $.model;

		if (!adding.isStaging || adding.retryKey !== "") {
			return $.model;
		}

		const next: AddImportDraft = {
			...adding,
			retrySeq: adding.retrySeq + 1,
			retryKey,
		};

		return $.evolve({ adding: next }).run(stageDraftCommand(next, retryKey));
	}
);

export const receivedStagedImport = ShelfPageDef.update(
	"ReceivedStagedImport",
	($, { staged, retryKey }) =>
		$.model.adding.retryKey === retryKey && $.model.adding.isStaging
			? $.evolve({
					adding: {
						...$.model.adding,
						isStaging: false,
						staged: Option.some(staged),
						problem: Option.none(),
					},
				})
			: $.model
);

export const failedStageImport = ShelfPageDef.update(
	"FailedStageImport",
	($, { reason, retryKey }) =>
		$.model.adding.retryKey === retryKey && $.model.adding.isStaging
			? $.evolve({
					adding: {
						...$.model.adding,
						isStaging: false,
						problem: Option.some(reason),
					},
				})
			: $.model
);

export const returnedToImportDraft = ShelfPageDef.update(
	"ReturnedToImportDraft",
	($) =>
		$.model.adding.isSaving
			? $.model
			: $.evolve({
					adding: {
						...$.model.adding,
						staged: Option.none(),
						problem: Option.none(),
					},
				})
);

export const confirmedSaveImport = ShelfPageDef.update(
	"ConfirmedSaveImport",
	($) => {
		const { adding } = $.model;

		if (adding.isSaving || Option.isNone(adding.staged)) {
			return $.model;
		}

		return $.evolve({
			adding: { ...adding, isSaving: true, problem: Option.none() },
		}).run(StampSave.make());
	}
);

export const stampedSaveImport = ShelfPageDef.update(
	"StampedSaveImport",
	($, { at }) =>
		Option.match($.model.adding.staged, {
			onNone: () =>
				$.evolve({ adding: { ...$.model.adding, isSaving: false } }),
			onSome: (staged) =>
				$.set($.model).run(
					SaveImport.make({
						input: {
							importId: staged.importId,
							uploadId: staged.uploadId,
							format: staged.format,
							kind: staged.kind,
							bytes: staged.bytes,
							digest: staged.digest,
							at,
						},
					}).pipe(
						Command.map((outcome) =>
							ShelfPageMessage.AnsweredSaveImport({ outcome })
						)
					)
				),
		})
);

export const answeredSaveImport = ShelfPageDef.update(
	"AnsweredSaveImport",
	($, { outcome }) =>
		SaveImportOutcome.match(outcome, {
			Succeeded: () =>
				$.evolve({
					adding: {
						...EMPTY_ADD_IMPORT,
						retrySeq: $.model.adding.retrySeq + 1,
					},
				})
					.send(
						HubKey,
						HubRequest.RequestedToast({
							message: "Saved to your shelf",
							action: Option.none(),
						})
					)
					.send(HubKey, HubRequest.RequestedRefreshImportMeta()),
			Failed: ({ failure }) =>
				Match.value(failure).pipe(
					Match.tagsExhaustive({
						Rejected: () =>
							$.evolve({
								adding: {
									...$.model.adding,
									isSaving: false,
									problem: Option.some(
										"Could not save this import. Try again."
									),
								},
							}),
						Denied: () =>
							$.evolve({
								adding: {
									...$.model.adding,
									isSaving: false,
									problem: Option.some("Sign in again to save."),
								},
							}).send(HubKey, HubRequest.RequestedRecheck()),
						Unknown: () =>
							$.evolve({
								adding: {
									...$.model.adding,
									isSaving: false,
									problem: Option.some(
										"Lost connection while saving. Your draft is still here."
									),
								},
							}).send(HubKey, HubRequest.LostConnection()),
					})
				),
		})
);
