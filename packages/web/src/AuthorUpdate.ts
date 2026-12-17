import { comparableTitles } from "@prosody/domain/Acquisition/KnownWorks";
import type { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import type { AuthorBibliography } from "@prosody/domain/Library/Catalogue";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Match, Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import {
	CatalogueMatch,
	catalogueMatcherOf,
	isLibraryReady,
	matchCatalogueBook,
} from "./CatalogueMatch.ts";
import {
	AuthorBibliographyQuery,
	ReadAuthorAgain,
	ResolveAuthorQuery,
} from "./CatalogueQueries.ts";
import { freshWorkId } from "./DeskUpdate.ts";
import { FocusIfLost, FocusOn, FocusPage } from "./Dom.ts";
import { AuthorTarget, HubKey, HubRequest } from "./HubContract.ts";
import type { HubShared } from "./HubContract.ts";
import { ConfirmAction } from "./Model.ts";
import {
	UnwatchAuthor,
	UnwatchAuthorOutcome,
	WantBook,
	WantBookOutcome,
	WatchAuthor,
	WatchAuthorOutcome,
} from "./Prosody.ts";
import type { Failure } from "./Prosody.ts";
import { isAdmin } from "./Readers.ts";
import { deskPath, Nav } from "./Route.ts";
import {
	refusalOf,
	SHELF_WANT_NOT_SENT,
	SHELF_WANT_OFFLINE,
} from "./ShelfWant.ts";
import { addedOf, toastOf } from "./Wants.ts";
import { DEFAULT_FORMAT } from "./WantStatus.ts";

const Asked = Schema.Struct({
	key: Schema.String,
	title: Schema.String,
	author: Schema.String,
	aliases: Schema.optionalKey(Schema.Array(Schema.String)),
});

type Asked = typeof Asked.Type;

const WatchChange = Schema.Struct({
	author: AuthorId,
	name: Schema.String,
	isWatched: Schema.Boolean,
});

type WatchChange = typeof WatchChange.Type;

export const AuthorPageProps = Schema.Struct({ target: AuthorTarget });

export type AuthorPageProps = typeof AuthorPageProps.Type;

export const AuthorPageModel = Schema.Struct({
	format: WantedFormat,
	asked: Schema.Array(Asked),
	hasLoaded: Schema.Boolean,
	isBioOpen: Schema.Boolean,
	isExtrasOpen: Schema.Boolean,
	watching: Schema.Option(WatchChange),
	confirm: Schema.Option(ConfirmAction),
});

export type AuthorPageModel = typeof AuthorPageModel.Type;

export const INITIAL_AUTHOR_PAGE: AuthorPageModel = {
	format: DEFAULT_FORMAT,
	asked: [],
	hasLoaded: false,
	isBioOpen: false,
	isExtrasOpen: false,
	watching: Option.none(),
	confirm: Option.none(),
};

export const AuthorPageMessage = UiSchema.TaggedEnum({
	LoadedAuthor: {},
	ResolvedAuthor: { author: AuthorId },
	ChangedHub: {},
	ClickedReadAgain: {},
	PickedAuthorFormat: { format: WantedFormat },
	ToggledBio: {},
	ToggledExtras: {},
	ClickedFindOffers: { book: Asked },
	MintedAuthorWork: { work: WorkId, book: Asked, format: WantedFormat },
	AnsweredWant: {
		book: Asked,
		format: WantedFormat,
		outcome: WantBookOutcome,
	},
	ClickedWatch: {},
	ClickedStopWatching: {},
	ConfirmedAction: {},
	CancelledConfirm: {},
	AnsweredWatch: {
		change: WatchChange,
		outcome: Schema.Union([WatchAuthorOutcome, UnwatchAuthorOutcome]),
	},
});

export type AuthorPageMessage = typeof AuthorPageMessage.Type;

export const MintAuthorWork = Command.make(
	"MintAuthorWork",
	{ args: { book: Asked, format: WantedFormat } },
	({ book, format }) =>
		Effect.map(freshWorkId, (work) =>
			AuthorPageMessage.MintedAuthorWork({
				work: WorkId.make(work),
				book,
				format,
			})
		)
);

export const AuthorPageDef = Html.component({
	name: "AuthorPage",
	props: AuthorPageProps,
	model: AuthorPageModel,
	message: AuthorPageMessage,
	reads: {
		hub: { owner: HubKey, onChange: () => AuthorPageMessage.ChangedHub() },
	},
	queries: {
		bibliography: {
			query: AuthorBibliographyQuery,
			args: ({ model, props, reads }) =>
				(reads.hub.isOnline || model.hasLoaded) &&
				isAdmin(reads.hub) &&
				AuthorTarget.guards.ById(props.target)
					? { id: props.target.id }
					: undefined,
			onChange: (result) =>
				AsyncResult.isSuccess(result) && !result.waiting
					? AuthorPageMessage.LoadedAuthor()
					: undefined,
		},
		named: {
			query: ResolveAuthorQuery,
			args: ({ props, reads }) =>
				reads.hub.isOnline &&
				isAdmin(reads.hub) &&
				AuthorTarget.guards.ByName(props.target)
					? { name: props.target.name }
					: undefined,
			onChange: (result) =>
				AsyncResult.isSuccess(result) && !result.waiting
					? AuthorPageMessage.ResolvedAuthor({ author: result.value.id })
					: undefined,
		},
	},
	restore: false,
});

const withoutAsked = (
	model: AuthorPageModel,
	isDone: (book: Asked) => boolean
): AuthorPageModel => ({
	...model,
	asked: model.asked.filter((book) => !isDone(book)),
});

export const authorWorkIdOf = (key: string): string => `author-work-${key}`;

const focusRow = (key: string) =>
	FocusIfLost.make({ selector: `[id="${authorWorkIdOf(key)}"]` });

export const resolvedAuthor = AuthorPageDef.update(
	"ResolvedAuthor",
	($, { author }) =>
		$.run(Nav.Author.replace({ params: { author } }).pipe(Command.asNoop))
);

export const WATCH_AUTHOR_ID = "watch-author-btn";

export const isWatchedIn = (hub: HubShared, author: AuthorId): boolean =>
	Option.exists(hub.wanted, ({ watches }) => watches[author] !== undefined);

const settlingWatch = AuthorPageDef.update(($) =>
	$.evolve({
		watching: Option.filter(
			({ author, isWatched }) => isWatchedIn($.reads.hub, author) !== isWatched
		),
	})
);

const settlingAsked = AuthorPageDef.update(($) => {
	if ($.model.asked.length === 0) {
		return $.model;
	}

	const matchOf = catalogueMatcherOf($.reads.hub);

	const isSettled = ({ title, author, aliases }: Asked): boolean => {
		const match = matchOf(title, author, aliases);

		return (
			CatalogueMatch.guards.AlreadyWanted(match) ||
			CatalogueMatch.guards.OnShelfBoth(match)
		);
	};

	const settled = $.model.asked.filter(isSettled);

	return settled.length === 0
		? $.model
		: $.set(withoutAsked($.model, isSettled)).run(
				...settled.map(({ key }) => focusRow(key))
			);
});

export const changedHub = AuthorPageDef.update("ChangedHub", ($) =>
	$.combine(settlingWatch, settlingAsked)
);

export const clickedReadAgain = AuthorPageDef.update("ClickedReadAgain", ($) =>
	$.reads.hub.isOnline
		? $.run(ReadAuthorAgain.make({ target: $.props.target }), FocusPage.make())
		: $.model
);

const wanting = (work: WorkId, book: Asked, format: WantedFormat) =>
	WantBook.make({
		input: { work, title: book.title, author: book.author, format },
	}).pipe(
		Command.map((outcome) =>
			AuthorPageMessage.AnsweredWant({ book, format, outcome })
		)
	);

export const clickedFindOffers = AuthorPageDef.update(
	"ClickedFindOffers",
	($, { book }) => {
		const { hub } = $.reads;
		const { format } = $.model;

		if (!hub.isOnline) {
			return $.set($.model).send(HubKey, toastOf(SHELF_WANT_OFFLINE));
		}

		if (
			!isAdmin(hub) ||
			!isLibraryReady(hub) ||
			$.model.asked.some(({ key }) => key === book.key)
		) {
			return $.model;
		}

		const asked = $.evolve({ asked: (books) => [...books, book] });

		return CatalogueMatch.match(
			matchCatalogueBook(hub, book.title, book.author, book.aliases),
			{
				OnShelfBoth: () => $.model,
				AlreadyWanted: () => $.model,
				OnShelfOne: ({ work, missing }) =>
					asked.run(wanting(work, book, missing)),
				Available: ({ work }) =>
					work === null
						? asked.run(MintAuthorWork.make({ book, format }))
						: asked.run(wanting(work, book, format)),
			}
		);
	}
);

export const mintedAuthorWork = AuthorPageDef.update(
	"MintedAuthorWork",
	($, { work, book, format }) => {
		const { hub } = $.reads;
		const freed = $.set(withoutAsked($.model, ({ key }) => key === book.key));

		if (!hub.isOnline) {
			return freed.send(HubKey, toastOf(SHELF_WANT_OFFLINE));
		}

		if (!isAdmin(hub) || !isLibraryReady(hub)) {
			return freed;
		}

		return CatalogueMatch.match(
			matchCatalogueBook(hub, book.title, book.author, book.aliases),
			{
				OnShelfBoth: () => freed,
				AlreadyWanted: () => freed,
				OnShelfOne: ({ work: held, missing }) =>
					$.run(wanting(held, book, missing)),
				Available: ({ work: held }) =>
					$.run(wanting(held ?? work, book, format)),
			}
		);
	}
);

const addedToast = (book: Asked, format: WantedFormat) =>
	HubRequest.RequestedToast({
		message: addedOf(book, format),
		action: Option.some({ label: "View on desk", href: deskPath }),
	});

const wantFailed = (book: Asked, failure: Failure<typeof WantBookCommand>) =>
	AuthorPageDef.update(($) => {
		const freed = $.set(withoutAsked($.model, ({ key }) => key === book.key));

		return Match.value(failure).pipe(
			Match.tagsExhaustive({
				Rejected: ({ rejection }) =>
					freed.send(HubKey, toastOf(refusalOf(rejection))),
				Denied: () =>
					freed
						.send(HubKey, toastOf(SHELF_WANT_NOT_SENT))
						.send(HubKey, HubRequest.RequestedRecheck()),
				Unknown: () =>
					freed
						.send(HubKey, toastOf(SHELF_WANT_NOT_SENT))
						.send(HubKey, HubRequest.LostConnection()),
			})
		);
	});

export const answeredWant = AuthorPageDef.update(
	"AnsweredWant",
	($, { book, format, outcome }) =>
		WantBookOutcome.match(outcome, {
			Succeeded: () => $.set($.model).send(HubKey, addedToast(book, format)),
			Failed: ({ failure }) => $.combine(wantFailed(book, failure)),
		})
);

const worksOf = ({ series, standalone, extras }: AuthorBibliography) => [
	...series.flatMap(({ works }) => works),
	...standalone,
	...extras,
];

const watchOf = (page: AuthorBibliography) => {
	const works = worksOf(page);

	return {
		author: page.id,
		name: page.name,
		aliases: page.aliases,
		image: page.image,
		knownKeys: works.map(({ key }) => key),
		knownTitles: comparableTitles(works.map(({ title }) => title)),
	};
};

const answering = (change: WatchChange) =>
	Command.map(
		(
			outcome: typeof UnwatchAuthorOutcome.Type | typeof WatchAuthorOutcome.Type
		) => AuthorPageMessage.AnsweredWatch({ change, outcome })
	);

export const clickedWatch = AuthorPageDef.update("ClickedWatch", ($) => {
	const { hub } = $.reads;

	if (!hub.isOnline) {
		return $.set($.model).send(HubKey, toastOf(SHELF_WANT_OFFLINE));
	}

	if (
		!isAdmin(hub) ||
		!isLibraryReady(hub) ||
		Option.isSome($.model.watching)
	) {
		return $.model;
	}

	return Option.match(AsyncResult.value($.queries.bibliography), {
		onNone: () => $.model,
		onSome: (page) => {
			const change = { author: page.id, name: page.name, isWatched: true };

			return isWatchedIn(hub, page.id)
				? $.model
				: $.evolve({ watching: Option.some(change) }).run(
						WatchAuthor.make({ input: watchOf(page) }).pipe(answering(change))
					);
		},
	});
});

export const clickedStopWatching = AuthorPageDef.update(
	"ClickedStopWatching",
	($) =>
		Option.match(AsyncResult.value($.queries.bibliography), {
			onNone: () => $.model,
			onSome: ({ id, name }) =>
				$.reads.hub.isOnline && Option.isNone($.model.watching)
					? $.evolve({
							confirm: Option.some(
								ConfirmAction.UnwatchAuthor({ author: id, name })
							),
						})
					: $.model,
		})
);

const closingConfirm = AuthorPageDef.update(($) =>
	$.evolve({ confirm: Option.none() }).run(
		FocusOn.make({ id: WATCH_AUTHOR_ID })
	)
);

const unwatching = (author: AuthorId, name: string) =>
	AuthorPageDef.update(($) => {
		const change = { author, name, isWatched: false };

		return $.reads.hub.isOnline
			? $.evolve({ watching: Option.some(change) }).run(
					UnwatchAuthor.make({ input: { author } }).pipe(answering(change))
				)
			: $.set($.model).send(HubKey, toastOf(SHELF_WANT_OFFLINE));
	});

export const confirmedAction = AuthorPageDef.update("ConfirmedAction", ($) =>
	Option.match(
		Option.filter($.model.confirm, ConfirmAction.guards.UnwatchAuthor),
		{
			onNone: () => $.combine(closingConfirm),
			onSome: ({ author, name }) =>
				$.combine(closingConfirm, unwatching(author, name)),
		}
	)
);

export const cancelledConfirm = AuthorPageDef.update("CancelledConfirm", ($) =>
	$.combine(closingConfirm)
);

export const WATCH_REFUSED = "Not sent: the desk refused it.";

export const answeredWatch = AuthorPageDef.update(
	"AnsweredWatch",
	($, { change: { name, isWatched }, outcome }) => {
		const freed = $.evolve({ watching: Option.none() });

		return Match.value(outcome).pipe(
			Match.tagsExhaustive({
				Succeeded: () =>
					$.set($.model).send(
						HubKey,
						toastOf(
							isWatched
								? `Watching ${name} for new releases`
								: `Stopped watching ${name}`
						)
					),
				Failed: ({ failure }) =>
					Match.value(failure).pipe(
						Match.tagsExhaustive({
							Rejected: ({ rejection }) =>
								Predicate.isTagged(rejection, "NotWatching")
									? freed
									: freed.send(HubKey, toastOf(WATCH_REFUSED)),
							Denied: () =>
								freed
									.send(HubKey, toastOf(SHELF_WANT_NOT_SENT))
									.send(HubKey, HubRequest.RequestedRecheck()),
							Unknown: () =>
								freed
									.send(HubKey, toastOf(SHELF_WANT_NOT_SENT))
									.send(HubKey, HubRequest.LostConnection()),
						})
					),
			})
		);
	}
);
