import { cardinal, spoken } from "./Spoken.ts";

const TITLES: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bMr\./gu, "Mister"],
	[/\bMrs\./gu, "Missus"],
	[/\bMs\./gu, "Miz"],
	[/\bDr\./gu, "Doctor"],
	[/\bProf\./gu, "Professor"],
	[/\bSt\.(?=\s+\p{Lu})/gu, "Saint"],
	[/\bMt\.(?=\s+\p{Lu})/gu, "Mount"],
	[/\bJr\./gu, "Junior"],
	[/\bSr\./gu, "Senior"],
	[/\be\.g\./giu, "for example"],
	[/\bi\.e\./giu, "that is"],
	[/\bvs\.?(?=\s)/giu, "versus"],
	[/\betc\.(?=\s*\S)/giu, "et cetera"],
	[/\betc\./giu, "et cetera."],
	[/\bapprox\./giu, "approximately"],
	[/\bNos?\.(?=\s*\d)/gu, "number "],
	[/\bpp?\.(?=\s*\d)/gu, "page "],
];

const SYMBOLS: ReadonlyArray<readonly [RegExp, string]> = [
	[/½/gu, " one half "],
	[/¼/gu, " one quarter "],
	[/¾/gu, " three quarters "],
	[/&/gu, " and "],
	[/%/gu, " percent "],
	[/\+/gu, " plus "],
	[/[=≈]/gu, " equals "],
	[/@/gu, " at "],
	[/#(?=\d)/gu, " number "],
	[/°\s*C\b/gu, " degrees Celsius "],
	[/°\s*F\b/gu, " degrees Fahrenheit "],
	[/°/gu, " degrees "],
	[/~(?=\s*\d)/gu, " about "],
	[/×/gu, " times "],
	[/§/gu, " section "],
];

const SMALL_COINS = new Map([
	["$", "cents"],
	["£", "pence"],
	["€", "cents"],
]);

const COINS = new Map([
	["$", "dollars"],
	["£", "pounds"],
	["€", "euros"],
]);

const SCALES = new Map([
	["bn", "billion"],
	["m", "million"],
	["k", "thousand"],
]);

const inWords = (token: string): string => spoken(token).join(" ");

const MOST_COUNTED = 1_000_000_000_000;

const digitsOf = (digits: string): Array<string> =>
	(digits.match(/\d/gu) ?? []).flatMap(spoken);

const quantity = (amount: string): string => {
	const [whole = "", part = ""] = amount.replaceAll(",", "").split(".");
	const count = Number(whole);

	const words = count < MOST_COUNTED ? cardinal(count) : digitsOf(whole);

	return part === ""
		? words.join(" ")
		: [...words, "point", ...digitsOf(part)].join(" ");
};

const counted = (amount: string, plural: string): string => {
	if (amount !== "1" || plural === "pence") {
		return `${quantity(amount)} ${plural}`;
	}

	return `one ${plural.slice(0, -1)}`;
};

const money = (
	sign: string,
	amount: string,
	scale: string | undefined
): string => {
	const coins = COINS.get(sign) ?? "dollars";

	if (scale !== undefined) {
		return `${quantity(amount)} ${SCALES.get(scale.toLowerCase()) ?? scale} ${coins}`;
	}

	const exact = /^(?<whole>[\d,]+)\.(?<part>\d{2})$/u.exec(amount)?.groups;

	if (exact === undefined) {
		return counted(amount, coins);
	}

	const whole = counted(exact.whole ?? "", coins);
	const part = Number(exact.part);

	if (part === 0) {
		return whole;
	}

	const coin = SMALL_COINS.get(sign) ?? "cents";

	const small =
		part === 1 && coin === "pence" ? "one penny" : counted(String(part), coin);

	return Number(exact.whole) === 0 ? small : `${whole} and ${small}`;
};

const withNumbers = (text: string): string =>
	text
		.replaceAll(
			/(?<sign>[$£€])\s?(?<amount>\d[\d,]*(?:\.\d+)?)(?:\s?(?<scale>hundred|thousand|million|billion|trillion|bn|[mk])\b)?/giu,
			(_, sign: string, amount: string, scale: string | undefined): string =>
				` ${money(sign, amount.replace(/,$/u, ""), scale)} `
		)
		.replaceAll(/(?<=\d)\s?[–—−]\s?(?=\d)/gu, " to ")
		.replaceAll(/(?<![\p{L}\p{N})])[-−](?=\d)/gu, " minus ")
		.replaceAll(
			/(?<![\p{L}\p{N}.])\d+(?:\.\d+){2,}(?![\p{L}\p{N}])/gu,
			(version) => version.split(".").map(inWords).join(" point ")
		)
		.replaceAll(
			/(?<![\p{L}\p{N}])(?:\d{1,2}:\d{2}(?!:?\d)|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+|st|nd|rd|th|['’]?s)?)(?![\p{L}\p{N}])/gu,
			(number) =>
				` ${number.includes(",") ? quantity(number) : inWords(number)} `
		)
		.replaceAll(/(?<=\p{L}|\d)\s*:\s*(?=\d)/gu, " ");

const withoutMarkup = (text: string): string =>
	text
		.normalize("NFC")
		.replaceAll(/[\u00AD\u200B-\u200F\u2060\uFEFF]/gu, "")
		.replaceAll(/[‘’ʼ`´]/gu, "'")
		.replaceAll(/[«»„]/gu, '"')
		.replaceAll(/[[{]/gu, "(")
		.replaceAll(/[\]}]/gu, ")")
		.replaceAll(
			/\bhttps?:\/\/(?:www\.)?(?<host>[^\s/?#:)"]+)[^\s)"]*?(?<end>[.,;!?]*)(?=[\s)"]|$)/giu,
			"$<host>$<end>"
		);

const spelled = (letters: string): string =>
	letters
		.toUpperCase()
		.replaceAll(".", " ")
		.replaceAll(/\bA\b/gu, "eigh")
		.trim();

const withWords = (text: string): string => {
	let said = text;

	for (const [written, word] of TITLES) {
		said = said.replaceAll(written, word);
	}

	said = said
		.replaceAll(
			/(?<![\p{L}\p{N}])(?:\p{L}\.){2,}(?=\s*$)/gu,
			(letters) => `${spelled(letters)}.`
		)
		.replaceAll(
			/(?<![\p{L}\p{N}])(?:\p{L}\.){2,}/gu,
			(letters) => `${spelled(letters)} `
		)
		.replaceAll(/(?<![\p{L}\p{N}'])(?<letter>\p{Lu})\.(?=\s+\p{Lu})/gu, "$1")
		.replaceAll(/(?<=[\p{L}\p{N}])\.(?=\p{L})/gu, " dot ");

	return withNumbers(said);
};

export const sayable = (text: string): string => {
	let said = withWords(withoutMarkup(text));

	for (const [symbol, word] of SYMBOLS) {
		said = said.replaceAll(symbol, word);
	}

	return said
		.replaceAll(/\.{2,}/gu, "…")
		.replaceAll(/\s*(?:[–—]|\s--?\s|--)\s*/gu, "—")
		.replaceAll(
			/[^\p{Script=Latin}\p{Script=Greek}\p{M}\p{N}\s;:,.!?—…"()“”'-]/gu,
			" "
		)
		.replaceAll(/\s+/gu, " ")
		.trim();
};

export const isSpeakable = (said: string): boolean =>
	/[a-z\d\p{Script=Greek}]/iu.test(said.normalize("NFKD"));

export const latinShare = (texts: ReadonlyArray<string>): number => {
	let letters = 0;
	let latin = 0;

	for (const text of texts) {
		letters += text.match(/\p{L}/gu)?.length ?? 0;
		latin += text.match(/\p{Script=Latin}/gu)?.length ?? 0;
	}

	return letters === 0 ? 1 : latin / letters;
};
