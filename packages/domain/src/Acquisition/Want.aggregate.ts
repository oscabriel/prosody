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
import { Release } from "./Release.ts";
import { SearchAgain } from "./SearchAgain.command.ts";
import {
	BookWanted,
	EmptySearch,
	SearchStarted,
	WantBook,
} from "./WantBook.command.ts";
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
}).annotate({ identifier: "WantState" });

type State = typeof State.Type;

const isLatest = (want: State, search: number): boolean =>
	want.isWanted && want.search === search;

const isNamed = (want: State): boolean =>
	want.title.trim() !== "" && want.author.trim() !== "";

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
	},
	commands: [
		WantBook,
		WithdrawWant,
		SearchAgain,
		OfferReleases,
		RecordSearchFailed,
		NameWant,
		GrabRelease,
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

			return want.isWanted
				? []
				: [
						new BookWanted({ title, author }),
						new SearchStarted({ search: want.search + 1 }),
					];
		}),
		WithdrawWant: Effect.fn(function* (want) {
			yield* asAdmin;

			if (!want.isWanted) {
				return yield* new NotWanted();
			}

			return [new WantWithdrawn()];
		}),
		SearchAgain: Effect.fn(function* (want) {
			yield* asAdmin;

			if (!want.isWanted) {
				return yield* new NotWanted();
			}

			return [new SearchStarted({ search: want.search + 1 })];
		}),
		OfferReleases: (want, { search, releases, note }) =>
			isLatest(want, search)
				? [
						new ReleasesOffered(
							note === undefined || note === ""
								? { releases }
								: { releases, note }
						),
					]
				: [],
		RecordSearchFailed: (want, cmd) =>
			isLatest(want, cmd.search)
				? [new SearchFailed({ reason: cmd.reason })]
				: [],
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

			const release = want.offers.find(({ id }) => id === cmd.release);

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
		}),
		SearchStarted: (want, e) => ({ ...want, search: e.search, offers: [] }),
		ReleasesOffered: (want, e) => ({ ...want, offers: e.releases }),
		SearchFailed: (want) => want,
		WantNamed: (want, e) => ({ ...want, title: e.title, author: e.author }),
		WantWithdrawn: (want) => ({ ...want, isWanted: false }),
		ReleaseGrabbed: (want, e) => ({
			...want,
			grabbed: [...want.grabbed, e.release.id],
		}),
	},
}) {}
