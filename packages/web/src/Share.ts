import { Effect, Option } from "effect";
import { Command, Component } from "effect/ui";

import { SHARE_PATH } from "./SharePath.ts";
import {
	ShelfPageDef,
	ShelfPageMessage,
	EMPTY_ADD_IMPORT,
} from "./ShelfUpdate.ts";
import type { AddImportDraft } from "./ShelfUpdate.ts";

const SHARE_STORE = "prosody:share";

const LINK = /https?:\/\/[^\s<>"]+/giu;

const CAPTION_LENGTH = 300;

const linkIn = (value: string): Option.Option<string> => {
	const links = value.match(LINK) ?? [];

	return links.length === 1
		? Option.fromUndefinedOr(links[0]).pipe(
				Option.map((link) => link.replace(/[.,;:!?'”’]+$/u, ""))
			)
		: Option.none();
};

const withoutLastLink = (text: string, link: string): string =>
	text.endsWith(link) ? text.slice(0, text.length - link.length).trim() : text;

export const draftOfShare = (hash: string): Option.Option<AddImportDraft> => {
	const shared = new URLSearchParams(hash.replace(/^#/u, ""));
	const title = (shared.get("title") ?? "").trim();
	const text = (shared.get("text") ?? "").trim();

	const link = Option.orElse(linkIn(shared.get("url") ?? ""), () =>
		linkIn(text)
	);

	const source = Option.getOrElse(link, () => "");
	const words = withoutLastLink(text, source);

	if (source === "" && words === "") {
		return Option.none();
	}

	const isCaption = source !== "" && words.length <= CAPTION_LENGTH;

	return Option.some({
		...EMPTY_ADD_IMPORT,
		isOpen: true,
		mode: isCaption ? "link" : "text",
		format: "text",
		link: source,
		text: words,
		title,
		source,
	});
};

export const isShareWaiting: Effect.Effect<boolean> = Effect.try({
	try: () => sessionStorage.getItem(SHARE_STORE) !== null,
	catch: () => "unavailable",
}).pipe(Effect.orElseSucceed(() => false));

export const receiveShare: Effect.Effect<void> = Effect.try({
	try: () => {
		if (location.pathname === SHARE_PATH) {
			const { hash } = location;

			history.replaceState(history.state, "", "/");
			sessionStorage.setItem(SHARE_STORE, hash);
		}
	},
	catch: () => "unavailable",
}).pipe(Effect.ignore);

const takeShare: Effect.Effect<Option.Option<string>> = Effect.try({
	try: () => {
		const shared = Option.fromNullOr(sessionStorage.getItem(SHARE_STORE));

		sessionStorage.removeItem(SHARE_STORE);

		return shared;
	},
	catch: () => "unavailable",
}).pipe(Effect.orElseSucceed(() => Option.none()));

export const TakeShare = Command.make("TakeShare", {}, () =>
	Effect.map(takeShare, (shared) =>
		Option.match(Option.flatMap(shared, draftOfShare), {
			onNone: () => Component.noop,
			onSome: (draft) => ShelfPageMessage.ReceivedShare({ draft }),
		})
	)
);

export const receivedShare = ShelfPageDef.update(
	"ReceivedShare",
	($, { draft }) => $.evolve({ adding: draft })
);
