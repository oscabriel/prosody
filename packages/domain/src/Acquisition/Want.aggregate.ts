import * as Domain from "@alchemy.run/domain";
import { Effect, Schema } from "effect";

import { WorkId } from "../Library/Work.id.ts";
import { asAdmin } from "../Session.middleware.ts";
import { GrabId } from "./Grab.id.ts";
import {
	GrabRelease,
	IncompleteBook,
	ReleaseGrabbed,
	ReleaseNotOffered,
} from "./GrabRelease.command.ts";
import { NameWant, WantNamed } from "./NameWant.command.ts";
import { OfferReleases, ReleasesOffered } from "./OfferReleases.command.ts";
import {
	RecordSearchFailed,
	SearchFailed,
} from "./RecordSearchFailed.command.ts";
import { RecordWantShelved, WantShelved } from "./RecordWantShelved.command.ts";
import { Release } from "./Release.ts";
import { SearchAgain } from "./SearchAgain.command.ts";
import {
	BookWanted,
	EmptySearch,
	FormatChanged,
	SearchStarted,
	WantBook,
} from "./WantBook.command.ts";
import {
	isFulfilled,
	stillWanted,
	WantedFormat,
	WantedKind,
} from "./WantedFormat.ts";
import {
	NotWanted,
	WantWithdrawn,
	WithdrawWant,
} from "./WithdrawWant.command.ts";

const State = Schema.Struct({
	isWanted: Schema.Boolean,
	title: Schema.String,
	author: Schema.String,
	search: Schema.Int,
	firstSearch: Schema.Int.pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(1))
	),
	offers: Schema.Array(Release).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	grabbed: Schema.Array(Schema.String).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	format: WantedFormat.pipe(
		Schema.withDecodingDefaultKey(Effect.succeed("both" as const))
	),
	shelved: Schema.Array(WantedKind).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	holder: Schema.NullOr(WorkId).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(null))
	),
}).annotate({ identifier: "WantState" });

type State = typeof State.Type;

const isLatest = (want: State, search: number): boolean =>
	want.isWanted && want.search === search;

const isNamed = (want: State): boolean =>
	want.title.trim() !== "" && want.author.trim() !== "";

const KINDS: ReadonlyArray<WantedKind> = ["text", "audio"];

const searchedAs = (want: State, format: WantedFormat | undefined) => {
	const search = new SearchStarted({ search: want.search + 1 });

	return format === undefined || format === want.format
		? [search]
		: [new FormatChanged({ format }), search];
};

export class Want extends Domain.Aggregate("Want", {
	id: WorkId,
	state: State,
	initial: {
		isWanted: false,
		title: "",
		author: "",
		search: 0,
		firstSearch: 1,
		offers: [],
		grabbed: [],
		format: "both",
		shelved: [],
		holder: null,
	},
	commands: [
		WantBook,
		WithdrawWant,
		SearchAgain,
		OfferReleases,
		RecordSearchFailed,
		NameWant,
		GrabRelease,
		RecordWantShelved,
	],
	keyOf: (cmd) => cmd.work,
	decide: {
		WantBook: Effect.fn(function* (want, cmd) {
			yield* asAdmin;

			const title = cmd.title.trim();
			const author = cmd.author.trim();

			if (title === "" && author === "") {
				return yield* new EmptySearch();
			}

			if (!want.isWanted) {
				return [
					new BookWanted(
						cmd.format === undefined
							? { title, author }
							: { title, author, format: cmd.format }
					),
					new SearchStarted({ search: want.search + 1 }),
				];
			}

			return cmd.format === undefined ||
				cmd.format === want.format ||
				want.format === "both"
				? []
				: searchedAs(want, "both");
		}),
		WithdrawWant: Effect.fn(function* (want) {
			yield* asAdmin;

			if (!want.isWanted) {
				return yield* new NotWanted();
			}

			return [new WantWithdrawn()];
		}),
		SearchAgain: Effect.fn(function* (want, cmd) {
			yield* asAdmin;

			if (!want.isWanted) {
				return yield* new NotWanted();
			}

			return searchedAs(want, cmd.format);
		}),
		OfferReleases: (want, { search, releases, note }) => {
			if (!isLatest(want, search)) {
				return [];
			}

			const wanted = stillWanted(want.format, want.shelved, releases);

			return [
				new ReleasesOffered(
					note === undefined ||
						note === "" ||
						isFulfilled(want.format, want.shelved)
						? { releases: wanted }
						: { releases: wanted, note }
				),
			];
		},
		RecordSearchFailed: (want, cmd) =>
			isLatest(want, cmd.search) && !isFulfilled(want.format, want.shelved)
				? [new SearchFailed({ reason: cmd.reason })]
				: [],
		RecordWantShelved: (want, cmd, { id: work }) => {
			if (!want.isWanted) {
				return [];
			}

			const kinds = KINDS.filter(
				(kind) => want.shelved.includes(kind) || cmd.kinds.includes(kind)
			);

			const holder =
				cmd.holder === null || cmd.holder === work ? want.holder : cmd.holder;

			return kinds.length === want.shelved.length && holder === want.holder
				? []
				: [new WantShelved({ kinds, holder })];
		},
		NameWant: (want, { title, author }) =>
			want.isWanted && (want.title !== title || want.author !== author)
				? [new WantNamed({ title, author })]
				: [],
		GrabRelease: Effect.fn(function* (want, cmd, { id: work }) {
			yield* asAdmin;

			if (!want.isWanted) {
				return yield* new NotWanted();
			}

			if (!isNamed(want)) {
				return yield* new IncompleteBook();
			}

			if (want.grabbed.includes(cmd.release)) {
				return [];
			}

			const release = stillWanted(want.format, want.shelved, want.offers).find(
				({ id }) => id === cmd.release
			);

			if (release === undefined) {
				return yield* new ReleaseNotOffered();
			}

			const grab = GrabId.make(`${work}.${want.grabbed.length + 1}`);

			return [new ReleaseGrabbed({ grab, release })];
		}),
	},
	evolve: {
		BookWanted: (want, e) => ({
			...want,
			isWanted: true,
			firstSearch: want.search + 1,
			title: e.title,
			author: e.author,
			format: e.format ?? "both",
			shelved: [],
		}),
		FormatChanged: (want, e) => ({ ...want, format: e.format }),
		SearchStarted: (want, e) => ({ ...want, search: e.search, offers: [] }),
		ReleasesOffered: (want, e) => ({ ...want, offers: e.releases }),
		SearchFailed: (want) => want,
		WantNamed: (want, e) => ({ ...want, title: e.title, author: e.author }),
		WantWithdrawn: (want) => ({ ...want, isWanted: false }),
		ReleaseGrabbed: (want, e) => ({
			...want,
			grabbed: [...want.grabbed, e.release.id],
		}),
		WantShelved: (want, e) => ({
			...want,
			shelved: e.kinds,
			holder: e.holder,
			offers: stillWanted(want.format, e.kinds, want.offers),
		}),
	},
}) {}
