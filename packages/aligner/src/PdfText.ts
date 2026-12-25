import type { PdfLine, PdfPage, PdfWord } from "./PdfLayout.ts";

export interface PdfRun {
	readonly page: number;
	readonly text: string;
}

export interface PdfBlock {
	readonly kind: "heading" | "paragraph" | "aside";
	readonly runs: ReadonlyArray<PdfRun>;
}

interface Placed extends PdfLine {
	readonly page: number;
	readonly height: number;
	readonly column: Column;
	readonly measure: Column;
	readonly text: string;
}

interface Column {
	readonly left: number;
	readonly right: number;
}

interface Draft {
	readonly kind: PdfBlock["kind"];
	readonly lines: Array<Placed>;
}

const MARGIN = 0.1;

const REPEATS = 3;

const HEADING_RATIO = 1.12;

const SMALL_RATIO = 0.92;

const MAX_HEADING_WORDS = 18;

const CAPTION = /^(?:fig(?:ure)?|table|box|chart|exhibit)\.?\s*\d+/iu;

const NUMBERED_HEADING =
	/^(?:\d+(?:\.\d+)*\.?|[A-Z]\.(?:\d+\.?)*|[IVX]+\.)\s+\p{Lu}/u;

const NAMED_HEADING =
	/^(?:abstract|acknowledge?ments?|appendix|conclusions?|discussion|introduction|methods?|references|bibliography|results)\.?$/iu;

const CHART_LABEL = /^\d+-\p{L}|\d-\p{L}.*\d-\p{L}|\p{L}\(\p{L}\)/u;

const BULLET = /^(?:[•‣▪◦●–—-]|\(?\d{1,2}[.)]|\(?[a-z][.)])\s+\S/u;

const ENDED = /[.!?:;]["'”’)\]]*(?:\d{1,2})?$/u;

const WORDY = /\p{L}{3,}/u;

const LONG_STEM = 6;

const LONG_END = 7;

const MAX_LABELS = 5;

const CONTENTS_SHARE = 0.4;

const heightOf = (line: PdfLine): number => line.bottom - line.top;

const sizeOf = ({ words }: PdfLine): number =>
	median(
		words.flatMap(({ text, height }) =>
			Array.from({ length: text.length }, () => height)
		)
	);

const textOf = (words: ReadonlyArray<PdfWord>): string =>
	words.map(({ text }) => text).join(" ");

const weighted = (
	values: ReadonlyArray<readonly [value: number, weight: number]>
): number => {
	const counts = new Map<number, number>();

	for (const [value, weight] of values) {
		const key = Math.round(value * 2) / 2;

		counts.set(key, (counts.get(key) ?? 0) + weight);
	}

	let best = 0;
	let most = 0;

	for (const [value, count] of counts) {
		if (count > most) {
			best = value;
			most = count;
		}
	}

	return best;
};

const median = (values: ReadonlyArray<number>): number =>
	values.toSorted((one, other) => one - other)[Math.floor(values.length / 2)] ??
	0;

const furnitureKey = (line: PdfLine): string =>
	textOf(line.words).replaceAll(/\d+/gu, "#").toLowerCase();

const isAtEdge = (line: PdfLine, page: PdfPage): boolean =>
	line.bottom < page.height * MARGIN || line.top > page.height * (1 - MARGIN);

const isPageNumber = (line: PdfLine): boolean =>
	/^(?:page\s+)?(?:\d{1,4}|[ivxlc]{1,7})(?:\s*(?:of|\/)\s*\d+)?$/iu.test(
		textOf(line.words)
	);

const furnitureIn = (pages: ReadonlyArray<PdfPage>): ReadonlySet<string> => {
	const seen = new Map<string, number>();

	for (const page of pages) {
		const keys = new Set(
			page.lines.filter((line) => isAtEdge(line, page)).map(furnitureKey)
		);

		for (const key of keys) {
			seen.set(key, (seen.get(key) ?? 0) + 1);
		}
	}

	return new Set(
		[...seen].flatMap(([key, count]) => (count >= REPEATS ? [key] : []))
	);
};

const isContentsPage = (lines: ReadonlyArray<PdfLine>): boolean => {
	const rows = rowsOf(lines);

	const listed = rows.filter(
		({ words }) =>
			words.length > 1 && /^\d{1,4}$/u.test(words.at(-1)?.text ?? "")
	);

	return rows.length >= 6 && listed.length >= rows.length * CONTENTS_SHARE;
};

const gutterOf = (
	page: PdfPage,
	lines: ReadonlyArray<PdfLine>
): number | null => {
	const prose = lines.filter(({ words }) => words.length >= 4);
	const middle = page.width / 2;
	const slack = page.width * 0.02;
	const onLeft = prose.filter(({ right }) => right <= middle + slack);
	const onRight = prose.filter(({ left }) => left >= middle - slack);
	const least = Math.max(4, prose.length * 0.2);

	return onLeft.length >= least &&
		onRight.length >= least &&
		onLeft.length + onRight.length >= prose.length * 0.6
		? middle
		: null;
};

const isLevel = (one: PdfLine, other: PdfLine): boolean => {
	const shared =
		Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);

	return shared > Math.min(heightOf(one), heightOf(other)) * 0.5;
};

