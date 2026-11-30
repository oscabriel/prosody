import { contentOf } from "./Content.ts";
import type { Content, Written } from "./Content.ts";

export const WRITTEN: Content = contentOf(
	import.meta.glob<Written>("../content/docs/*.md", { eager: true }),
	import.meta.glob<Written>("../content/blog/*.md", { eager: true })
);
