import { isIP } from "node:net";

import { MAX_SOURCE_LENGTH } from "@prosody/domain/Import/ImportMeta";
import { Option } from "effect";

const PRIVATE_NAME =
	/(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|private|arpa|onion|test|invalid)$/u;

const isPublicName = (hostname: string): boolean =>
	hostname.includes(".") &&
	!hostname.endsWith(".") &&
	!hostname.startsWith("[") &&
	isIP(hostname) === 0 &&
	!PRIVATE_NAME.test(hostname);

const parseUrl = Option.liftThrowable(
	(value: string, base: string | undefined) => new URL(value, base)
);

export const webUrlOf = (value: string, base?: URL): Option.Option<URL> =>
	parseUrl(value.trim(), base?.href).pipe(
		Option.filter(
			(url) =>
				["http:", "https:"].includes(url.protocol) &&
				url.username === "" &&
				url.password === "" &&
				url.href.length <= MAX_SOURCE_LENGTH
		),
		Option.map((url) => {
			const bare = new URL(url);

			bare.hash = "";

			return bare;
		})
	);

export const isPublicLink = (url: URL): boolean =>
	url.port === "" && isPublicName(url.hostname);
