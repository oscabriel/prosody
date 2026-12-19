import { Option } from "effect";

const urlOf = Option.liftThrowable((value: string) => new URL(value));

export const sourceLinkOf = (source: string | null): Option.Option<URL> =>
	Option.fromNullOr(source).pipe(
		Option.flatMap(urlOf),
		Option.filter(({ protocol }) => ["http:", "https:"].includes(protocol))
	);

export const sourceNameOf = (source: string | null): string | null =>
	sourceLinkOf(source).pipe(
		Option.map(({ hostname }) => hostname.replace(/^www\./u, "")),
		Option.getOrElse(() => source)
	);

export const creditOf = (meta: {
	readonly byline: string | null;
	readonly source: string | null;
}): string => meta.byline ?? sourceNameOf(meta.source) ?? "";
