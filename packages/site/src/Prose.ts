import { Cause, Duration, Effect, Option, Predicate, Stream } from "effect";
import { Mount } from "effect/ui";
import { Markdown } from "effect/ui/html";
import type { Html } from "effect/ui/html";

import type { SiteMessage } from "./Model.ts";

export interface Anchor {
	readonly id: string;
	readonly text: string;
}

const isHeading = Predicate.isTagged("Heading");

const plain = (inline: Markdown.Inline): string => {
	if ("value" in inline) {
		return inline.value;
	}

	return "content" in inline ? inline.content.map(plain).join("") : "";
};

const baseSlugOf = (text: string): string =>
	text
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/gu, "-")
		.replaceAll(/^-|-$/gu, "");

const uniqueAnchor = (
	counts: Map<string, number>,
	content: ReadonlyArray<Markdown.Inline>
): Anchor => {
	const text = content.map(plain).join("");
	const base = baseSlugOf(text);
	const seen = counts.get(base) ?? 0;

	counts.set(base, seen + 1);

	return {
		id: seen === 0 ? base : `${base}-${seen + 1}`,
		text,
	};
};

export const anchorsOf = (document: Markdown.Document): Array<Anchor> => {
	const counts = new Map<string, number>();

	return document.blocks.flatMap((block) => {
		if (!isHeading(block)) {
			return [];
		}

		const anchor = uniqueAnchor(counts, block.content);

		return block.level === 2 ? [anchor] : [];
	});
};

const copyFrom = (button: HTMLButtonElement) =>
	Effect.gen(function* () {
		const text =
			button.parentElement?.querySelector("pre code")?.textContent ?? "";

		if (text === "" || navigator.clipboard === undefined) {
			return;
		}

		const ok = yield* Effect.tryPromise({
			try: async () => {
				await navigator.clipboard.writeText(text);
			},
			catch: (cause) => new Cause.UnknownError(cause),
		}).pipe(
			Effect.as(true),
			Effect.orElseSucceed(() => false)
		);

		if (!ok) {
			return;
		}

		button.textContent = "Copied";
		button.dataset.copied = "true";

		yield* Effect.sleep(Duration.millis(1800));

		button.textContent = "Copy";
		delete button.dataset.copied;
	});

export const CopyCode = Mount.makeStream(
	"CopyCode",
	{},
	(button: HTMLButtonElement): Stream.Stream<SiteMessage> => {
		if (!(button instanceof HTMLButtonElement)) {
			return Stream.empty;
		}

		return Stream.fromEventListener(button, "click").pipe(
			Stream.switchMap(() =>
				Stream.fromEffect(copyFrom(button)).pipe(Stream.drain)
			)
		);
	}
);

export const proseView = (
	h: Html.H<SiteMessage>,
	document: Markdown.Document
) => {
	const counts = new Map<string, number>();

	return Markdown.view(h, document, {
		views: {
			Heading: (_tags, { level, content }, children) => {
				const anchor = uniqueAnchor(counts, content);

				const link = h.a
					.class("anchor")
					.attrs({
						href: `#${anchor.id}`,
						"aria-label": `Link to ${anchor.text}`,
					})
					.children("#");

				return level <= 2
					? h.h2.id(anchor.id).children(children, link)
					: h.h3.id(anchor.id).children(children, link);
			},
			CodeBlock: (_tags, { value, language }) => {
				const codeAttrs = Option.match(language, {
					onNone: (): Record<string, string> => ({}),
					onSome: (lang): Record<string, string> =>
						lang === "" ? {} : { class: `language-${lang}` },
				});

				return h.div
					.class("code-block")
					.children(
						h.pre
							.attr("tabindex", "0")
							.children(h.code.attrs(codeAttrs).children(value)),
						h.button
							.class("copy-code")
							.attrs({ type: "button", "aria-label": "Copy code" })
							.onMount(CopyCode())
							.children("Copy")
					);
			},
			Table: (_tags, _table, headerRow, bodyRows) =>
				h.div
					.class("table")
					.attrs({
						tabindex: "0",
						role: "region",
						"aria-label": "Scrollable table",
					})
					.children(
						h.table.children(
							h.thead.children(headerRow),
							h.tbody.children(bodyRows)
						)
					),
		},
	}).class("prose");
};
