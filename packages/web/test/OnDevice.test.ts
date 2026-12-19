import { describe, expect, it } from "@effect/vitest";

import {
	cacheFor,
	isPrivateCache,
	isPrivateWorkId,
	PIECE,
	piecesOf,
	privateCacheOf,
	privateCacheOwner,
	rangeOf,
	recordOf,
	sizeIn,
	sliceOf,
	speechCacheOf,
	speechCacheOwner,
	speechPathOf,
	workOfCache,
} from "../src/OnDevice.ts";

describe("a copy on the device", () => {
	it("answers each range a media element asks for", () => {
		expect(rangeOf("bytes=0-", 100)).toStrictEqual([0, 99]);
		expect(rangeOf("bytes=10-19", 100)).toStrictEqual([10, 19]);
		expect(rangeOf("bytes=90-200", 100)).toStrictEqual([90, 99]);
		expect(rangeOf("bytes=-10", 100)).toStrictEqual([90, 99]);
		expect(rangeOf(null, 100)).toStrictEqual([0, 99]);
	});

	it("honours an explicit range in full, a piece at a time", () => {
		const book = 400 * 1024 * 1024;

		expect(rangeOf("bytes=0-", book)).toStrictEqual([0, book - 1]);
		expect(rangeOf(`bytes=10-${3 * PIECE}`, book)).toStrictEqual([
			10,
			3 * PIECE,
		]);
		expect(piecesOf(10, 3 * PIECE)).toStrictEqual([0, 1, 2, 3]);
		expect(piecesOf(10, 19)).toStrictEqual([0]);
		expect(piecesOf(0, book - 1)).toHaveLength(50);
	});

	it("cuts each piece to the bytes the range asks of it", () => {
		const from = 10;
		const to = 2 * PIECE + 4;

		expect(sliceOf(0, from, to)).toStrictEqual([10, PIECE]);
		expect(sliceOf(1, from, to)).toStrictEqual([0, PIECE]);
		expect(sliceOf(2, from, to)).toStrictEqual([0, 5]);
		expect(sliceOf(0, 10, 19)).toStrictEqual([10, 20]);

		const served = piecesOf(from, to)
			.map((index) => sliceOf(index, from, to))
			.reduce((total, [start, end]) => total + end - start, 0);

		expect(served).toBe(to - from + 1);
	});

	it("serves the end of the audio as it is asked", () => {
		const book = 400 * 1024 * 1024;

		expect(rangeOf("bytes=-10", book)).toStrictEqual([book - 10, book - 1]);
		expect(rangeOf(`bytes=${book - 5}-`, book)).toStrictEqual([
			book - 5,
			book - 1,
		]);
		expect(piecesOf(book - 10, book - 1)).toStrictEqual([49]);
		expect(sliceOf(49, book - 10, book - 1)).toStrictEqual([PIECE - 10, PIECE]);
	});

	it("is found by its cache, and said in megabytes or gigabytes", () => {
		expect(workOfCache("copy-w-1c7eeddd853b")).toBe("w-1c7eeddd853b");
		expect(workOfCache("app")).toBeUndefined();
		expect(sizeIn(390_000_000)).toBe("390\u00A0MB");
		expect(sizeIn(1_199_024_443)).toBe("1.2\u00A0GB");
		expect(sizeIn(20_000)).toBe("1\u00A0MB");
	});

	it("scopes private caches and records by account and personal work", () => {
		const work = "w-p0123456789ab";
		const cache = privateCacheOf("u-ada", work);

		expect(workOfCache(cache)).toBeUndefined();
		expect(isPrivateWorkId(work)).toBeTruthy();
		expect(isPrivateWorkId("w-0123456789ab")).toBeFalsy();
		expect(isPrivateCache(cache)).toBeTruthy();
		expect(privateCacheOwner(cache)).toStrictEqual({
			reader: "u-ada",
			work,
		});
	});

	it("separates private record keys from shared book records", () => {
		const work = "w-p0123456789ab";

		expect(recordOf(work, "u-ada")).toBe(
			`/private/${work}/kept.json?reader=u-ada`
		);
		expect(recordOf("w-0123456789ab")).toBe("/copies/w-0123456789ab/kept.json");
		expect(cacheFor(work, "u-ada")).toBe(privateCacheOf("u-ada", work));
		expect(cacheFor("w-0123456789ab", "u-ada")).toBe("copy-w-0123456789ab");
		expect(isPrivateCache("copy-w-0123456789ab")).toBeFalsy();
	});

	it("scopes speech caches by reader, work and version", () => {
		const version = "0123456789abcdef";
		const works = ["w-0123456789ab", "w-p0123456789ab"];
		const names = works.map((work) => speechCacheOf("u-ada", work, version));

		expect(names.every(isPrivateCache)).toBeTruthy();
		expect(names.map(speechCacheOwner)).toStrictEqual(
			works.map((work) => ({ reader: "u-ada", work, version }))
		);
		expect(names.map(privateCacheOwner)).toStrictEqual([undefined, undefined]);
		expect(names.map(workOfCache)).toStrictEqual([undefined, undefined]);
		expect(
			speechCacheOwner(privateCacheOf("u-ada", "w-p0123456789ab"))
		).toBeUndefined();
	});

	it("reads only the speech files it knows from a path", () => {
		const work = "w-p0123456789ab";
		const version = "0123456789abcdef";

		expect(speechPathOf(`/speech/${work}`)).toStrictEqual({
			work,
			version: undefined,
		});
		expect(speechPathOf(`/speech/${work}/${version}/voice.m4a`)).toStrictEqual({
			work,
			version,
		});
		expect(
			speechPathOf(`/speech/${work}/${version}/meta.json`)
		).toBeUndefined();
	});
});
