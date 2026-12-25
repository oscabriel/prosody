# Store kept copies in per-work caches, fetch audio in 8 MiB pieces, and write kept.json last

## Decision

`"Keep on this device"` (`packages/web/src/DeviceCopies.ts`, `packages/web/src/OnDevice.ts`) stores each work in its own Cache Storage bucket (`copy-<work>`):

1. Writes `/copies/<work>/keeping.json` first and deletes it after `kept.json` is stored. If the app closes before that, `unfinishedCopyFor` finds the marker at the next launch and the hub carries on. **Stop** and any `CopyFailed` delete the marker, so the download does not resume by itself. Interruptions, including five drops in a row, leave it in place.
2. Caches `contents.json`, `timeline.json`, `cover.jpg`, text sections and their referenced images, and PDF pictures (skipping already-cached items).
3. For copies with audio, probes total size with `Range: bytes=0-0` and fetches the audio in 8 MiB pieces (`PIECE = 8 * 1024 * 1024`) under `<audioUrl>?piece=<index>`, skipping pieces already cached. Because Cache Storage rejects `206` responses, each piece is stored as a `200` `Response` carrying the original headers (`content-range`, `content-type`, etc.).
4. Writes `/copies/<work>/kept.json` last with `{ title, author, bytes }`: the probed audio size for audio copies, or the sum of cached blob sizes (`keptSize`) for non-audio copies. `savedCopies` treats a cache as complete only when `kept.json` exists and decodes cleanly.

A lost connection is not a failure. [`Transfer.ts`](../../packages/web/src/Transfer.ts) tries each request three times and treats network errors, timeouts and `408`, `429`, `500`, `502`, `503` and `504` answers as `Interrupted`. The hub then marks itself offline, waits for the host to answer and starts the download again from the pieces it has. Five drops in a row without a new piece end it with a reason. Any other unexpected status ends it at once.

Before reusing pieces, `keepAudio` checks each cached piece's path, `etag` and recorded audio length against the host's current audio, and deletes any that differ. It then checks that the browser has room for what is left. The download runs whether or not the browser grants persistent storage, and the book menu says when the browser may clear the copy.

[`KeptSpeech.ts`](../../packages/web/src/KeptSpeech.ts) applies the same rule separately for [generated speech](0066-generated-speech-belongs-to-the-reader.md). Each reader, work and version has a distinct cache. Before publishing, refresh the text directly from the host and recheck the voice version. The ready status is the last write, so a partial replacement cannot mix new audio with an older timeline.

## Why

- Splitting large audiobooks into 8 MiB pieces keeps memory bounded and lets interrupted downloads resume without re-fetching earlier pieces.
- Wrapping each `206` piece in a `200` `Response` works around the Cache API's rejection of `206 Partial Content` while preserving `content-range` (needed by `Worker.ts` to know total audio length).
- Writing `kept.json` last guarantees a half-downloaded copy is never mistaken for a complete kept copy.
- A phone loses its connection often and closes web apps in the background. Resuming without being asked is the difference between a book that is there on the plane and one that is not.
- Checking old pieces against the current audio stops a remade book from playing half of each recording.
- Measuring non-audio copies by summing cached blob sizes avoids relying on `content-length`, which compressed HTTP responses omit.

## What breaks if you change this

- Calling `cache.put(key, response)` directly with a `206` fetch response throws a `TypeError` in the browser Cache API.
- Writing `kept.json` before all pieces finish causes `savedCopies` and `room.isKeptHere` to treat an incomplete cache as ready offline, leading to audio playback errors.
- Deleting `keeping.json` before `kept.json` is stored stops the download from resuming on the next launch if the app closes in between.
- Dropping the `content-range` header when storing a piece makes the next resume discard it, and for piece 0 breaks `Worker.ts`'s `keptAudio`, which reads total file size from piece 0's `content-range` header.
- Changing `PIECE` invalidates any in-progress or already-kept audio caches on existing devices.
