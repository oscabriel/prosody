# Three stored names differ from the glossary

**Where:** `packages/domain/src/Narration/Narration.aggregate.ts`, `packages/domain/src/Reading/Copy.aggregate.ts`, `packages/domain/src/Narration/RecordAlignment.command.ts`, `packages/domain/src/Acquisition/Wanted.view.ts`, `packages/server/src/Http.ts`, and the press files that read or write them (`packages/press/src/Press.ts`, `packages/press/src/Pending.ts`, `packages/press/src/ReadingCopies.ts`)

## What is wrong

Three concepts in `GLOSSARY.md` use different identifiers in persisted domain state, wire schemas or on-disk request files:

- **Try** is stored as `attempt` on `Narration` and `Copy` aggregate state, on `AlignmentStarted` and `CopyStarted`, on `AlignRequest` and `CopyRequest`, on the commands that report or expire tries (`RecordAlignment`, `RecordAlignmentFailed`, `ExpireAlignment`, `RecordCopy`, `RecordCopyFailed`), and in pending copy filenames (`<work>.<attempt>.copy.json` in `Pending.ts`). Because `try` is a JavaScript reserved keyword, it cannot be used directly as a variable or destructured identifier.
- **Desk** is backed by a view named `Wanted` (`Domain.View("Wanted", ...)`), which is also its HTTP endpoint name (`Wanted.get` in `packages/server/src/Http.ts`), its `ReaderApi` view name, and its persisted view identity.
- **Heard** refers in `GLOSSARY.md` to the acoustic model's cached emissions file (`heard-<size>.emissions`), whereas `heard` on `RecordAlignment` and `NarrationAligned` (and on `Aligned` in `ReadingCopies.ts` and `Heard` in `packages/aligner/src/SpotCheck.ts`) is the integer count of spot-checked sentences whose words matched.

All three names appear in persisted events, view storage or wire payloads, so they cannot be renamed in place without compatibility handling. In contrast, the web client's unpersisted `Heard` type for aligned timeline entries was safe to rename and is now `Aligned` (`packages/web/src/Timeline.ts`).

## What it costs

Readers of the codebase have to keep a small mental translation between the glossary and the code: `attempt` means try, `Wanted` is the desk's view, and `heard` on alignment events is the spot-check match count rather than the emissions cache. Runtime behaviour is unaffected.

## How to fix

Renaming a persisted event field requires preserving the wire key via `Schema.encodeKeys` so historical events still decode ([ADR 0007](../adr/0007-stored-state-read-with-defaults.md)), and renaming the `Wanted` view would orphan its stored snapshot because `keyOf` views cannot currently be backfilled ([issue 0004](0004-views-cannot-be-rebuilt.md)). All three stored names are cross-referenced in `GLOSSARY.md` (**Try** notes `attempt`, **Desk** notes `Wanted` and **Spot check** notes `heard`). If the TypeScript mismatch on `heard` still causes confusion, rename the field in TypeScript on `RecordAlignment` and `NarrationAligned` while keeping `"heard"` as the encoded key via `Schema.encodeKeys`, and leave `attempt` and `Wanted` unchanged.
