---
title: Syncing a book
summary: What happens when Prosody aligns an EPUB with its audiobook, what the spot check verifies, and what each refusal message means.
section: Read and listen
order: 9
---

When a work has both an `.epub` and an `.m4b` under the same `<Author>/<Title>`, the press aligns them automatically. You do not have to wait for it: the book opens to read or listen within seconds, before the alignment starts.

## The sync pipeline

1. **Prepare the book.** The press writes a first reading copy with the text, the audio and the cover. From then on the book opens with a **Read** and **Listen** switch in the top bar, while the shelf still shows `Syncing…`.
2. **Decode and check the audio.** The press probes the `.m4b` with `ffprobe` and decodes it with `ffmpeg`.
3. **Listen once.** A speech model listens to the entire audiobook on the CPU. For a 21-hour book this takes roughly an hour on an 8-core CPU.
4. **Align sentences.** The aligner matches every sentence in the book's narrated sections to its timestamps in the audio, leaving unread sentences unplaced.
5. **Spot check.** A second speech model (Whisper) listens to up to 40 placed sentences between 3 and 15 seconds long, spread across the book, and compares what it hears against the text. Each clip passes if the words match with at least 80% likeness, and at least three in four checked sentences must pass.
6. **Publish the synced copy.** Once the spot check passes, the press writes the synced reading copy and the shelf marks the book `Synced`. If you have the book open, a small **Synced** notice offers **Switch**, which keeps your place and does not interrupt the audio.

Books are queued and aligned one at a time in the order they arrive. Preparing has its own queue, so a new book opens even while another is being aligned. Each alignment attempt has a six-hour deadline starting from when it is queued.

For the technical details of each stage, see [How the aligner works](/docs/how-the-aligner-works).

## What counts as synced

Prosody skips front and back matter that narrators do not read: covers, title pages, copyright pages, tables of contents, indexes, glossaries, bibliographies, colophons and notes sections. They are not marked as missing sentences.

Inside chapters, sentences that the narrator skipped (such as tables, code listings or figure captions) are left unaligned. They still display normally on the page, and they do not highlight while audio plays.

Expect a novel to place almost all of its sentences (97% to 99% in testing). A technical book places fewer because more of its text is never read aloud.

## When a sync is refused

Prosody refuses an alignment rather than showing a highlight that drifts from the voice. When a sync fails, the shelf marks the book `Not synced`, and you can still read it or listen to it with the **Read** and **Listen** switch. For admins, the book menu (**···**) has a **Not synced** section with the reason and **Align it again…**. If the press could not prepare the book either, the room shows an **Align it again** button with the reason under **Technical details**.

| Reason shown in the room | What it means |
|---|---|
| `its audio is <format>, which ffmpeg can't decode whole` | The audio uses a codec Prosody does not accept, such as xHE-AAC. Re-encode the file to AAC-LC and replace it. |
| `ffmpeg decoded <n> of its audio's <m> seconds` | The decoded length does not match the file's stated duration. The file is likely truncated or damaged. |
| `ffmpeg stopped decoding its audio (exit code <n>)` | `ffmpeg` exited with an error while decoding the file. |
| `its text could not be read: <reason>` | The EPUB could not be opened or parsed. |
| `no sentence was found in the audio` | None of the EPUB's sentences matched the recording (for example, mismatched books or an image-only EPUB). |
| `no sentence was long enough to check` | No aligned sentence fell within the 3 to 15 second range required for the spot check. |
| `the spot check heard the right words in only <n> of <m> sentences` | Fewer than three in four checked sentences matched. Common causes are an abridged audiobook or a different translation. |
| `the reading copy could not be written: the audio is <X> GB, and the archive holds 4` | The combined reading copy exceeds the 4 GB standard ZIP archive limit. |
| `the press did not answer within 6 hours` | The alignment timed out before finishing (queue wait time counts toward the 6-hour limit). |

## Re-aligning a book

Prosody saves the speech model's output in `PROSODY_COPIES` beside each reading copy (`heard-<bytes>.emissions`), so re-aligning an unchanged audio file skips listening and finishes in under a minute.

As an admin, you can re-align a pair from its reading room while online:

- **A synced book.** Open the book menu (**···**), expand **Synced**, click **Align it again…** and confirm. The book closes for a few seconds, then reopens to read or listen while the press aligns it.
- **A `Not synced` book.** Open the book menu (**···**), expand **Not synced**, click **Align it again…** and confirm.
- **A book with no reading copy, or one that predates the reading room format.** The room displays an **Align it again** button in place of the text.

If a re-alignment fails, the book stays `Not synced` until a later try succeeds. You can still read it or listen to it, but the text no longer follows the audio.

## Making a reading copy again

Single-edition books (text alone, audio alone or printed pages) also have a reading copy built by the press. You may want to make one again after a Prosody update, for example so an older text-only book gains per-section sentence counts and starts showing reading progress on the shelf, or so a copy built before cover support gains its cover.

As an admin while online, you can rebuild the reading copy for a single-edition book from its reading room:

- **An open book.** Open the book menu (**···**), expand **Reading copy**, click **Make it again…** and confirm. The current reading copy is removed while the press builds a new one. The book closes and reopens automatically once the press finishes.
- **A `Not copied` book, or one not made yet.** The room displays a **Make it now** button (with the failure reason under **Technical details** if a previous try failed).

If the try fails, the previous reading copy is gone and the book is marked `Not copied` until a later try succeeds.

## Audio format requirements

- **One `.m4b` per book in AAC-LC (or MP3).** Most DRM-free audiobook stores provide AAC-LC.
- **No xHE-AAC.** Files encoded in xHE-AAC are refused rather than partially decoded.
- **Multi-file MP3s must be combined.** Join chapter MP3s into a single AAC-LC `.m4b` before placing the book in `audiobooks/`.
