---
title: What Prosody is
summary: A self-hosted app for your own ebooks, audiobooks and PDFs that syncs audio to text sentence by sentence.
section: Start here
order: 1
---

Prosody turns folders of books you already own into a reading app on your own machine. Open it on a laptop or phone and your shelf, audio player and reading place follow you between devices.

When a book has both an EPUB and an audiobook, Prosody aligns them on your machine. A speech model listens to the recording once and matches each sentence of the text to the moment it is spoken. The room turns pages or scrolls to follow the audio. You can pause and look around without losing your listening place. Tap or click a sentence to start listening there.

## What Prosody handles

- **Synced books.** Read and listen together. The spoken sentence highlights with a mark in the margin, and the room turns pages (or scrolls) to keep up.
- **Single editions.** An EPUB alone opens to read, an audiobook alone plays chapter by chapter, and a PDF opens one page at a time.
- **One place per book.** Your place (a sentence, a timestamp or a page number) is stored on your host and stays in sync across your devices.
- **Phone and offline reading.** Install the web app to your home screen, control playback from the lock screen, save full books on a device and read without a network.
- **Accounts and single sign-on.** Every reader shares the library while keeping their own places and currently reading list (called the nightstand). Sign in with single sign-on via OpenID Connect (such as Pocket ID) or built-in local accounts and admin invite links.

## What Prosody is not

- **Not a hosted service.** There is no cloud account or App Store download. You run Prosody on your own Linux machine, and your files, audio and reading history stay there.
- **Not a store or DRM tool.** Prosody only reads plain files without copy protection (DRM). See [Where books come from](/docs/where-books-come-from) for stores and archives that distribute DRM-free books.

## Getting started

1. Check how to get compatible files in [Where books come from](/docs/where-books-come-from).
2. Confirm your host hardware and tools in [What you need](/docs/what-you-need).
3. Deploy the stack with [Install Prosody](/docs/installing).
4. Put Caddy in front and configure sign-in with [Configure Caddy and sign-in](/docs/signing-in).
5. Point Prosody at your library in [Add books](/docs/adding-books).

If anything in these docs disagrees with the app, [open an issue on GitHub](https://github.com/oscabriel/prosody/issues).
