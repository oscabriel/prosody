import type { Contents } from "@prosody/domain/Reading/Copy";
import type { Sentence } from "@prosody/domain/Reading/Sentence";
import { Option } from "effect";
import type { Html, HtmlBuilder } from "foldkit/html";

import { FetchBook } from "./Copy.ts";
import { searchIcon } from "./Icons.ts";
import { Book, Message, Section } from "./Model.ts";
import type { Model, Room, SearchHit } from "./Model.ts";
import { closed, isOpen, openerId, opened, panelId } from "./RoomPanels.ts";
import { sheetHeadView } from "./RoomParts.ts";
import { chapterOf, inRoom, titleOf, turnTo, withRoom } from "./Steps.ts";
import type { Return, Step } from "./Steps.ts";
import { Show } from "./Text.ts";
import { indexOf, sectionOf, sentenceOf, spanOf } from "./Timeline.ts";
import { FocusPageIfLost } from "./Ui.ts";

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

const saidIn = (section: typeof Section.Fetched.Type): ReadonlyArray<Said> => {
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

	return Book.match<Step>(next.book, {
		Open: ({ contents }) => {
			const paths = missingIn(next, contents);

			return paths.length === 0
				? [rehit(next, next.searchQuery), commands]
				: [
						{ ...rehit(next, next.searchQuery), isSearching: true },
						[...commands, FetchBook({ work: next.work, paths })],
					];
		},
		Opening: () => [next, commands],
		Unmade: () => [next, commands],
		Failed: () => [next, commands],
	});
};

export const changeSearch = (model: Model, query: string): Return =>
	inRoom(model, (room) => [rehit(room, query), []]);

export const fetchedBook = (
	model: Model,
	work: string,
	sections: Readonly<Record<string, string>>
): Return =>
	withRoom(model, work, (room) => {
		const held = Object.fromEntries(
			Object.entries(sections)
				.filter(([path]) => {
					const section = room.sections[path];

					return section === undefined || !Section.guards.Fetched(section);
				})
				.map(([path, html]) => [path, Section.Fetched({ html })])
		);

		return [
			rehit(
				{
					...room,
					sections: { ...room.sections, ...held },
					isSearching: false,
				},
				room.searchQuery
			),
			[],
		];
	});

export const searchResult = (model: Model, sentence: Sentence): Return =>
	inRoom(model, (room) =>
		Book.match<Step>(room.book, {
			Open: ({ contents }) => {
				const index = indexOf(contents, sectionOf(sentence));

				if (index === -1) {
					return [room, []];
				}

				const [left] = closed(room);
				const place = chapterOf(room, contents);

				const [turned, fetches] = turnTo(
					{
						...left,
						isFollowing: !room.isPlaying,
						returnChapter:
							room.isPlaying || index === place
								? room.returnChapter
								: Option.some(place),
					},
					index
				);

				return [
					{ ...turned, found: Option.some(sentence), chromeHidden: false },
					[
						...fetches,
						Show({ id: spanOf(sentence), block: "center" }),
						FocusPageIfLost(),
					],
				];
			},
			Opening: () => [room, []],
			Unmade: () => [room, []],
			Failed: () => [room, []],
		})
	);

export const searchButtonView = (room: Room, h: HtmlBuilder<Message>): Html =>
	h.button(
		[
			h.Type("button"),
			h.Id(openerId("search")),
			h.Class("icon-btn"),
			h.AriaLabel("Search this book"),
			h.Title("Search this book (/)"),
			h.AriaExpanded(isOpen(room, "search")),
			h.AriaControls(panelId("search")),
			h.OnClick(
				Message.OpenedPanel({ panel: "search", fromPlayerSheet: false })
			),
		],
		[searchIcon(h, 20)]
	);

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

const hitView = (
	contents: Contents,
	hit: SearchHit,
	h: HtmlBuilder<Message>
): Html =>
	h.keyed("li")(
		hit.sentence,
		[],
		[
			h.button(
				[
					h.Type("button"),
					h.Class("search-hit"),
					h.OnClick(Message.ClickedSearchResult({ sentence: hit.sentence })),
				],
				[
					h.span(
						[h.Class("search-hit-chapter"), h.Dir("auto")],
						[titleOf(contents, hit.section)]
					),
					h.span(
						[h.Class("search-hit-text"), h.Dir("auto")],
						[hit.before, h.mark([], [hit.match]), hit.after]
					),
				]
			),
		]
	);

export const searchView = (
	room: Room,
	contents: Contents,
	isOnline: boolean,
	h: HtmlBuilder<Message>
): Html => {
	const count = countOf(room, contents, isOnline);

	return h.keyed("aside")(
		"search",
		[
			h.Id(panelId("search")),
			h.Class("drawer-left is-right search-drawer"),
			h.Role("dialog"),
			h.AriaLabel("Search this book"),
		],
		[
			sheetHeadView("Search", "Close search", h),
			h.div(
				[h.Class("search-field")],
				[
					h.label(
						[h.Class("sr-only"), h.For("room-search")],
						["Search this book"]
					),
					h.input([
						h.Id("room-search"),
						h.Class("input"),
						h.Type("search"),
						h.Value(room.searchQuery),
						h.Placeholder("Words or a phrase"),
						h.Attribute("autocomplete", "off"),
						h.Attribute("enterkeyhint", "search"),
						h.Attribute("spellcheck", "false"),
						h.OnInput((query) => Message.ChangedSearch({ query })),
					]),
				]
			),
			h.p(
				[h.Class("search-count"), h.Role("status"), h.AriaLive("polite")],
				[count]
			),
			h.div(
				[h.Class("sheet-body search-body")],
				[
					h.ol(
						[h.Class("search-list"), h.AriaLabel("Matches")],
						room.searchHits.map((hit) => hitView(contents, hit, h))
					),
				]
			),
		]
	);
};
