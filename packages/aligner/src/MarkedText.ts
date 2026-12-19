import { isTag } from "domhandler";
import type { AnyNode, Element } from "domhandler";
import { Option } from "effect";
import { decodeHTML } from "entities";
import { parseDocument } from "htmlparser2";

import type { Sentence } from "./Sentences.ts";
import { saidOf } from "./Sentences.ts";

interface Numbered {
	readonly element: Element;
	readonly isNested: boolean;
}

const numberedIn = (
	nodes: ReadonlyArray<AnyNode>,
	prefix: string,
	isNested = false
): Array<Numbered> =>
	nodes.flatMap((node) => {
		if (!isTag(node)) {
			return [];
		}

		const id = decodeHTML(node.attribs.id ?? "");

		const isNumbered =
			id.startsWith(prefix) && /^\d+$/u.test(id.slice(prefix.length));

		const inside = numberedIn(node.children, prefix, isNested || isNumbered);

		return isNumbered ? [{ element: node, isNested }, ...inside] : inside;
	});

export const sentencesIn = (
	markup: string,
	prefix: string
): Option.Option<ReadonlyArray<Sentence>> => {
	const document = parseDocument(markup, {
		xmlMode: true,
		decodeEntities: false,
	});

	const found = numberedIn(document.children, prefix);

	const isCertain = found.every(
		({ element, isNested }, index) =>
			!isNested &&
			element.name === "span" &&
			element.attribs.id === `${prefix}${index + 1}`
	);

	return isCertain
		? Option.some(
				found.map(({ element }, index) => ({
					id: `${prefix}${index + 1}`,
					text: decodeHTML(element.children.map(saidOf).join(""))
						.replaceAll(/\s+/gu, " ")
						.trim(),
				}))
			)
		: Option.none();
};
