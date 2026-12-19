import type { Contents } from "@prosody/domain/Reading/Copy";
import type { Sentence } from "@prosody/domain/Reading/Sentence";
import { Option } from "effect";
import type { Html } from "effect/ui/html";

import { FetchBook } from "./Copy.ts";
import { FocusPageIfLost } from "./Dom.ts";
import { searchIcon } from "./Icons.ts";
import { Book, Section } from "./Model.ts";
import type { SearchHit } from "./Model.ts";
import { RoomMessage } from "./RoomContract.ts";
import type { Room } from "./RoomContract.ts";
import { closed, isOpen, openerId, opened, panelId } from "./RoomPanels.ts";
import { ariaBool, sheetHeadView } from "./RoomParts.ts";
import {
	chapterOf,
	hasListeningPlace,
	titleOf,
	turnTo,
	withRoom,
} from "./Steps.ts";
import type { Step } from "./Steps.ts";
import { Show } from "./Text.ts";
import { indexOf, sectionOf, sentenceOf, spanOf } from "./Timeline.ts";

const TOKEN = /<[^>]*>|[^<]+/gu;

const SENTENCE_OPENS = /^<span\b[^>]*\bid\s*=\s*["'](?<id>ps-[^"']+)["']/iu;

const SPAN_OPENS = /^<span\b/iu;

const SPAN_CLOSES = /^<\/span\s*>/iu;

const SELF_CLOSING = /\/\s*>$/u;

const BREAKS = /^<(?:br|img|hr)\b/iu;

