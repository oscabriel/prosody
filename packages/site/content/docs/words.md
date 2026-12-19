---
title: Glossary
summary: Definitions for the terms Prosody uses across the app and documentation.
section: Deep dive
order: 13
---

Prosody uses a small, consistent vocabulary throughout the app and these docs. The full developer glossary lives in [`GLOSSARY.md`](https://github.com/oscabriel/prosody/blob/main/GLOSSARY.md) in the repository.

## Library and editions

| Term | Meaning |
|---|---|
| Work | One book as Prosody knows it, regardless of how many editions you have. |
| Edition | One file of a work: its text (`.epub`), its audio (`.m4b`) or its pages (`.pdf`). |
| Text | The `.epub` edition of a work, read sentence by sentence. |
| Audio | The `.m4b` audiobook edition of a work. |
| Pages | The `.pdf` edition of a work, displayed one page at a time. |
| Pair | A work that has both text and audio. Only a pair is synced. |
| Edition alone | The single edition used when a work is not a pair: text first, otherwise pages, otherwise audio. |
| Library | Your book folders on the host (`ebooks/` and `audiobooks/`, by author and title). |
| Shelfmark | A work's `<Author>/<Title>` folder path in the library. |
| Shelf | Your library books and personal imports. |

## Personal imports

| Term | Meaning |
|---|---|
| Personal import | An article, note, post or document that only you can open. |
| Article snapshot | A copy of the article and its available images, saved as they appeared at preview time. |
| Generated narration | An English voice that the host makes for your account from a personal import or an EPUB without an audiobook. |

## Syncing and the press

| Term | Meaning |
|---|---|
| Press | The background service that touches book files: it scans the library, aligns pairs and builds reading copies. |
| Walk | One pass by the press over the entire library to discover works and editions. |
| Synced | A pair whose narrated sentences have been aligned to its audio and passed the spot check. |
| Spot check | Re-listening to a spread of aligned sentences with a second speech model (Whisper) to confirm the right words are there. |
| Reading copy | The files the press builds for the reading room: marked text, audio, rendered PDF pages, timeline and cover, stored in `PROSODY_COPIES`. |

## Reading and wanting

| Term | Meaning |
|---|---|
| Reading room | The screen where you read or listen to a single work. |
| Place | Where a reader is in a work: a sentence, an audio timestamp or a page number. One per reader per work across all of their devices. |
| Listening place | The sentence and exact time where you paused. Looking through a book leaves this place alone. |
| Progress | How far through a work a reader's place is, shown on the shelf as a percentage read. |
| Nightstand | The works a reader is currently reading, shown newest first at the top of the shelf. |
| Set aside | Taking a work off the nightstand without finishing it. Your place is kept and reopening it puts it back. |
| Kept copy | A reading copy stored whole in a device's browser cache for offline use. |
| Book menu | The **···** panel in a reading room: finishing, setting aside, keeping on the device and (for admins) realigning or remaking a reading copy. |
| Sleep timer | A scheduled pause for playback, either after a set number of minutes or at the end of the chapter. |
| Appearance | Device-local display settings: reading layout (`Pages` or `Scroll`), theme (`Auto`, `Paper`, `Sepia` or `Ink`), font (`Serif` or `Sans`), text alignment, text size, line spacing, column width, focus dimming and PDF page display. Not shared across devices. |
| Reader | A person with an account in Prosody. Readers share library books. Each reader has their own imports, places and nightstand. |
| Device | The editable name of a signed-in browser or app session, shown on your nightstand and reading places. |
| Desk | The admin-only screen where books you want are listed and followed to the shelf. |
| Author page | The admin-only screen that lists one author's books by series, with buttons to add them to your wants. |
| Author watch | A request to be shown an author's new books. Prosody checks for them once a day. |
| New release | A book by a watched author that the catalogue listed after the watch began, shown on the desk until you dismiss it or find offers for it. |
| Want | A book on the desk list. |
