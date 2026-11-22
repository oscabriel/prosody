# Measure progress in the reading room and store it in the model

## Decision

Every kept place carries a nullable `progress` field (`PlaceAt` in `packages/domain/src/Reading/Sentence.ts`), recording how far through the work that place is as a number from 0 to 1. The reading room measures it against the open reading copy; the domain model stores and projects it without recomputing it.

- **Measured in the room:** Whenever the reading room keeps a place (`keep` in `packages/web/src/Places.ts`), `progressOf` (`packages/web/src/Progress.ts`) computes `progress` against the open reading copy, clamping to `[0, 1]` and rounding to four decimal places:
  - **Pairs:** the sentence's 1-based position in `timeline.json` divided by `timeline.length`, counting both aligned and unaligned sentences (falling back to section counts if the sentence is absent from the timeline).
  - **Text alone:** the sentences in all preceding sections of `contents.json` plus the sentence's 1-based ordinal in its own section, divided by the total sentences across all sections. If any section has a `sentences` count of `0`, `progressOf` returns `null`.
  - **Audio alone:** `time` divided by the final chapter's `end` in `contents.chapters` (falling back to `bookDuration(alignedOf(timeline))`).
  - **Pages:** the 1-based `page` number divided by `contents.pictures.length`.
- **Section counts from the press:** `markSections` (`packages/aligner/src/MarkedSections.ts`) records the sentence count of each narrated section, and `ReadingCopies` (`packages/press/src/ReadingCopies.ts`) writes that `sentences` field into `contents.json` (`Contents` in `packages/domain/src/Reading/Copy.ts`). Reading copies written before this field existed decode each section's `sentences` as `0`, so the room reports `null` instead of guessing; an admin can remake such a copy from the open book's menu (**Reading copy**, then **Make it again…**, which sends `RemakeCopy`) so the press writes the counts.
- **Stored and projected by the model:** `KeepPlace` records `progress` on `PlaceKept` as sent (`packages/domain/src/Reading/Reading.aggregate.ts`), and `Place` exposes it on `KeptPlace` (`packages/domain/src/Reading/Place.view.ts`). While a work is in stage `"reading"`, the `Nightstand` view (`packages/domain/src/Reading/Nightstand.view.ts`) copies `progress` into `Standing`, clamped between 0 and 1, and preserves the previously stored value if a place arrives with `progress: null`. Opening, finishing or setting a work aside leaves its recorded `progress` intact.
- **Rendered on the shelf:** `readOf` (`packages/web/src/ShelfBooks.ts`) converts `Standing.progress` for works in stage `"reading"` into an integer percentage clamped to `1`..`100`. Nightstand cards display a progress bar and `N% read` (`readBarView` in `packages/web/src/Shelf.ts`) when available, grid cards include `N% read` (or `N% read · Kept`) in their status line (`standingStatusOf` in `packages/web/src/ShelfBooks.ts`), and list rows show `N% read` as their status badge beside any separate kept-size badge (`rowStatusOf` in `packages/web/src/ShelfBooks.ts` and `rowBadgesView` in `packages/web/src/Shelf.ts`). When `Standing.progress` is `null`, the shelf omits progress altogether.

## Why

The shelf needs to show how far a reader is through each active book, but neither `Shelf` nor `Nightstand` holds book lengths, and [ADR 0052](0052-the-interface-shows-what-it-is-sent.md) rules out fetching every reading copy on the shelf or fabricating estimates from a bare sentence id or page number.

The reading room already has `contents.json` and `timeline.json` loaded whenever a place is kept, so measuring progress there adds no network requests. Carrying `progress` inside `KeepPlace` also means offline place queuing (`packages/web/src/Places.ts`) and `StalePlace` ordering apply to it automatically without a separate command.

Computing progress on the server instead would require persisting total length data (timelines or per-section sentence counts, audio duration and page counts) from the press for every copy and joining it into reading state, which `Reading` and `Nightstand` do not hold.

Storing per-section `sentences` counts in `contents.json` keeps text-alone progress weighted by actual content rather than treating short front-matter sections and long chapters equally.

## What breaks if you change this

- Trying to compute `progress` on the server from `sentence`, `time` or `page` alone is not possible because the model does not store timelines, per-section sentence counts, audio durations or PDF page counts.
- Removing `Schema.withDecodingDefaultKey` on `progress` in `PlaceAt` or `Standing`, or on `sentences` in `Contents`, breaks decoding of existing Postgres events, view snapshots, `contents.json` files and browser-stored `prosody:places:<readerId>` entries ([ADR 0007](0007-stored-state-read-with-defaults.md)).
- Falling back to equal section weights when a section's `sentences` count is `0` would present an unmeasured estimate as exact progress, violating [ADR 0052](0052-the-interface-shows-what-it-is-sent.md).
- Changing the sequential `ps-1`, `ps-2`, ... span id scheme produced by `mark` (`packages/aligner/src/Sentences.ts`) breaks `ordinalOf` in `packages/web/src/Progress.ts`, which parses the trailing number of the span id to compute text-alone progress.
- Overwriting `Standing.progress` with `null` when a place arrives without a measurement would wipe the shelf's displayed progress whenever a device that cannot measure it keeps a place.