const ENTITY = /&(?<name>#x[\da-f]+|#\d+|[a-z]+);/giu;

const SPACES = /\s+/gu;

const SINGLE_QUOTES = /[\u2018\u2019]/gu;

const DOUBLE_QUOTES = /[\u201C\u201D]/gu;

const MOST_CODE_POINT = 0x10_ff_ff;

const LEADING_PART = /^\S*\s/u;

const TRAILING_PART = /\s\S*$/u;

const NAMED = new Map([
	["amp", "&"],
	["lt", "<"],
	["gt", ">"],
	["quot", '"'],
	["apos", "'"],
	["nbsp", " "],
	["lsquo", "‘"],
	["rsquo", "’"],
	["ldquo", "“"],
	["rdquo", "”"],
	["mdash", "—"],
	["ndash", "–"],
	["hellip", "…"],
]);

export const LEAST = 2;

const MOST = 200;

const BEFORE = 40;

const AFTER = 80;

export interface Said {
	readonly id: string;
	readonly text: string;
}

const charOf = (code: number, whole: string): string =>
	Number.isInteger(code) && code >= 0 && code <= MOST_CODE_POINT
		? String.fromCodePoint(code)
		: whole;

const decoded = (text: string): string =>
	text.replaceAll(ENTITY, (whole, name: string) => {
		if (name.startsWith("#x") || name.startsWith("#X")) {
			return charOf(Number.parseInt(name.slice(2), 16), whole);
		}

		if (name.startsWith("#")) {
			return charOf(Number(name.slice(1)), whole);
		}

		return NAMED.get(name.toLowerCase()) ?? whole;
	});

export const foldSearch = (text: string): string =>
	text
		.replaceAll(SINGLE_QUOTES, "'")
		.replaceAll(DOUBLE_QUOTES, '"')
		.replaceAll(SPACES, " ")
		.toLocaleLowerCase();

const tidied = (text: string): string =>
	decoded(text).replaceAll(SPACES, " ").trim();

export const sentencesIn = (html: string): ReadonlyArray<Said> => {
	const said: Array<Said> = [];
	const open = { id: "", depth: 0, text: "" };

	for (const [token] of html.matchAll(TOKEN)) {
		if (!token.startsWith("<")) {
			if (open.depth > 0) {
				open.text += token;
			}

			continue;
		}

		if (open.depth === 0) {
			const id = SENTENCE_OPENS.exec(token)?.groups?.id;

			if (id !== undefined && !SELF_CLOSING.test(token)) {
				open.id = id;
				open.depth = 1;
				open.text = "";
			}

			continue;
		}

		if (SPAN_CLOSES.test(token)) {
			open.depth -= 1;

			if (open.depth === 0) {
				said.push({ id: open.id, text: tidied(open.text) });
			}
		} else if (SPAN_OPENS.test(token) && !SELF_CLOSING.test(token)) {
			open.depth += 1;
		} else if (BREAKS.test(token)) {
			open.text += " ";
		}
	}

	return said;
};

const saidCache = new WeakMap<object, ReadonlyArray<Said>>();

const saidIn = (
	section: typeof Section.cases.Fetched.Type
): ReadonlyArray<Said> => {
	const cached = saidCache.get(section);

	if (cached !== undefined) {
		return cached;
	}

	const said = sentencesIn(section.html);

	saidCache.set(section, said);

	return said;
};

const leadOf = (text: string): string =>
	text.length <= BEFORE
		? text
		: `…${text.slice(-BEFORE).replace(LEADING_PART, "")}`;

const trailOf = (text: string): string =>
	text.length <= AFTER
		? text
		: `${text.slice(0, AFTER).replace(TRAILING_PART, "")}…`;

export const searchBook = (
	contents: Contents,
	sections: Readonly<Record<string, Section>>,
	query: string
): ReadonlyArray<SearchHit> => {
	const needle = foldSearch(query.trim());
	const hits: Array<SearchHit> = [];

	if (needle.length < LEAST) {
		return hits;
	}

	for (const [index, { path }] of contents.sections.entries()) {
		const section = sections[path];

		if (section === undefined || !Section.guards.Fetched(section)) {
			continue;
		}

		for (const { id, text } of saidIn(section)) {
			const at = foldSearch(text).indexOf(needle);

			if (at === -1) {
				continue;
			}

			hits.push({
				section: index,
				sentence: sentenceOf(path, id),
				before: leadOf(text.slice(0, at)),
				match: text.slice(at, at + needle.length),
				after: trailOf(text.slice(at + needle.length)),
			});

			if (hits.length >= MOST) {
				return hits;
			}
		}
	}

	return hits;
};

const missingIn = (room: Room, contents: Contents): ReadonlyArray<string> =>
	contents.sections
		.map(({ path }) => path)
		.filter((path) => {
			const section = room.sections[path];

			return section === undefined || Section.guards.Failed(section);
		});

const rehit = (room: Room, query: string): Room =>
	Book.match(room.book, {
		Open: ({ contents }) => ({
			...room,
			searchQuery: query,
			searchHits: searchBook(contents, room.sections, query),
		}),
		Opening: () => room,
		Unmade: () => room,
		Failed: () => room,
	});

export const openSearch = (room: Room, fromPlayerSheet: boolean): Step => {
	const [next, commands] = opened(room, "search", fromPlayerSheet);

	if (!isOpen(next, "search") || next.isSearching) {
		return [next, commands];
	}

	return Book.match(next.book, {
		Open: ({ contents }): Step => {
			const paths = missingIn(next, contents);

			return paths.length === 0
				? [rehit(next, next.searchQuery), commands]
				: [
						{ ...rehit(next, next.searchQuery), isSearching: true },
						[...commands, FetchBook.make({ work: next.work, paths })],
					];
		},
		Opening: (): Step => [next, commands],
		Unmade: (): Step => [next, commands],
		Failed: (): Step => [next, commands],
	});
};

export const changeSearch = (room: Room, query: string): Step => [
	rehit(room, query),
	[],
];

export const fetchedBook = (
	room: Room,
	work: string,
	sections: Readonly<Record<string, string>>
): Step =>
	withRoom(room, work, (open) => {
		const held = Object.fromEntries(
			Object.entries(sections)
				.filter(([path]) => {
					const section = open.sections[path];

					return section === undefined || !Section.guards.Fetched(section);
				})
				.map(([path, html]) => [path, Section.Fetched({ html })])
		);

		return [
			rehit(
				{
					...open,
					sections: { ...open.sections, ...held },
					isSearching: false,
				},
				open.searchQuery
			),
			[],
		];
	});

export const searchResult = (room: Room, sentence: Sentence): Step =>
	Book.match(room.book, {
		Open: ({ contents }): Step => {
			const index = indexOf(contents, sectionOf(sentence));

			if (index === -1) {
				return [room, []];
			}

			const [left] = closed(room);
			const place = chapterOf(room, contents);

			const [turned, fetches] = turnTo(
				{
					...left,
					isFollowing: !hasListeningPlace(room),
					returnChapter:
						room.isPlaying || index === place
							? room.returnChapter
							: Option.some(place),
				},
				index
			);

			return [
				{
					...turned,
					landAt: "marked",
					found: Option.some(sentence),
					chromeHidden: false,
				},
				[
					...fetches,
					Show.make({ id: spanOf(sentence), block: "center" }),
					FocusPageIfLost.make(),
				],
			];
		},
		Opening: (): Step => [room, []],
		Unmade: (): Step => [room, []],
		Failed: (): Step => [room, []],
	});

export const searchButtonView = (h: Html.H<RoomMessage>, room: Room) =>
	h.button
		.id(openerId("search"))
		.class("icon-btn")
		.attrs({
			type: "button",
			"aria-label": "Search this book",
			title: "Search this book (/)",
			"aria-expanded": ariaBool(isOpen(room, "search")),
			"aria-controls": panelId("search"),
		})
		.on("click", () =>
			RoomMessage.OpenedPanel({ panel: "search", fromPlayerSheet: false })
		)
		.children(searchIcon(h, 20));

const foundOf = (count: number): string =>
	count === 0
		? "No matches"
		: `${count >= MOST ? `${MOST}+` : count} ${count === 1 ? "match" : "matches"}`;

const offlineCountOf = (room: Room, isTyped: boolean): string =>
	isTyped
		? `${foundOf(room.searchHits.length)} in the chapters already loaded (offline)`
		: "Offline: searching only the chapters already loaded";

const countOf = (room: Room, contents: Contents, isOnline: boolean): string => {
	const isTyped = room.searchQuery.trim().length >= LEAST;

	if (!isOnline && missingIn(room, contents).length > 0) {
		return offlineCountOf(room, isTyped);
	}

	if (!isTyped) {
		return room.isSearching ? "Gathering the whole book…" : "";
	}

	const found = foundOf(room.searchHits.length);

	return room.isSearching ? `${found} so far…` : found;
};

const hitView = (h: Html.H<RoomMessage>, contents: Contents, hit: SearchHit) =>
	h.li.key(hit.sentence).children(
		h.button
			.attr("type", "button")
			.class("search-hit")
			.on("click", () =>
				RoomMessage.ClickedSearchResult({ sentence: hit.sentence })
			)
			.children(
				h.span
					.class("search-hit-chapter")
					.attr("dir", "auto")
					.children(titleOf(contents, hit.section, "text")),
				h.span
					.class("search-hit-text")
					.attr("dir", "auto")
					.children(hit.before, h.mark.children(hit.match), hit.after)
			)
	);

export const searchView = (
	h: Html.H<RoomMessage>,
	room: Room,
	contents: Contents,
	isOnline: boolean
) =>
	h.aside
		.key("search")
		.id(panelId("search"))
		.class("drawer-left is-right search-drawer")
		.attrs({ role: "dialog", "aria-label": "Search this book" })
		.children(
			sheetHeadView(h, "Search", "Close search"),
			h.div.class("search-field").children(
				h.label
					.class("sr-only")
					.attr("for", "room-search")
					.children("Search this book"),
				h.input
					.id("room-search")
					.class("input")
					.attrs({
						type: "search",
						placeholder: "Words or a phrase",
						autocomplete: "off",
						enterkeyhint: "search",
						spellcheck: "false",
					})
					.value(room.searchQuery)
					.on("input", ({ value }) =>
						RoomMessage.ChangedSearch({ query: value })
					)
			),
			h.p
				.class("search-count")
				.attrs({ role: "status", "aria-live": "polite" })
				.children(countOf(room, contents, isOnline)),
			h.div.class("sheet-body search-body").children(
				h.ol
					.class("search-list")
					.attr("aria-label", "Matches")
					.children(room.searchHits.map((hit) => hitView(h, contents, hit)))
			)
		);
