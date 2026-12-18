import { BunFileSystem, BunPath } from "@effect/platform-bun";
import { assert, describe, expect, it, layer } from "@effect/vitest";
import { isTag } from "domhandler";
import type { AnyNode, Element } from "domhandler";
import { Effect, FileSystem, Layer, Path, Schema, Stream } from "effect";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { parseDocument } from "htmlparser2";

import { Acoustic } from "../src/Acoustic.ts";
import { Aligner } from "../src/Aligner.ts";
import { Audio } from "../src/Audio.ts";
import { fromEpub } from "../src/Document.ts";
import type { Emissions } from "../src/Emissions.ts";
import { open } from "../src/Epub.ts";
import { markDocument, markSections } from "../src/MarkedSections.ts";
import { SpotCheck } from "../src/SpotCheck.ts";
import type { Sighting } from "../src/SpotCheck.ts";

const PlatformLayer = Layer.mergeAll(BunFileSystem.layer, BunPath.layer);

const unused = (name: string) => Effect.die(`${name} is not stubbed`);

const elementsOf = (nodes: ReadonlyArray<AnyNode>): Array<Element> =>
	nodes.flatMap((node) =>
		isTag(node) ? [node, ...elementsOf(node.children)] : []
	);

const fixtureEpubBytes = zipSync({
	"META-INF/container.xml": strToU8(
		'<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
	),
	"OEBPS/content.opf": strToU8(
		[
			'<package xmlns="http://www.idpf.org/2007/opf" version="3.0">',
			'<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Harbor Tales</dc:title></metadata>',
			"<manifest>",
			'<item id="nav" href="Nav/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
			'<item id="cover-img" href="Images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
			'<item id="harbor-img" href="Images/harbor.jpg" media-type="image/jpeg"/>',
			'<item id="ship-img" href="Images/ship.png" media-type="image/png"/>',
			'<item id="linked-img" href="Images/linked.jpg" media-type="image/jpeg"/>',
			'<item id="css" href="Styles/book.css" media-type="text/css"/>',
			'<item id="cover" href="Text/cover.xhtml" media-type="application/xhtml+xml"/>',
			'<item id="copyright" href="Text/copyright.xhtml" media-type="application/xhtml+xml"/>',
			'<item id="ch01" href="Text/ch01.xhtml" media-type="application/xhtml+xml"/>',
			'<item id="ch02" href="Text/ch02.xhtml" media-type="application/xhtml+xml"/>',
			'<item id="index" href="Text/index.xhtml" media-type="application/xhtml+xml"/>',
			"</manifest>",
			"<spine>",
			'<itemref idref="cover"/>',
			'<itemref idref="copyright"/>',
			'<itemref idref="ch01"/>',
			'<itemref idref="ch02"/>',
			'<itemref idref="index"/>',
			"</spine>",
			"</package>",
		].join("")
	),
	"OEBPS/Nav/nav.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="../Text/ch01.xhtml">Chapter One: Dawn</a></li></ol></nav></body></html>'
	),
	"OEBPS/Text/cover.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><section epub:type="cover"><img src="../Images/cover.jpg" alt="Cover"/></section></body></html>'
	),
	"OEBPS/Text/copyright.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><section epub:type="copyright-page"><p>All rights reserved.</p></section></body></html>'
	),
	"OEBPS/Text/ch01.xhtml": strToU8(
		[
			'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">',
			'<head><link rel="stylesheet" href="../Styles/book.css"/><title>Chapter 1</title></head>',
			"<body>",
			"<h1>Dawn</h1>",
			'<p>&#8220;Wait,&#8221; Dr.&#160;Smith told J. R. Bell.<sup><a href="#n1">1</a></sup> Salt &amp; wind filled the quay.<a epub:type="noteref" href="#n2">2</a></p>',
			'<p><img src="../Images/harbor.jpg?rev=1" alt="Harbor"/><img src="https://example.com/remote.jpg" alt="Remote"/><a href="../Images/linked.jpg">Linked</a></p>',
			'<aside epub:type="footnote"><p>Footnote ignored during reading.</p></aside>',
			"<h2>References</h2>",
			"<p>Unmarked bibliography entry.</p>",
			"<h2>Afterword</h2>",
			"<p>The sea grew calm.</p>",
			"</body></html>",
		].join("")
	),
	"OEBPS/Text/ch02.xhtml": strToU8(
		[
			'<html xmlns="http://www.w3.org/1999/xhtml">',
			"<head><title>Fallback Title</title></head>",
			"<body>",
			"<h2>Second Harbor</h2>",
			'<p>Lanterns lit the pier. <img src="../Images/ship.png" alt="Ship"/><img src="../Images/harbor.jpg" alt="Harbor"/></p>',
			"</body></html>",
		].join("")
	),
	"OEBPS/Text/index.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Index</title></head><body><p>Bell, J. R., 1.</p></body></html>'
	),
	"OEBPS/Images/cover.jpg": new Uint8Array([1, 2, 3]),
	"OEBPS/Images/harbor.jpg": new Uint8Array([4, 5, 6]),
	"OEBPS/Images/ship.png": new Uint8Array([7, 8, 9]),
	"OEBPS/Images/linked.jpg": new Uint8Array([10, 11, 12]),
	"OEBPS/Styles/book.css": strToU8("body { margin: 0; }"),
});

