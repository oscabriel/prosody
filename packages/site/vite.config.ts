import { DevToolsVite } from "@effect/ui-devtools/node";
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite";
import { markdown } from "@effect/ui/html/MarkdownVite";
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

export default defineConfig(({ mode }) => {
	const root = `${import.meta.dirname}/../..`;
	const domain = loadEnv(mode, root, "PROSODY_").PROSODY_SITE_DOMAIN ?? "";

	const host = loadEnv(mode, import.meta.dirname, "").CADDY_DEV_HOST ?? "";

	const server: ServerOptions = {
		host: "127.0.0.1",
		port: 3034,
		strictPort: true,
	};

	if (host !== "") {
		server.allowedHosts = ["localhost", "127.0.0.1", host];
		server.hmr = { clientPort: 443, host, protocol: "wss" };
	}

	return {
		plugins: [
			appMarker(),
			markdown({ frontmatter: Frontmatter }),
			htmlServer({
				entry: "/src/entry.server.ts",
				origin: `https://${domain === "" ? "prosody.example.com" : domain}`,
			}),
			DevToolsVite.plugin({ port: 4775 }),
		],
		server,
	};
});
