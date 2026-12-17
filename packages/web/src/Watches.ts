import type {
	WantedBook,
	WatchedAuthor,
} from "@prosody/domain/Acquisition/Wanted.view";
import type { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import type { AuthorId } from "@prosody/domain/Library/Author.id";
import type { WorkId } from "@prosody/domain/Library/Work.id";
import { Option } from "effect";
import { Command } from "effect/ui";

import {
	CatalogueMatch,
	isLibraryReady,
	matchCatalogueBook,
} from "./CatalogueMatch.ts";
import {
	changeReleases,
	DESK_TAB_ID,
	DeskPageDef,
	DeskPageMessage,
	MintRelease,
	withProblem,
} from "./DeskUpdate.ts";
import type { DeskPageModel } from "./DeskUpdate.ts";
import { FocusIfLost } from "./Dom.ts";
import { HubKey } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import type { DeskReleases, ReleaseRef } from "./Model.ts";
import {
	DismissAuthorRelease,
	DismissAuthorReleaseOutcome,
	UnwatchAuthor,
	WantBook,
	WantBookOutcome,
} from "./Prosody.ts";
import {
	addedOf,
	clearProblem,
	deskFailed,
	OFFLINE_PROBLEM,
	toastOf,
	toOutcome,
} from "./Wants.ts";

export const releaseIdOf = ({ author, key }: ReleaseRef): string =>
	`${author}/${key}`;

const isBusy = ({ asked, dismissing }: DeskReleases, id: string): boolean =>
	asked.includes(id) || dismissing.includes(id);

const without = (
	model: DeskPageModel,
	isDone: (id: string) => boolean
): DeskPageModel =>
	changeReleases(model, ({ asked, dismissing }) => ({
		asked: asked.filter((id) => !isDone(id)),
		dismissing: dismissing.filter((id) => !isDone(id)),
	}));

const freeing = (release: ReleaseRef) =>
	DeskPageDef.update(($) =>
		without($.model, (id) => id === releaseIdOf(release))
	);

type Named = Pick<WantedBook, "author" | "title">;

interface Released extends Named {
	readonly aliases: ReadonlyArray<string>;
}

const releasedIn = (
	hub: HubShared,
	{ author, key }: ReleaseRef
): Option.Option<Released> =>
	Option.flatMap(hub.wanted, ({ watches }) =>
		Option.flatMap(
			Option.fromUndefinedOr<WatchedAuthor | undefined>(watches[author]),
			({ name, aliases, discovered }) =>
				Option.map(
					Option.fromUndefinedOr(discovered.find((work) => work.key === key)),
					({ title }) => ({ title, author: name, aliases })
				)
		)
	);

const matchReleased = (hub: HubShared, { title, author, aliases }: Released) =>
	matchCatalogueBook(hub, title, author, aliases);

const wanting = (
	work: WorkId,
	release: ReleaseRef,
	{ title, author }: Released,
	format: WantedFormat
) =>
	WantBook.make({ input: { work, title, author, format } }).pipe(
		Command.map((outcome) =>
			DeskPageMessage.AnsweredReleaseWant({
				release,
				toast: addedOf({ title, author }, format),
				outcome,
			})
		)
	);

const dismissalOf = (release: ReleaseRef) =>
	DismissAuthorRelease.make({ input: release }).pipe(
		Command.map((outcome) =>
			DeskPageMessage.AnsweredDismissal({ release, outcome })
		)
	);

export const clickedFindRelease = DeskPageDef.update(
	"ClickedFindRelease",
	($, { release }) => {
		const { hub } = $.reads;
		const { format } = $.model.search;
		const id = releaseIdOf(release);

		if (!hub.isOnline) {
			return withProblem($.model, OFFLINE_PROBLEM);
		}

		if (!isLibraryReady(hub) || isBusy($.model.releases, id)) {
			return $.model;
		}

		const asked = $.set(
			changeReleases(clearProblem($.model), (releases) => ({
				...releases,
				asked: [...releases.asked, id],
			}))
		);

		return Option.match(releasedIn(hub, release), {
			onNone: () => $.model,
			onSome: (released) =>
				CatalogueMatch.match(matchReleased(hub, released), {
					OnShelfBoth: () => $.model,
					AlreadyWanted: () => $.model,
					OnShelfOne: ({ work, missing }) =>
						asked.run(wanting(work, release, released, missing)),
					Available: ({ work }) =>
						work === null
							? asked.run(MintRelease.make({ release, format }))
							: asked.run(wanting(work, release, released, format)),
				}),
		});
	}
);

export const mintedRelease = DeskPageDef.update(
	"MintedRelease",
	($, { work, release, format }) => {
		const { hub } = $.reads;

		if (!hub.isOnline) {
			return $.combine(
				freeing(release),
				DeskPageDef.update((step) => withProblem(step.model, OFFLINE_PROBLEM))
			);
		}

		const freed = $.combine(freeing(release));

		if (!isLibraryReady(hub)) {
			return freed;
		}

		return Option.match(releasedIn(hub, release), {
			onNone: () => freed,
			onSome: (released) =>
				CatalogueMatch.match(matchReleased(hub, released), {
					OnShelfBoth: () => freed,
					AlreadyWanted: () => freed,
					OnShelfOne: ({ work: held, missing }) =>
						$.run(wanting(held, release, released, missing)),
					Available: ({ work: held }) =>
						$.run(wanting(held ?? work, release, released, format)),
				}),
		});
	}
);

export const answeredReleaseWant = DeskPageDef.update(
	"AnsweredReleaseWant",
	($, { release, toast, outcome }) =>
		WantBookOutcome.match(outcome, {
			Succeeded: () =>
				$.reads.hub.isOnline
					? $.run(dismissalOf(release)).send(HubKey, toastOf(toast))
					: $.combine(freeing(release)).send(HubKey, toastOf(toast)),
			Failed: ({ failure }) => $.combine(freeing(release), deskFailed(failure)),
		})
);

export const clickedDismissRelease = DeskPageDef.update(
	"ClickedDismissRelease",
	($, { release }) => {
		const id = releaseIdOf(release);

		if (!$.reads.hub.isOnline) {
			return withProblem($.model, OFFLINE_PROBLEM);
		}

		return isBusy($.model.releases, id)
			? $.model
			: $.set(
					changeReleases(clearProblem($.model), (releases) => ({
						...releases,
						dismissing: [...releases.dismissing, id],
					}))
				).run(dismissalOf(release));
	}
);

export const answeredDismissal = DeskPageDef.update(
	"AnsweredDismissal",
	($, { release, outcome }) =>
		DismissAuthorReleaseOutcome.match(outcome, {
			Succeeded: () => $.model,
			Failed: ({ failure }) => $.combine(freeing(release), deskFailed(failure)),
		})
);

export const changedHub = DeskPageDef.update("ChangedHub", ($) => {
	const { asked, dismissing } = $.model.releases;

	if (asked.length === 0 && dismissing.length === 0) {
		return $.model;
	}

	return Option.match($.reads.hub.wanted, {
		onNone: () => $.model,
		onSome: ({ watches }) => {
			const listed = new Set(
				Object.entries(watches).flatMap(([author, { discovered }]) =>
					discovered.map(({ key }) => `${author}/${key}`)
				)
			);

			const isGone = (id: string): boolean => !listed.has(id);

			return [...asked, ...dismissing].some(isGone)
				? $.set(without($.model, isGone)).run(
						FocusIfLost.make({ selector: `#${DESK_TAB_ID.watching}` })
					)
				: $.model;
		},
	});
});

export const unwatching = (author: AuthorId, name: string) =>
	DeskPageDef.update(($) =>
		$.reads.hub.isOnline
			? $.set(clearProblem($.model))
					.run(
						UnwatchAuthor.make({ input: { author } }).pipe(
							Command.map(toOutcome)
						)
					)
					.send(HubKey, toastOf(`Stopped watching ${name}`))
			: withProblem($.model, OFFLINE_PROBLEM)
	);