const alignableEpubBytes = zipSync({
	"META-INF/container.xml": strToU8(
		'<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
	),
	"OEBPS/content.opf": strToU8(
		[
			'<package xmlns="http://www.idpf.org/2007/opf" version="2.0">',
			'<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Two Chapters</dc:title></metadata>',
			"<manifest>",
			'<item id="ch01" href="Text/ch01.xhtml" media-type="application/xhtml+xml"/>',
			'<item id="ch02" href="Text/ch02.xhtml" media-type="application/xhtml+xml"/>',
			"</manifest>",
			"<spine>",
			'<itemref idref="ch01"/>',
			'<itemref idref="ch02"/>',
			"</spine>",
			"</package>",
		].join("")
	),
	"OEBPS/Text/ch01.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head><body><p>Alpha beta. Gamma delta.</p></body></html>'
	),
	"OEBPS/Text/ch02.xhtml": strToU8(
		'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Two</title></head><body><p>Epsilon zeta. Eta theta.</p></body></html>'
	),
});

interface SyntheticAudio {
	readonly tokenByWord: ReadonlyMap<string, number>;
	readonly emissions: Emissions;
}

const syntheticEmissions = (
	groups: ReadonlyArray<ReadonlyArray<string>>
): SyntheticAudio => {
	const words = [...new Set(groups.flat())];
	const vocabulary = words.map((word) => `▁${word}`);
	const tokenByWord = new Map(words.map((word, index) => [word, index]));
	const frames: Array<number> = [-1, -1];

	for (const group of groups) {
		for (const word of group) {
			const id = tokenByWord.get(word) ?? 0;

			frames.push(id, id, -1);
		}

		frames.push(-1, -1, -1);
	}

	const kept = 2;
	const ids = new Uint16Array(frames.length * kept);
	const scores = new Float32Array(frames.length * kept);
	const blank = new Float32Array(frames.length);

	for (const [frameIndex, token] of frames.entries()) {
		const sure = token === -1 ? 0 : token;

		ids[frameIndex * kept] = sure;
		ids[frameIndex * kept + 1] = (sure + 1) % vocabulary.length;
		scores[frameIndex * kept] = token === -1 ? -6 : -0.05;
		scores[frameIndex * kept + 1] = -7;
		blank[frameIndex] = token === -1 ? -0.05 : -4;
	}

	const secondsPerFrame = 0.08;
	const secondsPerLoudness = 0.01;
	const totalSeconds = frames.length * secondsPerFrame;
	const loudnessLength = Math.round(totalSeconds / secondsPerLoudness);

	const loudness = Float32Array.from({ length: loudnessLength }, (_, step) => {
		const frame = Math.min(
			frames.length - 1,
			Math.floor((step * secondsPerLoudness) / secondsPerFrame)
		);

		return (frames[frame] ?? -1) === -1 ? -70 : -18;
	});

	return {
		tokenByWord,
		emissions: {
			frames: frames.length,
			secondsPerFrame,
			kept,
			ids,
			scores,
			blank,
			loudness,
			secondsPerLoudness,
			tracks: [totalSeconds],
			vocabulary,
		},
	};
};

