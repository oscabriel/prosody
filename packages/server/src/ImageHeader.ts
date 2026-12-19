import { Option } from "effect";

export type ImageExtension = "jpg" | "png" | "gif" | "webp";

export interface ImageHeader {
	readonly extension: ImageExtension;
	readonly width: number;
	readonly height: number;
}

const MAX_IMAGE_SIDE = 16_384;

const MAX_IMAGE_PIXELS = 40_000_000;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const JPEG_FRAMES = new Set([
	0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

const asciiAt = (bytes: Uint8Array, start: number, length: number): string =>
	String.fromCodePoint(...bytes.subarray(start, start + length));

const viewOf = (bytes: Uint8Array): DataView =>
	new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const pngOf = (bytes: Uint8Array): Option.Option<ImageHeader> => {
	if (
		bytes.byteLength < 33 ||
		PNG_MAGIC.some((value, index) => bytes[index] !== value) ||
		asciiAt(bytes, 12, 4) !== "IHDR"
	) {
		return Option.none();
	}

	const view = viewOf(bytes);

	return Option.some({
		extension: "png",
		width: view.getUint32(16),
		height: view.getUint32(20),
	});
};

const gifOf = (bytes: Uint8Array): Option.Option<ImageHeader> => {
	if (
		bytes.byteLength < 14 ||
		!["GIF87a", "GIF89a"].includes(asciiAt(bytes, 0, 6))
	) {
		return Option.none();
	}

	const view = viewOf(bytes);

	return Option.some({
		extension: "gif",
		width: view.getUint16(6, true),
		height: view.getUint16(8, true),
	});
};

const jpegOf = (bytes: Uint8Array): Option.Option<ImageHeader> => {
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
		return Option.none();
	}

	const view = viewOf(bytes);
	let at = 2;

	while (at + 9 <= bytes.byteLength) {
		if (bytes[at] !== 0xff) {
			return Option.none();
		}

		const marker = bytes[at + 1] ?? 0;

		if (marker === 0xff) {
			at += 1;

			continue;
		}

		if (JPEG_FRAMES.has(marker)) {
			return Option.some({
				extension: "jpg",
				width: view.getUint16(at + 7),
				height: view.getUint16(at + 5),
			});
		}

		const length = view.getUint16(at + 2);

		if (length < 2 || marker === 0xda || marker === 0xd9) {
			return Option.none();
		}

		at += 2 + length;
	}

	return Option.none();
};

const webpOf = (bytes: Uint8Array): Option.Option<ImageHeader> => {
	if (
		bytes.byteLength < 30 ||
		asciiAt(bytes, 0, 4) !== "RIFF" ||
		asciiAt(bytes, 8, 4) !== "WEBP"
	) {
		return Option.none();
	}

	const view = viewOf(bytes);
	const chunk = asciiAt(bytes, 12, 4);

	if (chunk === "VP8X") {
		return Option.some({
			extension: "webp",
			width: (view.getUint32(24, true) % 0x1_00_00_00) + 1,
			height: Math.floor(view.getUint32(26, true) / 0x1_00) + 1,
		});
	}

	if (chunk === "VP8L" && bytes[20] === 0x2f) {
		const packed = view.getUint32(21, true);

		return Option.some({
			extension: "webp",
			width: (packed % 0x40_00) + 1,
			height: (Math.floor(packed / 0x40_00) % 0x40_00) + 1,
		});
	}

	if (
		chunk === "VP8 " &&
		bytes[23] === 0x9d &&
		bytes[24] === 0x01 &&
		bytes[25] === 0x2a
	) {
		return Option.some({
			extension: "webp",
			width: view.getUint16(26, true) % 0x40_00,
			height: view.getUint16(28, true) % 0x40_00,
		});
	}

	return Option.none();
};

const isBounded = ({ width, height }: ImageHeader): boolean =>
	width > 0 &&
	height > 0 &&
	width <= MAX_IMAGE_SIDE &&
	height <= MAX_IMAGE_SIDE &&
	width * height <= MAX_IMAGE_PIXELS;

export const imageHeaderOf = (bytes: Uint8Array): Option.Option<ImageHeader> =>
	Option.firstSomeOf([
		pngOf(bytes),
		jpegOf(bytes),
		gifOf(bytes),
		webpOf(bytes),
	]).pipe(Option.filter(isBounded));
