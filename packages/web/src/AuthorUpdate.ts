import type { WantBook as WantBookCommand } from "@prosody/domain/Acquisition/WantBook.command";
import { WantedFormat } from "@prosody/domain/Acquisition/WantedFormat";
import { AuthorId } from "@prosody/domain/Library/Author.id";
import { WorkId } from "@prosody/domain/Library/Work.id";
import { Effect, Match, Option, Schema } from "effect";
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
import { FocusIfLost, FocusPage } from "./Dom.ts";
import { AuthorTarget, HubKey, HubRequest } from "./HubContract.ts";
import { WantBook, WantBookOutcome } from "./Prosody.ts";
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

export const AuthorPageProps = Schema.Struct({ target: AuthorTarget });

export type AuthorPageProps = typeof AuthorPageProps.Type;

export const AuthorPageModel = Schema.Struct({
	format: WantedFormat,
	asked: Schema.Array(Asked),
	hasLoaded: Schema.Boolean,
	isBioOpen: Schema.Boolean,
	isExtrasOpen: Schema.Boolean,
});

export type AuthorPageModel = typeof AuthorPageModel.Type;

export const INITIAL_AUTHOR_PAGE: AuthorPageModel = {
	format: DEFAULT_FORMAT,
	asked: [],
	hasLoaded: false,
	isBioOpen: false,
	isExtrasOpen: false,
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

export const changedHub = AuthorPageDef.update("ChangedHub", ($) => {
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
