import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";

import { Downloads } from "../src/Acquisition/Downloads.external.ts";
import { Indexer } from "../src/Acquisition/Indexer.external.ts";
import { Actor } from "../src/Actor.context.ts";
import { Importer } from "../src/Import/Importer.external.ts";
import { Metadata } from "../src/Library/Metadata.external.ts";
import { SHELF, Shelf } from "../src/Library/Shelf.view.ts";
import { Shelfmark } from "../src/Library/Shelfmark.ts";
import { Stacks } from "../src/Library/Stacks.external.ts";
import { WorkId } from "../src/Library/Work.id.ts";
import { Aligner } from "../src/Narration/Aligner.external.ts";
import { ExpireAlignment } from "../src/Narration/ExpireAlignment.command.ts";
import {
	ALIGNMENT_WINDOW,
	Narration,
} from "../src/Narration/Narration.aggregate.ts";
import {
	AlignmentStarted,
	EditionsPaired,
	PairEditions,
} from "../src/Narration/PairEditions.command.ts";
import {
	AlreadyAligning,
	NotPaired,
	RealignNarration,
} from "../src/Narration/RealignNarration.command.ts";
import {
	NarrationAligned,
	RecordAlignment,
} from "../src/Narration/RecordAlignment.command.ts";
import {
	AlignmentFailed,
	RecordAlignmentFailed,
} from "../src/Narration/RecordAlignmentFailed.command.ts";
import { Prosody, ProsodyHandlers } from "../src/Prosody.model.ts";
import { ReaderId } from "../src/Reader.id.ts";
import { Copier } from "../src/Reading/Copier.external.ts";

const { advance, call, given, provide, rejected, succeed, then, view, when } =
	Story;

const story = Story.make(Prosody, {
	layer: ProsodyHandlers,
	stub: [Indexer, Downloads, Metadata, Stacks, Aligner, Copier, Importer],
});

const carl = Narration.ref("w-carl");

const fromLaptop = provide(Actor, {
	reader: ReaderId.make("u-keeper"),
	role: "admin",
	device: "laptop",
});

const pair = {
	shelfmark: Shelfmark.make("Matt Dinniman/Dungeon Crawler Carl"),
	text: "Dungeon Crawler Carl - Matt Dinniman.epub",
	audio: "Matt Dinniman - Dungeon Crawler Carl.m4b",
};

const asked = (attempt: number) => ({
	work: WorkId.make("w-carl"),
	attempt,
	...pair,
});

const aligned = {
	sentences: 13_390,
	matched: 13_048,
	checked: 40,
	heard: 39,
};

describe("the narration", () => {
	it.effect("a pair starts its first try, and the press is asked", () =>
		story(
			when(new PairEditions({ work: carl.id, ...pair })),
			then(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 })
			),
			call(Aligner.align, asked(1)),
			succeed(Aligner.align, undefined),
			view(Shelf, SHELF, {
				syncs: { "w-carl": { state: "syncing", note: "aligning" } },
			})
		)
	);

	it.effect("pairing again records nothing", () =>
		story(
			given(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 })
			),
			when(new PairEditions({ work: carl.id, ...pair })),
			then(carl)
		)
	);

	it.effect("a finished try is recorded, and the shelf says how it went", () =>
		story(
			given(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 })
			),
			when(new RecordAlignment({ work: carl.id, attempt: 1, ...aligned })),
			then(carl, new NarrationAligned(aligned)),
			view(Shelf, SHELF, {
				syncs: {
					"w-carl": {
						state: "synced",
						note: "97% of sentences found in the audio; 39 of 40 spot checks heard right",
					},
				},
			})
		)
	);

	it.effect("a failure is recorded with its reason", () =>
		story(
			given(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 })
			),
			when(
				new RecordAlignmentFailed({
					work: carl.id,
					attempt: 1,
					reason: "its audio is xHE-AAC, which ffmpeg can't decode whole",
				})
			),
			then(
				carl,
				new AlignmentFailed({
					reason: "its audio is xHE-AAC, which ffmpeg can't decode whole",
				})
			)
		)
	);

	it.effect("an answer to an earlier try changes nothing", () =>
		story(
			given(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 }),
				new AlignmentFailed({ reason: "the share dropped out" }),
				new AlignmentStarted({ attempt: 2 })
			),
			when(new RecordAlignment({ work: carl.id, attempt: 1, ...aligned })),
			then(carl),
			when(new ExpireAlignment({ work: carl.id, attempt: 1 })),
			then(carl)
		)
	);

	it.effect("a failed book can be tried again", () =>
		story(
			given(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 }),
				new AlignmentFailed({ reason: "the share dropped out" })
			),
			fromLaptop,
			when(new RealignNarration({ work: carl.id })),
			then(carl, new AlignmentStarted({ attempt: 2 })),
			call(Aligner.align, asked(2)),
			succeed(Aligner.align, undefined),
			view(Shelf, SHELF, {
				syncs: { "w-carl": { state: "syncing", note: "aligning, try 2" } },
			})
		)
	);

	it.effect("a try can't start while one is running", () =>
		story(
			given(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 })
			),
			fromLaptop,
			when(new RealignNarration({ work: carl.id })),
			rejected(new AlreadyAligning())
		)
	);

	it.effect("a work with no pair can't be aligned", () =>
		story(
			fromLaptop,
			when(new RealignNarration({ work: carl.id })),
			rejected(new NotPaired())
		)
	);

	it.effect("a press that never answers runs out of time", () =>
		story(
			when(new PairEditions({ work: carl.id, ...pair })),
			then(
				carl,
				new EditionsPaired(pair),
				new AlignmentStarted({ attempt: 1 })
			),
			call(Aligner.align, asked(1)),
			succeed(Aligner.align, undefined),
			advance(ALIGNMENT_WINDOW),
			then(
				carl,
				new AlignmentFailed({
					reason: `the press did not answer within ${ALIGNMENT_WINDOW}`,
				})
			),
			when(new RecordAlignment({ work: carl.id, attempt: 1, ...aligned })),
			then(carl)
		)
	);
});
