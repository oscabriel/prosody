# Let a pair be read or listened to while it syncs

## Decision

- **Prepared before aligned:** `Pending` ([`packages/press/src/Pending.ts`](../../packages/press/src/Pending.ts)) puts each align request in a `preparing` queue first. `ReadingCopies.prepare` ([`packages/press/src/ReadingCopies.ts`](../../packages/press/src/ReadingCopies.ts)) marks the text, remuxes the audio, reads its chapters and extracts the cover, then publishes a copy whose `contents.json` says `synced: false`. Only then does the request join `waiting`, where `ReadingCopies.make` aligns it. A failed preparation is logged and the alignment still runs.
- **Built aside, moved in:** `prepare` builds in `.preparing` and `make` in `.aligning`, both inside the work's copy folder. Finished files are renamed into place (restoring the previous directory if a directory swap fails) and `contents.json` last of all, serialized per work via `inTurn`. A fresh prepared copy has no `timeline.json`; re-preparing a previously synced pair retains the old `timeline.json` on disk until alignment replaces it, and unsynced rooms ignore it. A failed alignment leaves the prepared copy intact.
- **A default for older copies:** `Contents.synced` ([`packages/domain/src/Reading/Copy.ts`](../../packages/domain/src/Reading/Copy.ts)) decodes as `true` when the key is missing ([ADR 0007](0007-stored-state-read-with-defaults.md)).
- **One room, two sides:** the room opens an unsynced pair as text alone or audio alone, chosen with **Read | Listen** in the top bar. `activeKindOf` ([`packages/web/src/Copy.ts`](../../packages/web/src/Copy.ts)) turns the copy and `room.unsyncedMode` into the kind every view, key and command works from. `timeline.json` is never requested for an unsynced pair.
- **The place chooses the side:** a kept sentence opens **Read** and a kept time opens **Listen**. Moving between them keeps both spots for as long as the room is open, and leaving audio that is playing pauses it and keeps its time.
- **The reader chooses when to switch:** when the shelf says `synced`, the open room shows **Synced · Switch** and changes nothing else. Switching reads the new copy into the same room. Audio that was playing keeps playing, and the text moves to the sentence being spoken.
- **Not kept offline until synced:** `keepingOf` ([`packages/web/src/Moves.ts`](../../packages/web/src/Moves.ts)) offers no copy for the device, and `keepText` ([`packages/web/src/DeviceCopies.ts`](../../packages/web/src/DeviceCopies.ts)) refuses an unsynced pair before it writes to the cache.

## Why

- Alignment of a long audiobook takes about an hour, and a queue of them much longer. Marking the text and copying the audio takes seconds, and is all that reading or listening needs.
- The audio and the text are good editions on their own when the alignment is refused, so a refusal should cost only the syncing.
- Preparing has its own queue because the aligner uses every physical core for a long time, and a new book should not wait behind it.
- Without a timeline nothing relates a time to a sentence, so the room shows one side at a time instead of guessing where the other one is.
- Replacing the copy under someone who is reading would move their page, so the switch waits for them.

## What breaks if you change this

- Adding a field to `Contents` without a decoding default makes every copy already on disk unreadable.
- Reading a pair's kind from `kindOf` in the room, where `activeKindOf` is needed, shows the text controls while the reader listens.
- Publishing `contents.json` before the files it names lets a room open a copy that is half there.
- Emptying the copy folder in `prepare` or `make` closes the book for everyone who has it open, and loses the saved `heard-*.emissions`.
- Keeping a place when the text first shows a page after **Listen** replaces the kept time with the first sentence of the book (`onlyStands` in [`packages/web/src/Rooms.ts`](../../packages/web/src/Rooms.ts)).