describe("EPUB marking characterization", () => {
	const book = open(fixtureEpubBytes);
	const marked = markSections(book);

	it("preserves exact ps-N IDs, titles, and unread-matter filtering", () => {
		expect(marked.sections).toStrictEqual([
			{
				path: "OEBPS/Text/ch01.xhtml",
				title: "Chapter One: Dawn",
				sentences: 6,
			},
			{
				path: "OEBPS/Text/ch02.xhtml",
				title: "Second Harbor",
				sentences: 2,
			},
		]);

		expect(marked.sentences).toStrictEqual([
			{ key: "OEBPS/Text/ch01.xhtml#ps-1", text: "Dawn" },
			{
				key: "OEBPS/Text/ch01.xhtml#ps-2",
				text: "“Wait,” Dr. Smith told J. R. Bell.",
			},
			{
				key: "OEBPS/Text/ch01.xhtml#ps-3",
				text: "Salt & wind filled the quay.",
			},
			{ key: "OEBPS/Text/ch01.xhtml#ps-4", text: "Linked" },
			{ key: "OEBPS/Text/ch01.xhtml#ps-5", text: "Afterword" },
			{ key: "OEBPS/Text/ch01.xhtml#ps-6", text: "The sea grew calm." },
			{ key: "OEBPS/Text/ch02.xhtml#ps-1", text: "Second Harbor" },
			{ key: "OEBPS/Text/ch02.xhtml#ps-2", text: "Lanterns lit the pier." },
		]);

		expect([...marked.markups.keys()]).toStrictEqual([
			"OEBPS/Text/ch01.xhtml",
			"OEBPS/Text/ch02.xhtml",
		]);
	});

	it("preserves raw entity bytes inside marked spans", () => {
		const ch01 = marked.markups.get("OEBPS/Text/ch01.xhtml") ?? "";

		expect(ch01).toContain("&#8220;Wait,&#8221; Dr.&#160;Smith");
		expect(ch01).toContain("Salt &amp; wind filled the quay.");
		expect(ch01).toContain('<span id="ps-1">Dawn</span>');
		expect(ch01).not.toContain('<span id="ps-7">');
	});

	it("extracts only deduplicated, sorted local assets referenced by kept sections", () => {
		expect(marked.assets).toStrictEqual([
			"OEBPS/Images/harbor.jpg",
			"OEBPS/Images/ship.png",
		]);
		expect(book.cover).toBe("OEBPS/Images/cover.jpg");
	});

	it("matches markDocument(fromEpub(book)) identically", () => {
		const throughDocument = markDocument(fromEpub(book));

		expect(throughDocument.sections).toStrictEqual(marked.sections);
		expect(throughDocument.sentences).toStrictEqual(marked.sentences);
		expect(throughDocument.assets).toStrictEqual(marked.assets);
		expect([...throughDocument.markups.entries()]).toStrictEqual([
			...marked.markups.entries(),
		]);
	});
});

const MarkTestLayer = Layer.effect(Aligner, Aligner.make).pipe(
	Layer.provide(
		Layer.mergeAll(
			PlatformLayer,
			Layer.succeed(Audio, {
				probe: () => unused("Audio.probe"),
				chapters: () => unused("Audio.chapters"),
				samples: () => Stream.die("Audio.samples is not stubbed"),
				clip: () => unused("Audio.clip"),
			}),
			Layer.succeed(Acoustic, {
				listen: () => unused("Acoustic.listen"),
				tokensOf: () => unused("Acoustic.tokensOf"),
			}),
			Layer.succeed(SpotCheck, {
				listen: () => unused("SpotCheck.listen"),
			})
		)
	),
	Layer.provideMerge(PlatformLayer)
);

