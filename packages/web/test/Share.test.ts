import { assert, describe, it } from "@effect/vitest";
import { Option } from "effect";

import { draftOfShare } from "../src/Share.ts";
import { shareHref } from "../src/SharePath.ts";

const shared = (fields: Readonly<Record<string, string>>) => {
	const form = new FormData();

	for (const [name, value] of Object.entries(fields)) {
		form.set(name, value);
	}

	return draftOfShare(new URL(shareHref(form), "https://example.com").hash);
};

const LINK = "https://example.com/essay?page=1&part=2";

describe("something shared from another app", () => {
	it("opens a link sent as an address or as text", () => {
		for (const fields of [{ url: LINK }, { text: LINK }]) {
			const draft = Option.getOrThrow(shared(fields));

			assert.isTrue(draft.isOpen);
			assert.strictEqual(draft.mode, "link");
			assert.strictEqual(draft.link, LINK);
			assert.strictEqual(draft.text, "");
		}
	});

	it("keeps a post's words and title beside its link for pasting instead", () => {
		const draft = Option.getOrThrow(
			shared({ title: "An essay", text: `Café & thé\n${LINK}` })
		);

		assert.strictEqual(draft.mode, "link");
		assert.strictEqual(draft.link, LINK);
		assert.strictEqual(draft.text, "Café & thé");
		assert.strictEqual(draft.title, "An essay");
		assert.strictEqual(draft.source, LINK);
	});

	it("opens a long passage as text and credits its link", () => {
		const passage = "A sentence worth keeping. ".repeat(40).trim();
		const draft = Option.getOrThrow(shared({ text: `${passage} ${LINK}` }));

		assert.strictEqual(draft.mode, "text");
		assert.strictEqual(draft.format, "text");
		assert.strictEqual(draft.text, passage);
		assert.strictEqual(draft.source, LINK);
	});

	it("opens words with several links or none as text", () => {
		for (const text of ["Just a note", `${LINK} and https://example.com/two`]) {
			const draft = Option.getOrThrow(shared({ text }));

			assert.strictEqual(draft.mode, "text");
			assert.strictEqual(draft.text, text);
			assert.strictEqual(draft.source, "");
		}
	});

	it("leaves out the full stop after a link and refuses other kinds of address", () => {
		const draft = Option.getOrThrow(shared({ text: `Read ${LINK}.` }));

		assert.strictEqual(draft.link, LINK);
		assert.strictEqual(draft.text, `Read ${LINK}.`);
		assert.isTrue(Option.isNone(shared({ url: "ftp://example.com/essay" })));
		assert.isTrue(Option.isNone(shared({ title: "Only a title" })));
	});
});
