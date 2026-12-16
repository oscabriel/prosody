import { createHash } from "node:crypto";

import { Effect, Option, Result, Schema } from "effect";

export class TorrentUnreadable extends Schema.TaggedError<TorrentUnreadable>()(
	"TorrentUnreadable",
	{ reason: Schema.String }
) {}

export interface InfoHash {
	readonly hash: string;
	readonly alternate: Option.Option<string>;
}

interface Slice {
	readonly start: number;
	readonly end: number;
}

type Entries = ReadonlyMap<string, Slice>;

type Read<A> = Result.Result<A, TorrentUnreadable>;

const COLON = 0x3a;

const DICTIONARY = 0x64;

const END = 0x65;

const INTEGER = 0x69;

const LIST = 0x6c;

const MAX_DEPTH = 100;

const HASH_LENGTH = 40;

const unreadable = (reason: string) =>
	Result.fail(
		new TorrentUnreadable({
			reason: `The release's torrent file could not be read: ${reason}`,
		})
	);

const textOf = (bytes: Buffer, { start, end }: Slice): string =>
	bytes.toString("latin1", start, end);

const stringAt = (bytes: Buffer, start: number): Read<Slice> => {
	const colon = bytes.indexOf(COLON, start);

	if (colon === -1) {
		return unreadable("it ends too soon");
	}

	const length = textOf(bytes, { start, end: colon });

	if (!/^\d+$/u.test(length)) {
		return unreadable("it holds a value of no known kind");
	}

	const end = colon + 1 + Number(length);

	return end > bytes.length
		? unreadable("it ends too soon")
		: Result.succeed({ start: colon + 1, end });
};

const integerEnd = (bytes: Buffer, start: number): Read<number> => {
	const end = bytes.indexOf(END, start);

	if (end === -1) {
		return unreadable("it ends too soon");
	}

	return /^-?\d+$/u.test(textOf(bytes, { start: start + 1, end }))
		? Result.succeed(end + 1)
		: unreadable("it holds a malformed number");
};

const valueEnd = (bytes: Buffer, start: number, depth: number): Read<number> =>
	Result.gen(function* () {
		const kind = bytes[start];

		if (kind === undefined) {
			return yield* unreadable("it ends too soon");
		}

		if (depth > MAX_DEPTH) {
			return yield* unreadable("it is nested too deeply");
		}

		if (kind === INTEGER) {
			return yield* integerEnd(bytes, start);
		}

		if (kind !== LIST && kind !== DICTIONARY) {
			return (yield* stringAt(bytes, start)).end;
		}

		let at = start + 1;

		while (bytes[at] !== END) {
			if (kind === DICTIONARY) {
				at = (yield* stringAt(bytes, at)).end;
			}

			at = yield* valueEnd(bytes, at, depth + 1);
		}

		return at + 1;
	});

const entriesAt = (bytes: Buffer, start: number): Read<Entries> =>
	Result.gen(function* () {
		if (bytes[start] !== DICTIONARY) {
			return yield* unreadable("it is not a dictionary");
		}

		const entries = new Map<string, Slice>();
		let at = start + 1;

		while (bytes[at] !== END) {
			const key = yield* stringAt(bytes, at);
			const end = yield* valueEnd(bytes, key.end, 1);
			const name = textOf(bytes, key);

			if (entries.has(name)) {
				return yield* unreadable("it names the same entry twice");
			}

			entries.set(name, { start: key.end, end });
			at = end;
		}

		return entries;
	});

const digestOf = (algorithm: "sha1" | "sha256", info: Uint8Array): string =>
	createHash(algorithm).update(info).digest("hex").slice(0, HASH_LENGTH);

const hashesOf = (torrent: Uint8Array): Read<InfoHash> =>
	Result.gen(function* () {
		const bytes = Buffer.from(
			torrent.buffer,
			torrent.byteOffset,
			torrent.byteLength
		);

		const info = (yield* entriesAt(bytes, 0)).get("info");

		if (info === undefined) {
			return yield* unreadable("it has no info dictionary");
		}

		const entries = yield* entriesAt(bytes, info.start);
		const version = entries.get("meta version");
		const isV2 = version !== undefined && textOf(bytes, version) === "i2e";
		const raw = bytes.subarray(info.start, info.end);

		if (isV2 && !entries.has("pieces")) {
			return { hash: digestOf("sha256", raw), alternate: Option.none() };
		}

		return {
			hash: digestOf("sha1", raw),
			alternate: isV2 ? Option.some(digestOf("sha256", raw)) : Option.none(),
		};
	});

export const infoHashOf = Effect.fn("TorrentInfoHash.infoHashOf")(
	(torrent: Uint8Array): Effect.Effect<InfoHash, TorrentUnreadable> =>
		Effect.fromResult(hashesOf(torrent))
);