layer(MarkTestLayer)("Aligner.mark characterization", (t) => {
	t.effect("marks an EPUB onto disk with unchanged metadata and files", () =>
		Effect.scoped(
			Effect.gen(function* () {
				const fs = yield* FileSystem.FileSystem;
				const path = yield* Path.Path;
				const aligner = yield* Aligner;

				const root = yield* fs.makeTempDirectoryScoped({
					prefix: "prosody-mark-",
				});

				const epubPath = path.join(root, "harbor.epub");
				const textDir = path.join(root, "text");

				yield* fs.writeFile(epubPath, fixtureEpubBytes);

				const marked = yield* aligner.mark(epubPath, textDir);

				assert.deepStrictEqual(marked, {
					sentences: 8,
					sections: [
						{
							path: "OEBPS/Text/ch01.xhtml",
							title: "Chapter One: Dawn",
							sentences: 6,
						},
						{
							path: "OEBPS/Text/ch02.xhtml",
							title: "Second Harbor",
							sentences: 2,
						},
					],
					cover: "OEBPS/Images/cover.jpg",
					assets: ["OEBPS/Images/harbor.jpg", "OEBPS/Images/ship.png"],
				});

				const ch01 = yield* fs.readFileString(
					path.join(textDir, "OEBPS/Text/ch01.xhtml")
				);

				assert.isTrue(ch01.includes('<span id="ps-1">Dawn</span>'));
				assert.isTrue(ch01.includes("Salt &amp; wind filled the quay."));
				assert.isTrue(
					yield* fs.exists(path.join(textDir, "OEBPS/Images/harbor.jpg"))
				);
			})
		)
	);
});

const { tokenByWord: alignTokens, emissions: alignEmissions } =
	syntheticEmissions([
		["alpha", "beta"],
		["gamma", "delta"],
		["epsilon", "zeta"],
		["eta", "theta"],
	]);

const recordedSightings: Array<Sighting> = [];

const AlignTestLayer = Layer.effect(Aligner, Aligner.make).pipe(
	Layer.provide(
		Layer.mergeAll(
			PlatformLayer,
			Layer.succeed(Audio, {
				probe: () =>
					Effect.succeed({
						codec: "aac",
						profile: "LC",
						seconds: alignEmissions.tracks[0] ?? 0,
					}),
				chapters: () => unused("Audio.chapters"),
				samples: () => Stream.die("Audio.samples is not stubbed"),
				clip: () => unused("Audio.clip"),
			}),
			Layer.succeed(Acoustic, {
				listen: () => Effect.succeed(alignEmissions),
				tokensOf: (words) =>
					Effect.succeed(
						words.map((word) => {
							const token = alignTokens.get(word);

							return token === undefined ? [] : [token];
						})
					),
			}),
			Layer.succeed(SpotCheck, {
				listen: (sightings) =>
					Effect.sync(() => {
						recordedSightings.length = 0;
						recordedSightings.push(...sightings);

						return {
							checked: sightings.length,
							heard: sightings.length,
						};
					}),
			})
		)
	),
	Layer.provideMerge(PlatformLayer)
);

