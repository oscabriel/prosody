# Generated speech belongs to the reader

## Decision

The press can read a marked text aloud for one reader. The result belongs to that reader even when everyone shares the underlying EPUB. Each version pairs a seekable audio file with a timeline for the exact text revision. Keep the files and the job separate from the work's editions and from the alignment of a published audiobook.

Use the existing section paths and sentence identifiers. Count samples, including pauses, to locate each sentence in the audio. Publish the audio and timeline together after validation. Keep the text readable while the job runs and if it fails or is cancelled.

Require the active reader's authorization for progress, cancellation, playback and byte ranges. Keep offline speech in a reader-specific cache even when the text can use a shared cache. A kept version becomes available only after the timeline and all its audio pieces are present and the device has refreshed the text and checked that the version is current. When the room attaches a different voice, it refreshes the open text as well. A published audiobook takes precedence when the book reopens. The reader can still remove a previously generated voice.

## Why

Readers can ask for speech without changing what another reader sees on the shelf. A generated voice does not fulfil an audiobook want. If an audiobook arrives later, the press can align it as usual. The sentence identifies the same point across voices even when the recordings run at different speeds.

## What breaks if you change this

Writing generated audio into a shared copy exposes a private choice to other accounts and risks losing it on a remake. Estimating timings from sentence lengths makes highlighting drift. Combining a new timeline with old audio can send a seek to the wrong passage.
