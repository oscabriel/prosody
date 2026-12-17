import { describe, expect, it } from "@effect/vitest";

import {
	classifyAuthorWorks,
	enrichedWorks,
	isNamed,
} from "../src/AuthorWorks.ts";
import type { FoundWork } from "../src/AuthorWorks.ts";

const foundWork = (
	title: string,
	change: Partial<FoundWork> = {}
): FoundWork => ({
	key: title,
	title,
	year: null,
	releaseDate: null,
	cover: null,
	series: [],
	isCompilation: false,
	asin: null,
	openLibrary: null,
	...change,
});

const inSeries = (
	title: string,
	position: string | null,
	year: number | null = null
): FoundWork =>
	foundWork(title, { year, series: [{ name: "Saga", position }] });

const titlesOf = (works: ReadonlyArray<{ readonly title: string }>) =>
	works.map(({ title }) => title);

describe("an author's works", () => {
	it("stand in a series by the number they hold, not its spelling", () => {
		const { series } = classifyAuthorWorks([
			inSeries("Ten", "10"),
			inSeries("Aside", null, 2003),
			inSeries("Two", "2"),
			inSeries("Earlier aside", null, 2001),
			inSeries("One", "1"),
			inSeries("Before", "0.5"),
			inSeries("Also two", "2"),
			inSeries("Old two", "2", 1990),
		]);

		expect(series).toHaveLength(1);
		expect(titlesOf(series[0]?.works ?? [])).toStrictEqual([
			"Before",
			"One",
			"Old two",
			"Also two",
			"Two",
			"Ten",
			"Earlier aside",
			"Aside",
		]);
	});

	it("go to the numbered series most of them share", () => {
		const { series, standalone } = classifyAuthorWorks([
			foundWork("Shadows", {
				series: [
					{ name: "Universe", position: null },
					{ name: "Pair", position: "2" },
					{ name: "Saga", position: "5" },
				],
			}),
			foundWork("First", {
				series: [
					{ name: "Universe", position: null },
					{ name: "Saga", position: "1" },
				],
			}),
			foundWork("Elsewhere", {
				series: [{ name: "Universe", position: null }],
			}),
		]);

		expect(
			series.map(({ name, works }) => [name, titlesOf(works)])
		).toStrictEqual([
			["Saga", ["First", "Shadows"]],
			["Universe", ["Elsewhere"]],
		]);
		expect(standalone).toStrictEqual([]);
	});

	it("stand alone newest first, with undated ones last", () => {
		const { standalone } = classifyAuthorWorks([
			foundWork("Undated"),
			foundWork("Old", { year: 1990 }),
			foundWork("New", { year: 2020 }),
			foundWork("Also new", { year: 2020 }),
		]);

		expect(titlesOf(standalone)).toStrictEqual([
			"Also new",
			"New",
			"Old",
			"Undated",
		]);
	});

	it.each([
		["The Saga Box Set", "compilation"],
		["The Saga Boxed Set", "compilation"],
		["Saga Omnibus", "compilation"],
		["The Complete Series", "compilation"],
		["Saga: Books 1-3", "compilation"],
		["Saga, a 4-Book Set", "compilation"],
		["Study Guide: Saga", "extra"],
		["Summary of the Saga Collection", "extra"],
		["The Saga Coloring Book", "extra"],
	])("leave %s to the extras", (title, kind) => {
		const { series, standalone, extras } = classifyAuthorWorks([
			foundWork(title, { series: [{ name: "Saga", position: "1" }] }),
		]);

		expect(series).toStrictEqual([]);
		expect(standalone).toStrictEqual([]);
		expect(extras[0]?.kind).toBe(kind);
	});

	it("leave what the catalogue calls a compilation to the extras", () => {
		const { extras } = classifyAuthorWorks([
			foundWork("Two Novels", { isCompilation: true }),
			foundWork("The Saga", { series: [{ name: "Saga", position: "1-3" }] }),
		]);

		expect(titlesOf(extras)).toStrictEqual(["The Saga", "Two Novels"]);
	});

	it("are listed once each, with the earliest year and every detail", () => {
		const { series } = classifyAuthorWorks([
			foundWork("Legión", { key: "a", year: 2014 }),
			foundWork("Legion", {
				key: "b",
				year: 2012,
				cover: "https://example.com/1.jpg",
				series: [{ name: "Legion", position: "1" }],
			}),
		]);

		expect(series[0]?.works).toStrictEqual([
			{
				key: "a",
				title: "Legión",
				year: 2012,
				releaseDate: null,
				cover: "https://example.com/1.jpg",
				series: { name: "Legion", position: "1" },
				kind: "book",
				asin: null,
				openLibrary: null,
			},
		]);
	});

	it("are told more by their recordings, and never added to", () => {
		const works = [
			foundWork("Dune", { key: "ol-1", year: 1965, cover: "kept" }),
			foundWork("The Eyes of Heisenberg"),
		];

		expect(
			enrichedWorks(works, [
				foundWork("DUNE!", {
					cover: "other",
					releaseDate: "2006-12-31",
					year: 2006,
					series: [{ name: "Dune", position: "1" }],
				}),
				foundWork("Dune: The Musical"),
			])
		).toStrictEqual([
			{
				...works[0],
				releaseDate: "2006-12-31",
				series: [{ name: "Dune", position: "1" }],
			},
			works[1],
		]);
	});

	it("do not cross-match punctuation-only titles", () => {
		const works = [foundWork("...", { key: "ol-1" })];

		expect(
			enrichedWorks(works, [
				foundWork("!", {
					releaseDate: "2020-01-01",
					series: [{ name: "Wrong", position: "1" }],
				}),
			])
		).toStrictEqual(works);
	});
});

describe("an author's name", () => {
	it.each([
		["J. R. R. Tolkien", "j r r tolkien"],
		["Le Guin, Ursula K.", "Ursula K. Le Guin"],
		["Gabriel García Márquez", "Gabriel Garcia Marquez"],
	])("matches %s written as %s", (asked, known) => {
		expect(isNamed(asked, ["Somebody Else", known])).toBeTruthy();
	});

	it.each([
		["Andy Weir", "Alison Weir"],
		["", ""],
		["...", "!"],
	])("does not take %s for %s", (asked, known) => {
		expect(isNamed(asked, [known])).toBeFalsy();
	});
});
