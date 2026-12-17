import type { SeriesPosition } from "@prosody/domain/Library/Catalogue";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { CatalogueMatch } from "./CatalogueMatch.ts";
import { roomHref } from "./Route.ts";
import { badgeView, firstLetterOf, HideBrokenCover } from "./Ui.ts";
import { EDITION_LABEL } from "./WantStatus.ts";
import type { Edition } from "./WantStatus.ts";

export const countOf = (count: number, one: string, many: string): string =>
	count === 1 ? `1 ${one}` : `${count} ${many}`;

export const placeOf = ({ position }: SeriesPosition): string =>
	position === null || position.trim() === "" ? "" : `#${position}`;

const imageView = <M>(h: Html.H<M>, src: string) =>
	h.img
		.key(src)
		.class("cover-img")
		.attrs({
			src,
			alt: "",
			loading: "lazy",
			decoding: "async",
			referrerpolicy: "no-referrer",
		})
		.onMount(HideBrokenCover());

export const pictureView = <M>(
	h: Html.H<M>,
	{ name, src }: { readonly name: string; readonly src: string | null }
) =>
	h.div
		.class("cover-frame")
		.children(
			h.span
				.class("cover-initial")
				.attr("aria-hidden", "true")
				.children(firstLetterOf(name)),
			src !== null && imageView(h, src)
		);

const FIND_LABEL: Readonly<Record<Edition, string>> = {
	text: "Find ebook",
	audio: "Find audiobook",
};

export interface OfferedBook<M, C> {
	readonly title: string;
	readonly match: CatalogueMatch;
	readonly isReady: boolean;
	readonly isAsked: boolean;
	readonly onFind: M;
	readonly wantedView: (work: string) => C;
}

export const bookActionsView = <M, C extends View.Children<M>>(
	h: Html.H<M>,
	{ title, match, isReady, isAsked, onFind, wantedView }: OfferedBook<M, C>
) => {
	const actions = h.div.class("catalogue-actions");

	const findView = (label: string) =>
		h.button
			.attrs({
				type: "button",
				"aria-label": `${isAsked ? "Adding" : label}: ${title}`,
				"aria-disabled": isAsked ? "true" : undefined,
			})
			.class("btn btn-secondary btn-sm")
			.disabled(!isReady)
			.on("click", () => onFind)
			.children(isAsked ? "Adding…" : label);

	return CatalogueMatch.match(match, {
		OnShelfBoth: ({ work }) =>
			actions.children(
				badgeView(h, "On shelf", "ok", false),
				h.a
					.class("btn btn-ghost btn-sm")
					.attrs({ href: roomHref(work), "aria-label": `Open: ${title}` })
					.children("Open")
			),
		OnShelfOne: ({ owned, missing }) =>
			actions.children(
				badgeView(h, `${EDITION_LABEL[owned]} on shelf`, "ok", false),
				findView(FIND_LABEL[missing])
			),
		AlreadyWanted: ({ work }) =>
			actions.children(badgeView(h, "Wanted", "ink", false), wantedView(work)),
		Available: () => actions.children(false, findView("Find offers")),
	});
};

export const booksSkeletonView = <M>(h: Html.H<M>) =>
	h.div
		.class("catalogue-books")
		.attr("aria-hidden", "true")
		.children(
			["62%", "48%", "70%", "54%"].map((width) =>
				h.div
					.class("catalogue-book")
					.children(
						h.div.class("skeleton catalogue-skel-cover"),
						h.div
							.class("catalogue-book-body")
							.children(
								h.div.class("skeleton catalogue-skel-title").style({ width }),
								h.div.class("skeleton catalogue-skel-meta")
							)
					)
			)
		);
