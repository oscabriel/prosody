import { readdirSync } from "node:fs";

import { DevToolsVite } from "@effect/ui-devtools/node";
import { plugin as htmlServer } from "effect/ui/html/HtmlServerVite";
import { markdown } from "effect/ui/html/MarkdownVite";
import type { Plugin, ServerOptions } from "vite";
import { defineConfig, loadEnv } from "vite";

import { Frontmatter } from "./src/Frontmatter.ts";

const ROOT = '<div id="root"></div>';

const MARKER = "<!--app-html-->";

const appMarker = (): Plugin => ({
	name: "prosody-app-marker",
	transformIndexHtml: {
		order: "pre",
		handler: (html) => {
			if (!html.includes(ROOT)) {
				throw new Error("index.html has no empty #root");
			}

			return html.replace(ROOT, `<div id="root">${MARKER}</div>`);
		},
	},
});

const slugsIn = (folder: string): Array<string> =>
	readdirSync(`${import.meta.dirname}/content/${folder}`)
		.filter((file) => file.endsWith(".md"))
		.map((file) => file.slice(0, -".md".length))
		.toSorted();

const sitemapPlugin = (origin: string): Plugin => ({
	name: "prosody-sitemap",
	apply: "build",
	generateBundle() {
		const paths = [
			"/",
			"/docs",
			...slugsIn("docs")
				.filter((slug) => slug !== "index")
				.map((slug) => `/docs/${slug}`),
			"/blog",
			...slugsIn("blog").map((slug) => `/blog/${slug}`),
		];

		const urls = paths
			.map((path) => `\t<url><loc>${origin}${path}</loc></url>`)
			.join("\n");

		this.emitFile({
			type: "asset",
			fileName: "sitemap.xml",
			source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
		});

		this.emitFile({
			type: "asset",
			fileName: "robots.txt",
			source: `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`,
		});
	},
});

export default defineConfig(({ mode }) => {
	const root = `${import.meta.dirname}/../..`;
	const domain = loadEnv(mode, root, "PROSODY_").PROSODY_SITE_DOMAIN ?? "";
	const origin = `https://${domain === "" ? "prosody.example.com" : domain}`;

	const host = loadEnv(mode, import.meta.dirname, "").CADDY_DEV_HOST ?? "";

	const server: ServerOptions = {
		host: "127.0.0.1",
		port: 3034,
		strictPort: true,
	};

	if (host !== "") {
		server.allowedHosts = ["localhost", "127.0.0.1", host];
		server.ws = { clientPort: 443, host, protocol: "wss" };
	}

	return {
		define: {
			"import.meta.env.VITE_SITE_ORIGIN": JSON.stringify(origin),
		},
		plugins: [
			appMarker(),
			markdown({ frontmatter: Frontmatter }),
			htmlServer({
				entry: "/src/entry.server.ts",
				origin,
			}),
			sitemapPlugin(origin),
			DevToolsVite.plugin({ port: 4775 }),
		],
		server,
	};
});
