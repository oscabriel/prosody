export interface SpeechPart {
	readonly kind: "words" | "marks";
	readonly text: string;
}

const MARKS = /[;:,.!?—…"()“”]+/gu;

export const speechParts = (said: string): Array<SpeechPart> => {
	const parts: Array<SpeechPart> = [];
	let at = 0;

	for (const found of said.matchAll(MARKS)) {
		if (found.index > at) {
			parts.push({ kind: "words", text: said.slice(at, found.index) });
		}

		at = found.index + found[0].length;
		parts.push({ kind: "marks", text: found[0] });
	}

	if (at < said.length) {
		parts.push({ kind: "words", text: said.slice(at) });
	}

	return parts;
};

const SOUNDS: ReadonlyArray<readonly [string, string]> = [
	["ʔˌn\u0329", "tᵊn"],
	["ʔn\u0329", "tᵊn"],
	["a^ɪ", "I"],
	["a^ʊ", "W"],
	["d^ʒ", "ʤ"],
	["e^ɪ", "A"],
	["t^ʃ", "ʧ"],
	["ɔ^ɪ", "Y"],
	["o^ʊ", "O"],
	["ə^l", "ᵊl"],
	["ʲ", ""],
	["e", "A"],
	["ɚ", "əɹ"],
	["r", "ɹ"],
	["x", "k"],
	["ç", "k"],
	["ɐ", "ə"],
	["ɬ", "l"],
	["\u0303", ""],
];

export const phonemesOf = (ipa: string): string => {
	let sounds = ipa.replaceAll(/\([a-z-]+\)/gu, "");

	for (const [heard, known] of SOUNDS) {
		sounds = sounds.replaceAll(heard, known);
	}

	return sounds
		.replaceAll(/(?<sound>\S)\u0329/gu, "ᵊ$<sound>")
		.replaceAll("ɜːɹ", "ɜɹ")
		.replaceAll("ɜː", "ɜɹ")
		.replaceAll("ɪə", "iə")
		.replaceAll("o", "ɔ")
		.replaceAll("ɾ", "T")
		.replaceAll("ʔ", "t")
		.replaceAll("\u0329", "")
		.replaceAll(/[ː^-]/gu, "")
		.replaceAll(/\s+/gu, " ")
		.trim();
};

const BREAKS = [/[.!?…;:—]["”)]*/gu, /,["”)]*/gu, /\s/gu];

const cutWithin = (text: string, from: number, to: number): number => {
	for (const each of BREAKS) {
		const cut = [...text.matchAll(each)]
			.map((found) => found.index + found[0].length)
			.findLast((end) => end >= from && end <= to);

		if (cut !== undefined) {
			return cut;
		}
	}

	return to;
};

export const splitPhonemes = (
	phonemes: string,
	most: number
): Array<string> => {
	const pieces: Array<string> = [];
	let rest = phonemes.trim();

	while (rest.length > most) {
		const to = Math.min(most, Math.floor((rest.length * 3) / 4));

		const from = Math.min(
			to,
			Math.max(
				Math.floor(most / 3),
				rest.length <= 2 * most ? rest.length - most : 0
			)
		);

		const cut = cutWithin(rest.slice(0, to), from, to);

		pieces.push(rest.slice(0, cut).trim());
		rest = rest.slice(cut).trim();
	}

	pieces.push(rest);

	return pieces.filter((piece) => /\p{L}/u.test(piece));
};
