import { describe, expect, it } from "@effect/vitest";
import { WorkId } from "@prosody/domain/Library/Work.id";
import type { Contents, Timeline } from "@prosody/domain/Reading/Copy";
import { Sentence } from "@prosody/domain/Reading/Sentence";

import { Book } from "../src/Model.ts";
import { progressOf } from "../src/Progress.ts";
import type { Room } from "../src/RoomContract.ts";
import { roomOf } from "../src/Steps.ts";

const CARL = WorkId.make("w-carl");

const at = (path: string, span: string) => Sentence.make(`${path}#${span}`);

const contents = (change: Partial<Contents> = {}): Contents => ({
	audio: null,
	sections: [
		{ path: "title.xhtml", title: "Title", sentences: 2 },
		{ path: "ch1.xhtml", title: "One", sentences: 38 },
		{ path: "ch2.xhtml", title: "Two", sentences: 40 },
		{ path: "ch3.xhtml", title: "Three", sentences: 120 },
	],
	chapters: [],
	cover: null,
	pictures: [],
	headings: [],
	assets: [],
	synced: true,
	...change,
});

const open = (book: Contents, timeline: Timeline): Room => ({
	...roomOf(CARL, false, 1),
	book: Book.Open({ contents: book, timeline }),
});

const reading = (sentence: Sentence) => ({ sentence, time: null, page: null });

describe("how far through a book a place is", () => {
	it("counts sentences in a pair, read aloud or not", () => {
		const timeline: Timeline = [
			{ sentence: at("ch1.xhtml", "ps-1"), state: "aligned", start: 0, end: 4 },
			{ sentence: at("ch1.xhtml", "ps-2"), state: "unaligned" },
			{ sentence: at("ch2.xhtml", "ps-1"), state: "aligned", start: 4, end: 9 },
			{
				sentence: at("ch3.xhtml", "ps-1"),
				state: "aligned",
				start: 9,
				end: 12,
			},
		];

		const room = open(contents({ audio: "book.m4a" }), timeline);

		expect(progressOf(room, reading(at("ch1.xhtml", "ps-2")))).toBe(0.5);
		expect(progressOf(room, reading(at("ch3.xhtml", "ps-1")))).toBe(1);
	});

	it("counts sentences in text alone, by how many each section holds", () => {
		const room = open(contents(), []);

		expect(progressOf(room, reading(at("title.xhtml", "ps-2")))).toBe(0.01);
		expect(progressOf(room, reading(at("ch1.xhtml", "ps-38")))).toBe(0.2);
		expect(progressOf(room, reading(at("ch3.xhtml", "ps-20")))).toBe(0.5);
		expect(progressOf(room, reading(at("ch3.xhtml", "ps-120")))).toBe(1);
	});

	it("is unknown in a text copy made before sections were counted", () => {
		const uncounted = contents({
			sections: [
				{ path: "ch1.xhtml", title: "One", sentences: 0 },
				{ path: "ch2.xhtml", title: "Two", sentences: 0 },
			],
		});

		expect(
			progressOf(open(uncounted, []), reading(at("ch2.xhtml", "ps-4")))
		).toBeNull();
	});

	it("is the time through the audio when a book is audio alone", () => {
		const room = open(
			contents({
				audio: "book.m4a",
				sections: [],
				chapters: [
					{ title: "One", start: 0, end: 600 },
					{ title: "Two", start: 600, end: 1200 },
				],
			}),
			[]
		);

		expect(progressOf(room, { sentence: null, time: 300, page: null })).toBe(
			0.25
		);
		expect(progressOf(room, { sentence: null, time: 5000, page: null })).toBe(
			1
		);
	});

	it("is the page out of every page in a book of pages", () => {
		const room = open(
			contents({
				sections: [],
				pictures: ["1.jpg", "2.jpg", "3.jpg", "4.jpg"],
			}),
			[]
		);

		expect(progressOf(room, { sentence: null, time: null, page: 3 })).toBe(
			0.75
		);
	});

	it("is unknown before the book has opened or for a sentence it lacks", () => {
		const closed = roomOf(CARL, false, 1);
		const room = open(contents(), []);

		expect(progressOf(closed, reading(at("ch1.xhtml", "ps-1")))).toBeNull();
		expect(progressOf(room, reading(at("gone.xhtml", "ps-1")))).toBeNull();
	});
});
