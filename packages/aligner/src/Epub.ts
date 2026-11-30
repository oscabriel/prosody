import { isTag, isText } from "domhandler";
import type { AnyNode, Element } from "domhandler";
import { Schema } from "effect";
import { strFromU8, unzipSync } from "fflate";
import { parseDocument } from "htmlparser2";

import { isNarrated } from "./Sections.ts";

export interface Book {
	readonly files: Map<string, Uint8Array>;
	readonly packagePath: string;
	readonly packageXml: string;
	readonly sections: ReadonlyArray<Section>;
	readonly cover: string | undefined;
	readonly titles: ReadonlyMap<string, string>;
}

export interface Section {
	readonly path: string;
	readonly id: string;
	readonly narrated: boolean;
}

export class NotAnEpubError extends Schema.TaggedError<NotAnEpubError>()(
	"NotAnEpubError",
	{ message: Schema.String }
) {}

const elements = (nodes: ReadonlyArray<AnyNode>): Array<Element> =>
	nodes.flatMap((node) =>
		isTag(node) ? [node, ...elements(node.children)] : []
	);

const local = (element: Element) =>
	element.name.toLowerCase().replace(/^.*:/u, "");

const textOf = (element: Element): string =>
	element.children
		.map((node) => {
			if (isText(node)) {
				return node.data;
			}

			return isTag(node) ? textOf(node) : "";
		})
		.join("")
		.replaceAll(/\s+/gu, " ")
		.trim();

const titlesIn = (ncx: string, ncxPath: string): Map<string, string> => {
	const titles = new Map<string, string>();
	const all = elements(parseDocument(ncx, { xmlMode: true }).children);

	for (const point of all.filter((element) => local(element) === "navpoint")) {
		const parts = elements(point.children);

		const named = (name: string) =>
			parts.find((element) => local(element) === name);

		const label = named("text");
		const src = named("content")?.attribs.src;
		const path = src === undefined ? "" : resolve(ncxPath, src);

		if (label !== undefined && path !== "" && !titles.has(path)) {
			titles.set(path, textOf(label));
		}
	}

	return titles;
};

const SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

const navTitlesIn = (nav: string, navPath: string): Map<string, string> => {
	const titles = new Map<string, string>();

	const navs = elements(parseDocument(nav).children).filter(
		(element) => local(element) === "nav"
	);

	const toc =
		navs.find((element) =>
			(element.attribs["epub:type"] ?? "").split(/\s+/u).includes("toc")
		) ?? navs[0];

	const links = toc === undefined ? [] : elements(toc.children);

	for (const link of links.filter((element) => local(element) === "a")) {
		const href = link.attribs.href ?? "";
		const path = href === "" || SCHEME.test(href) ? "" : resolve(navPath, href);
		const label = textOf(link);

		if (label !== "" && path !== "" && !titles.has(path)) {
			titles.set(path, label);
		}
	}

	return titles;
};

export const resolve = (base: string, href: string): string => {
	const parts = base.split("/").slice(0, -1);

	for (const part of decodeURIComponent(href.split("#")[0] ?? "").split("/")) {
		if (part === "..") {
			parts.pop();
		} else if (part !== "." && part !== "") {
			parts.push(part);
		}
	}

	return parts.join("/");
};

export const relative = (from: string, target: string): string => {
	const a = from.split("/").slice(0, -1);
	const b = target.split("/");
	let common = 0;

	while (
		common < a.length &&
		common < b.length - 1 &&
		a[common] === b[common]
	) {
		common += 1;
	}

	return [
		...Array.from({ length: a.length - common }, () => ".."),
		...b.slice(common),
	]
		.map(encodeURIComponent)
		.join("/")
		.replaceAll("%2E%2E", "..");
};

const titlesOf = (
	files: ReadonlyMap<string, Uint8Array>,
	manifest: ReadonlyMap<string, Record<string, string>>,
	packagePath: string
): Map<string, string> => {
	const items = [...manifest.values()];

	const ncxHref = items.find(
		(item) => item["media-type"] === "application/x-dtbncx+xml"
	)?.href;

	const ncxPath = ncxHref === undefined ? "" : resolve(packagePath, ncxHref);
	const ncx = files.get(ncxPath);

	const navHref = items.find((item) =>
		(item.properties ?? "").split(/\s+/u).includes("nav")
	)?.href;

	const navPath = navHref === undefined ? "" : resolve(packagePath, navHref);
	const nav = files.get(navPath);

	const titles =
		nav === undefined
			? new Map<string, string>()
			: navTitlesIn(strFromU8(nav), navPath);

	if (ncx !== undefined) {
		for (const [path, title] of titlesIn(strFromU8(ncx), ncxPath)) {
			if (!titles.has(path)) {
				titles.set(path, title);
			}
		}
	}

	return titles;
};

const XHTML = new Set(["application/xhtml+xml", "text/html"]);

export const open = (bytes: Uint8Array): Book => {
	const files = new Map(Object.entries(unzipSync(bytes)));
	const container = files.get("META-INF/container.xml");

	if (!container) {
		throw new NotAnEpubError({ message: "it has no META-INF/container.xml" });
	}

	const rootfile = elements(
		parseDocument(strFromU8(container), { xmlMode: true }).children
	).find((element) => local(element) === "rootfile");

	const packagePath = rootfile?.attribs["full-path"] ?? "";
	const packageBytes = files.get(packagePath);

	if (packagePath === "" || packageBytes === undefined) {
		throw new NotAnEpubError({
			message: "its container names no package document",
		});
	}

	const packageXml = strFromU8(packageBytes);
	const all = elements(parseDocument(packageXml, { xmlMode: true }).children);

	const manifest = new Map(
		all
			.filter((element) => local(element) === "item")
			.map((item) => [item.attribs.id ?? "", item.attribs] as const)
	);

	const sections = all
		.filter((element) => local(element) === "itemref")
		.flatMap((ref) => {
			const item = manifest.get(ref.attribs.idref ?? "");

			const href = item?.href ?? "";

			return href !== "" && XHTML.has(item?.["media-type"] ?? "")
				? [{ path: resolve(packagePath, href), id: item?.id ?? "" }]
				: [];
		})
		.filter((section) => files.has(section.path));

	const guide = new Map(
		all
			.filter((element) => local(element) === "reference")
			.map(
				(reference) =>
					[
						resolve(packagePath, reference.attribs.href ?? ""),
						(reference.attribs.type ?? "").toLowerCase(),
					] as const
			)
	);

	const coverId = all.find(
		(element) =>
			local(element) === "meta" &&
			element.attribs.name?.toLowerCase() === "cover"
	)?.attribs.content;

	const coverItem =
		[...manifest.values()].find((item) =>
			(item.properties ?? "").split(/\s+/u).includes("cover-image")
		) ?? manifest.get(coverId ?? "");

	const cover =
		coverItem?.href === undefined ||
		!(coverItem["media-type"] ?? "").startsWith("image/")
			? undefined
			: resolve(packagePath, coverItem.href);

	const titles = titlesOf(files, manifest, packagePath);

	return {
		files,
		packagePath,
		packageXml,
		cover: cover !== undefined && files.has(cover) ? cover : undefined,
		titles,
		sections: sections.map((section, index) => ({
			...section,
			narrated: isNarrated(
				section.path,
				strFromU8(files.get(section.path) ?? new Uint8Array()),
				index,
				sections.length,
				guide.get(section.path)
			),
		})),
	};
};