layer(AlignTestLayer)("Aligner.align characterization", (t) => {
	t.effect(
		"aligns a paired EPUB and writes timeline, text, and an EPUB 3 Media Overlays archive",
		() =>
			Effect.scoped(
				Effect.gen(function* () {
					const fs = yield* FileSystem.FileSystem;
					const path = yield* Path.Path;
					const aligner = yield* Aligner;

					const root = yield* fs.makeTempDirectoryScoped({
						prefix: "prosody-align-",
					});

					const epubPath = path.join(root, "source.epub");
					const audioPath = path.join(root, "book.m4b");
					const copyPath = path.join(root, "reading.epub");
					const timelinePath = path.join(root, "timeline.json");
					const textDir = path.join(root, "text");
					const audioBytes = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]);

					yield* fs.writeFile(epubPath, alignableEpubBytes);
					yield* fs.writeFile(audioPath, audioBytes);

					const result = yield* aligner.align({
						audio: [audioPath],
						epub: epubPath,
						copy: copyPath,
						timeline: timelinePath,
						text: textDir,
					});

					assert.strictEqual(result.sentences, 4);
					assert.strictEqual(result.aligned, 4);
					assert.strictEqual(result.checked, 4);
					assert.strictEqual(result.heard, 4);
					assert.deepStrictEqual(result.sections, [
						{ path: "OEBPS/Text/ch01.xhtml", title: "One", sentences: 2 },
						{ path: "OEBPS/Text/ch02.xhtml", title: "Two", sentences: 2 },
					]);
					assert.deepStrictEqual(
						result.entries.map((entry) => entry.sentence),
						[
							"OEBPS/Text/ch01.xhtml#ps-1",
							"OEBPS/Text/ch01.xhtml#ps-2",
							"OEBPS/Text/ch02.xhtml#ps-1",
							"OEBPS/Text/ch02.xhtml#ps-2",
						]
					);

					for (const [index, entry] of result.entries.entries()) {
						assert.strictEqual(entry.state, "aligned");
						assert.isDefined(entry.start);
						assert.isDefined(entry.end);
						assert.isTrue((entry.end ?? 0) > (entry.start ?? 0));

						const previous = result.entries[index - 1];

						if (previous !== undefined) {
							assert.isTrue((entry.start ?? 0) >= (previous.end ?? 0));
						}
					}

					assert.strictEqual(recordedSightings.length, 4);

					const timelineRaw = yield* fs.readFileString(timelinePath);

					const EntrySchema = Schema.Array(
						Schema.Struct({
							sentence: Schema.String,
							state: Schema.Literals(["aligned", "unaligned"]),
							start: Schema.optional(Schema.Finite),
							end: Schema.optional(Schema.Finite),
						})
					);

					const decodedTimeline = yield* Schema.decodeEffect(
						Schema.fromJsonString(EntrySchema)
					)(timelineRaw);

					assert.deepStrictEqual(decodedTimeline, result.entries);

					const archive = unzipSync(yield* fs.readFile(copyPath));

					assert.strictEqual(
						strFromU8(archive.mimetype ?? new Uint8Array()),
						"application/epub+zip"
					);
					assert.deepStrictEqual(
						archive["OEBPS/Audio/01-book.m4b"],
						audioBytes
					);

					const opfXml = strFromU8(
						archive["OEBPS/content.opf"] ?? new Uint8Array()
					);

					const opfElements = elementsOf(
						parseDocument(opfXml, { xmlMode: true }).children
					);

					const pkg = opfElements.find((el) => el.name === "package");

					assert.strictEqual(pkg?.attribs.version, "3.0");

					const manifestItems = opfElements.filter((el) => el.name === "item");
					const ch01Item = manifestItems.find((el) => el.attribs.id === "ch01");
					const ch02Item = manifestItems.find((el) => el.attribs.id === "ch02");

					assert.strictEqual(ch01Item?.attribs["media-overlay"], "mo-1");
					assert.strictEqual(ch02Item?.attribs["media-overlay"], "mo-2");
					assert.isTrue(
						manifestItems.some(
							(el) =>
								el.attribs["media-type"] === "application/smil+xml" &&
								el.attribs.href === "MediaOverlays/ch01.smil"
						)
					);
					assert.isTrue(
						manifestItems.some(
							(el) =>
								el.attribs["media-type"] === "application/smil+xml" &&
								el.attribs.href === "MediaOverlays/ch02.smil"
						)
					);

					const ch01Smil = strFromU8(
						archive["OEBPS/MediaOverlays/ch01.smil"] ?? new Uint8Array()
					);

					assert.isTrue(
						ch01Smil.includes('<text src="../Text/ch01.xhtml#ps-1"/>')
					);
					assert.isTrue(
						ch01Smil.includes('<text src="../Text/ch01.xhtml#ps-2"/>')
					);
					assert.isTrue(ch01Smil.includes('src="../Audio/01-book.m4b"'));

					const writtenCh01 = yield* fs.readFileString(
						path.join(textDir, "OEBPS/Text/ch01.xhtml")
					);

					assert.strictEqual(
						strFromU8(archive["OEBPS/Text/ch01.xhtml"] ?? new Uint8Array()),
						writtenCh01
					);
				})
			)
	);
});