const joined = (one: PdfLine, other: PdfLine): PdfLine => ({
	block: one.block,
	words: [...one.words, ...other.words].toSorted(
		(first, second) => first.left - second.left
	),
	left: Math.min(one.left, other.left),
	right: Math.max(one.right, other.right),
	top: Math.min(one.top, other.top),
	bottom: Math.max(one.bottom, other.bottom),
});

const rowsOf = (lines: ReadonlyArray<PdfLine>): ReadonlyArray<PdfLine> => {
	const rows: Array<PdfLine> = [];

	for (const line of lines.toSorted((one, other) => one.top - other.top)) {
		const last = rows.at(-1);

		if (
			last !== undefined &&
			isLevel(last, line) &&
			(line.left >= last.right - 1 || line.right <= last.left + 1)
		) {
			rows[rows.length - 1] = joined(last, line);
		} else {
			rows.push(line);
		}
	}

	return rows;
};

const columnOf = (lines: ReadonlyArray<PdfLine>): Column => ({
	left: Math.min(...lines.map(({ left }) => left)),
	right: Math.max(...lines.map(({ right }) => right)),
});

const blocksIn = (
	lines: ReadonlyArray<PdfLine>
): ReadonlyArray<ReadonlyArray<PdfLine>> => {
	const blocks = new Map<number, Array<PdfLine>>();

	for (const line of lines) {
		const block = blocks.get(line.block) ?? [];

		block.push(line);
		blocks.set(line.block, block);
	}

	const singles = [...blocks.values()].flatMap((block) =>
		block.length === 1 ? block : []
	);

	const longer = [...blocks.values()].flatMap((block) =>
		block.length > 1 ? [rowsOf(block)] : []
	);

	return [...rowsOf(singles).map((row) => [row]), ...longer].toSorted(
		(one, other) => {
			const [first] = one;
			const [second] = other;

			return first === undefined || second === undefined
				? 0
				: first.top - second.top || first.left - second.left;
		}
	);
};

const inReadingOrder = (
	page: PdfPage,
	lines: ReadonlyArray<PdfLine>,
	number: number
): ReadonlyArray<Placed> => {
	const place = (some: ReadonlyArray<PdfLine>, column: Column) =>
		blocksIn(some).flatMap((block) => {
			const measure = block.length > 2 ? columnOf(block) : column;

			return block.map((line): Placed => ({
				...line,
				page: number,
				height: sizeOf(line),
				column,
				measure,
				text: textOf(line.words),
			}));
		});

	const gutter = gutterOf(page, lines);

	if (gutter === null) {
		return place(lines, columnOf(lines));
	}

	const slack = page.width * 0.02;
	const isLeft = ({ right }: PdfLine) => right <= gutter + slack;
	const isRight = ({ left }: PdfLine) => left >= gutter - slack;
	const left = lines.filter(isLeft);
	const right = lines.filter((line) => !isLeft(line) && isRight(line));
	const across = lines.filter((line) => !isLeft(line) && !isRight(line));
	const leftColumn = columnOf(left);
	const rightColumn = columnOf(right);
	const wide = columnOf(lines);

	const ordered: Array<Placed> = [];
	let from = Number.NEGATIVE_INFINITY;

	const band = (until: number) => {
		const within = ({ top }: PdfLine) => top >= from && top < until;

		ordered.push(
			...place(left.filter(within), leftColumn),
			...place(right.filter(within), rightColumn)
		);
		from = until;
	};

	for (const line of rowsOf(across)) {
		band(line.top);
		ordered.push(...place([line], wide));
	}

	band(Number.POSITIVE_INFINITY);

	return ordered;
};

const widestGap = ({ words }: PdfLine): number =>
	Math.max(
		0,
		...words
			.slice(1)
			.map((word, index) => word.left - (words[index]?.right ?? 0))
	);

const wordyShare = ({ words }: PdfLine): number =>
	words.filter(({ text }) => WORDY.test(text)).length / words.length;

const isFull = (line: Placed): boolean =>
	line.right - line.left > (line.measure.right - line.measure.left) * 0.7;

const isChartLabel = (line: Placed, body: number): boolean =>
	line.height > body * HEADING_RATIO && CHART_LABEL.test(line.text);

