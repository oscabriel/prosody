import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Config, Effect, Option } from "effect";

const Website = Cloudflare.Website.StaticSite(
	"Website",
	Effect.gen(function* () {
		const set = yield* Effect.orDie(
			Config.option(Config.String("PROSODY_SITE_DOMAIN"))
		);

		const domain = Option.filter(set, (name) => name !== "");

		return {
			command: "pnpm exec vite build",
			outdir: "dist",
			domain: Option.getOrNull(domain),
			assets: {
				htmlHandling: "drop-trailing-slash" as const,
				notFoundHandling: "404-page" as const,
			},
			memo: { include: ["**/*", "../web/src/fonts/**"], lockfile: true },
			dev: { command: "pnpm exec vite" },
		};
	})
);

export default Alchemy.Stack(
	"ProsodySite",
	{
		providers: Cloudflare.providers(),
		state: Cloudflare.state(),
	},
	Effect.gen(function* () {
		const website = yield* Website;

		return { url: website.url };
	})
);
