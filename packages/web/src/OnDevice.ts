export const PIECE = 8 * 1024 * 1024;

export const APP_CACHE = "app";

export const ACTIVE_READER_KEY = "/_prosody_active_reader";

const PRIVATE_PREFIX = "private-";

const SPEECH_PREFIX = `${PRIVATE_PREFIX}speech-`;

const SPEECH_CACHE_PATTERN =
	/^private-speech-(?<reader>u-[a-z0-9]+)-(?<work>w-p?[0-9a-f]{12})-(?<version>[0-9a-f]{16})$/u;

const SPEECH_PATH_PATTERN =
	/^\/speech\/(?<work>w-p?[0-9a-f]{12})(?:\/(?<version>[0-9a-f]{16})\/(?<file>voice\.m4a|timeline\.json))?$/u;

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
	if (!name.startsWith(PRIVATE_PREFIX) || name.startsWith(SPEECH_PREFIX)) {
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

export const speechUrl = (work: string): string => `/speech/${work}`;

export const speechFileUrl = (
	work: string,
	version: string,
	file: string
): string => `${speechUrl(work)}/${version}/${file}`;

export const speechCacheOf = (
	reader: string,
	work: string,
	version: string
): string => `${SPEECH_PREFIX}${reader}-${work}-${version}`;

export interface SpeechCacheOwner extends PrivateCacheOwner {
	readonly version: string;
}

export const speechCacheOwner = (
	name: string
): SpeechCacheOwner | undefined => {
	const found = SPEECH_CACHE_PATTERN.exec(name)?.groups;

	return found?.reader === undefined ||
		found.work === undefined ||
		found.version === undefined
		? undefined
		: {
				reader: found.reader,
				work: found.work,
				version: found.version,
			};
};

export const speechCachesFor = (
	names: ReadonlyArray<string>,
	reader: string,
	work: string
): ReadonlyArray<string> =>
	names.filter((name) => {
		const owner = speechCacheOwner(name);

		return owner?.reader === reader && owner.work === work;
	});

export interface SpeechPath {
	readonly work: string;
	readonly version: string | undefined;
}

export const speechPathOf = (pathname: string): SpeechPath | undefined => {
	const found = SPEECH_PATH_PATTERN.exec(pathname)?.groups;

	return found?.work === undefined
		? undefined
		: { work: found.work, version: found.version };
};

export const workOfCache = (name: string): string | undefined =>
	name.startsWith("copy-") ? name.slice("copy-".length) : undefined;

const noteOf = (file: string, work: string, reader?: string): string =>
	isPrivateWorkId(work)
		? `/private/${work}/${file}?reader=${encodeURIComponent(reader ?? "")}`
		: `/copies/${work}/${file}`;

export const recordOf = (work: string, reader?: string): string =>
	noteOf("kept.json", work, reader);

export const markerOf = (work: string, reader?: string): string =>
	noteOf("keeping.json", work, reader);

export const FRESH = "fresh";

export const freshUrl = (url: string): string => `${url}?${FRESH}`;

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