const isHeading = (line: Placed, body: number): boolean => {
	const count = line.words.length;

	if (
		count > MAX_HEADING_WORDS ||
		wordyShare(line) === 0 ||
		/^\p{Ll}/u.test(line.text) ||
		isChartLabel(line, body)
	) {
		return false;
	}

	return (
		(line.height > body * HEADING_RATIO && /^[\p{Lu}\d“"]/u.test(line.text)) ||
		NAMED_HEADING.test(line.text) ||
		(NUMBERED_HEADING.test(line.text) &&
			!isFull(line) &&
			!ENDED.test(line.text) &&
			line.height >= body * 0.98)
	);
};

const isFragment = (line: Placed, body: number): boolean =>
	widestGap(line) > line.height * 2.5 ||
	(!isFull(line) && line.words.length > 1 && wordyShare(line) < 0.4) ||
	(line.words.length <= 3 && !isFull(line) && !ENDED.test(line.text)) ||
	!/\p{L}/u.test(line.text) ||
	isChartLabel(line, body) ||
	line.height < body * 0.6;

const startsBlock = (
	line: Placed,
	previous: Placed,
	leading: number
): boolean => {
	if (line.page !== previous.page || line.column !== previous.column) {
		return (
			ENDED.test(previous.text) ||
			line.left - line.column.left > line.height * 0.6
		);
	}

	const gap = line.top - previous.top;
	const isIndented = line.left - previous.left > line.height * 0.6;

	return (
		gap > leading * 1.45 ||
		gap < 0 ||
		BULLET.test(line.text) ||
		(isIndented && ENDED.test(previous.text)) ||
		(ENDED.test(previous.text) &&
			previous.right < previous.measure.right - line.height * 4)
	);
};

const leadingOf = (lines: ReadonlyArray<Placed>, body: number): number =>
	median(
		lines.slice(1).flatMap((line, index) => {
			const previous = lines[index];
			const gap = previous === undefined ? 0 : line.top - previous.top;

			return gap > body * 0.8 && gap < body * 2.5 ? [gap] : [];
		})
	) || body * 1.3;

const isTail = (line: Placed, open: Draft | null): boolean => {
	const last = open?.lines.at(-1);

	return (
		open?.kind === "paragraph" &&
		last !== undefined &&
		!ENDED.test(last.text) &&
		isFull(last) &&
		line.page === last.page &&
		Math.abs(line.left - last.left) < 2 &&
		widestGap(line) <= line.height * 2.5
	);
};

const continuesHeading = (line: Placed, open: Draft | null): boolean => {
	const last = open?.lines.at(-1);

	return (
		open?.kind === "heading" &&
		last !== undefined &&
		last.page === line.page &&
		Math.abs(last.height - line.height) < 1 &&
		line.top - last.top < line.height * 1.8 &&
		!NUMBERED_HEADING.test(line.text)
	);
};

const isCaptioned = (aside: Draft | null, line: Placed): boolean => {
	const first = aside?.lines[0];

	return first?.page === line.page && CAPTION.test(first.text);
};

type Role = PdfBlock["kind"] | "dropped";

const roleOf = (line: Placed, body: number, open: Draft | null): Role => {
	if (isHeading(line, body)) {
		return "heading";
	}

	const isFragmentary = isFragment(line, body);

	if (CAPTION.test(line.text) || line.height < body * SMALL_RATIO) {
		return isFragmentary ? "dropped" : "aside";
	}

	return isFragmentary && !isTail(line, open) ? "dropped" : "paragraph";
};

const draftsOf = (
	lines: ReadonlyArray<Placed>,
	body: number
): ReadonlyArray<Draft> => {
	const leading = leadingOf(lines, body);
	const drafts: Array<Draft> = [];
	let open: Draft | null = null;
	let aside: Draft | null = null;

	const add = (
		kind: Draft["kind"],
		line: Placed,
		current: Draft | null,
		continues: boolean
	): Draft => {
		if (current !== null && continues) {
			current.lines.push(line);

			return current;
		}

		const draft: Draft = { kind, lines: [line] };

		drafts.push(draft);

		return draft;
	};

	const follows = (draft: Draft | null, line: Placed): boolean => {
		const last = draft?.lines.at(-1);

		return last !== undefined && !startsBlock(line, last, leading);
	};

	for (const line of lines) {
		const role = roleOf(line, body, open);
		const isMoreAside = follows(aside, line);

		if (role === "heading") {
			open = add("heading", line, open, continuesHeading(line, open));
			aside = null;
		} else if (role === "aside") {
			aside = add(
				"aside",
				line,
				aside,
				isMoreAside && !CAPTION.test(line.text)
			);
		} else if (isMoreAside && isCaptioned(aside, line)) {
			aside = add("aside", line, aside, true);
		} else {
			aside = null;

			if (role === "paragraph") {
				open = add(
					"paragraph",
					line,
					open,
					open?.kind === "paragraph" && follows(open, line)
				);
			}
		}
	}

	return drafts;
};

const isNamed = ({ lines }: Draft): boolean => {
	const text = lines[0]?.text ?? "";

	return NAMED_HEADING.test(text) || NUMBERED_HEADING.test(text);
};

const withoutFrontHeadings = (
	drafts: ReadonlyArray<Draft>
): ReadonlyArray<Draft> => {
	const named = drafts.findIndex(
		(draft) => draft.kind === "heading" && isNamed(draft)
	);

	const front = drafts
		.slice(0, Math.max(0, named))
		.filter(({ kind, lines }) => kind === "heading" && lines[0]?.page === 1);

	const tallest = Math.max(
		0,
		...front.map(({ lines }) => lines[0]?.height ?? 0)
	);

	const title = front.find(({ lines }) => lines[0]?.height === tallest);

	return drafts.map((draft) =>
		front.includes(draft) && draft !== title
			? { kind: "paragraph", lines: draft.lines }
			: draft
	);
};

const withoutLabels = (drafts: ReadonlyArray<Draft>): ReadonlyArray<Draft> => {
	const labels = new Map<number, number>();

	const isLabel = (draft: Draft) => draft.kind === "heading" && !isNamed(draft);

	for (const draft of drafts.filter(isLabel)) {
		const page = draft.lines[0]?.page ?? 0;

		labels.set(page, (labels.get(page) ?? 0) + 1);
	}

	return drafts.filter(
		(draft) =>
			!isLabel(draft) ||
			(labels.get(draft.lines[0]?.page ?? 0) ?? 0) <= MAX_LABELS
	);
};

const vocabularyOf = (lines: ReadonlyArray<Placed>): ReadonlySet<string> =>
	new Set(
		lines.flatMap(({ text }, index) => {
			const words = text.toLowerCase().match(/[\p{L}-]+/gu) ?? [];
			const isSplit = lines[index - 1]?.text.endsWith("-") ?? false;

			return words.filter(
				(word, at) => !word.endsWith("-") && !(isSplit && at === 0)
			);
		})
	);

const isHyphenated = (
	before: string,
	after: string,
	vocabulary: ReadonlySet<string>
): boolean => {
	const start = /[\p{L}-]+-$/u.exec(before)?.[0].toLowerCase() ?? "";
	const end = /^[\p{L}-]+/u.exec(after)?.[0].toLowerCase() ?? "";

	const stem = start.slice(0, -1);

	if (vocabulary.has(`${stem}${end}`)) {
		return false;
	}

	return (
		vocabulary.has(`${start}${end}`) ||
		(vocabulary.has(stem) &&
			((stem.length >= 4 && end.length >= 4 && vocabulary.has(end)) ||
				(stem.length >= LONG_STEM && end.length >= LONG_END)))
	);
};

const runsOf = (
	{ lines }: Draft,
	vocabulary: ReadonlySet<string>
): ReadonlyArray<PdfRun> => {
	const runs: Array<PdfRun> = [];

	for (const { page, text } of lines) {
		const last = runs.at(-1);

		if (last === undefined) {
			runs.push({ page, text });
			continue;
		}

		const breaksWord = /[\p{L}\d]-$/u.test(last.text) && /^\p{Ll}/u.test(text);

		const keepsHyphen =
			/\d-$/u.test(last.text) || isHyphenated(last.text, text, vocabulary);

		const before =
			breaksWord && !keepsHyphen
				? last.text.slice(0, -1)
				: `${last.text}${breaksWord ? "" : " "}`;

		if (last.page === page) {
			runs[runs.length - 1] = { page, text: `${before}${text}` };
		} else {
			runs[runs.length - 1] = { page: last.page, text: before };
			runs.push({ page, text });
		}
	}

	return runs;
};

export const pdfBlocksOf = (
	pages: ReadonlyArray<PdfPage>
): ReadonlyArray<PdfBlock> => {
	const furniture = furnitureIn(pages);

	const lines = pages.flatMap((page, index) => {
		const kept = page.lines.filter(
			(line) =>
				!isAtEdge(line, page) ||
				(!furniture.has(furnitureKey(line)) && !isPageNumber(line))
		);

		return kept.length === 0 || isContentsPage(kept)
			? []
			: inReadingOrder(page, kept, index + 1);
	});

	const body = weighted(
		pages.flatMap((page) =>
			page.lines.flatMap(({ words }) =>
				words.map(({ height, text }) => [height, text.length] as const)
			)
		)
	);

	const vocabulary = vocabularyOf(lines);

	return withoutLabels(withoutFrontHeadings(draftsOf(lines, body))).map(
		(draft) => ({
			kind: draft.kind,
			runs: runsOf(draft, vocabulary),
		})
	);
};
