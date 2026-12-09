import { Option, Schema } from "effect";

import { siteOf } from "./Site.ts";
import { WRITTEN } from "./Written.ts";

const NonEmptyOrigin = Schema.String.check(Schema.isNonEmpty());

const origin = Option.getOrElse(
	Schema.decodeUnknownOption(NonEmptyOrigin)(import.meta.env.VITE_SITE_ORIGIN),
	() => "https://prosody.example.com"
);

export const Site = siteOf(WRITTEN, origin);
