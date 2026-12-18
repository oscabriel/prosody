export const PIECE = 8 * 1024 * 1024;

const PRIVATE_PREFIX = "private-";

const PRIVATE_WORK_PATTERN = /^w-p[0-9a-f]{12}$/u;

export const isPrivateWorkId = (work: string): boolean =>
	PRIVATE_WORK_PATTERN.test(work);

export const cacheOf = (work: string): string => `copy-${work}`;

export const privateCacheOf = (reader: string, work: string): string =>
	`${PRIVATE_PREFIX}${reader}-${work}`;

export const cacheFor = (work: string, reader?: string): string =>
	isPrivateWorkId(work) && reader !== undefined
		? privateCacheOf(reader, work)
		: cacheOf(work);

export const isPrivateCache = (name: string): boolean =>
	name.startsWith(PRIVATE_PREFIX);

export interface PrivateCacheOwner {
	readonly reader: string;
	readonly work: string;
}

export const privateCacheOwner = (
	name: string
): PrivateCacheOwner | undefined => {
	if (!name.startsWith(PRIVATE_PREFIX)) {
		return undefined;
	}

	const rest = name.slice(PRIVATE_PREFIX.length);
	const marker = rest.lastIndexOf("-w-p");

	if (marker <= 0) {
		return undefined;
	}

	const reader = rest.slice(0, marker);
	const work = rest.slice(marker + 1);

	return reader === "" || !isPrivateWorkId(work) ? undefined : { reader, work };
};

export const workOfCache = (name: string): string | undefined =>
	name.startsWith("copy-") ? name.slice("copy-".length) : undefined;

export const recordOf = (work: string, reader?: string): string =>
	isPrivateWorkId(work)
		? `/private/${work}/kept.json?reader=${encodeURIComponent(reader ?? "")}`
		: `/copies/${work}/kept.json`;

export const pieceOf = (audio: string, index: number): string =>
	`${audio}?piece=${index}`;

export const sizeIn = (bytes: number): string =>
	bytes >= 1e9
		? `${(bytes / 1e9).toFixed(1)}\u00A0GB`
		: `${Math.max(1, Math.round(bytes / 1e6))}\u00A0MB`;

export const percentOf = (done: number, of: number): number =>
	of > 0 ? Math.min(100, Math.round((done / of) * 100)) : 0;

export const rangeOf = (
	header: string | null,
	size: number
): readonly [number, number] => {
	const match = /^bytes=(?<from>\d*)-(?<to>\d*)$/u.exec(header ?? "");
	const from = match?.groups?.from ?? "";
	const to = match?.groups?.to ?? "";

	if (from === "" && to === "") {
		return [0, size - 1];
	}

	if (from === "") {
		return [Math.max(0, size - Number(to)), size - 1];
	}

	return [Number(from), to === "" ? size - 1 : Math.min(Number(to), size - 1)];
};

export const piecesOf = (from: number, to: number): ReadonlyArray<number> => {
	const first = Math.floor(from / PIECE);

	return Array.from(
		{ length: Math.floor(to / PIECE) - first + 1 },
		(_, offset) => first + offset
	);
};

export const sliceOf = (
	index: number,
	from: number,
	to: number
): readonly [number, number] => {
	const start = index * PIECE;

	return [Math.max(from - start, 0), Math.min(to - start + 1, PIECE)];
};
