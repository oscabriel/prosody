# Remaking a reading copy empties the folder first

**Where:** `freshFolder` in `packages/press/src/ReadingCopies.ts` (called by `ReadingCopies.copy`)

## What is wrong

`ReadingCopies.copy` (for an edition alone) calls `freshFolder` at the start of a try. `freshFolder` deletes everything in `/copies/<work>` except saved `heard-*` files, then builds the new reading copy in place. `contents.json` is written last, in `finish`.

Pairs no longer do this: `prepare` and `make` build aside and move finished files in ([ADR 0059](../adr/0059-read-and-listen-while-syncing.md)).

## What it costs

From the moment a remake begins until `finish` writes `contents.json`, `GET /copies/<work>/contents.json` returns `404` (`serveCopy` in `packages/server/src/Copies.ts`) and `OpenCopy` in `packages/web/src/Copy.ts` treats the book as unmade. The book cannot be opened during that window, which is seconds for most text and longer for a large audiobook or a PDF with many pages. If the try fails partway through, the previous working reading copy has already been deleted.

## How to fix

Build the new reading copy in a staging folder inside `/copies/<work>`, as `prepare` does for a pair, and move its files in with `contents.json` last. Leave the existing folder untouched if the try fails.
