---
title: Where books come from
summary: DRM-free sources for ebooks and audiobooks that work with Prosody, and how to prepare matching editions.
section: Start here
order: 2
---

Prosody reads plain, copy-protection-free (DRM-free) files that you own:

- **Ebooks:** `.epub`
- **Audiobooks:** `.m4b` encoded in AAC-LC (one file per book)
- **PDFs:** `.pdf`

Prosody does not strip DRM and cannot open DRM-locked files. Books locked inside a proprietary app generally cannot be exported into your library.

## DRM-free audiobooks

| Source | Notes |
|---|---|
| [Libro.fm](https://libro.fm) | Sells DRM-free audiobooks downloadable as M4B or MP3, with purchases supporting a local bookshop of your choice. |
| [Downpour](https://www.downpour.com) | Sells DRM-free audiobooks as M4B or MP3. |
| [LibriVox](https://librivox.org) | Free public-domain audiobooks read by volunteers. |
| Your own CDs | Rip and combine into a single AAC-LC `.m4b`. |

## DRM-free ebooks

| Source | Notes |
|---|---|
| [Standard Ebooks](https://standardebooks.org) | Free, carefully typeset public-domain EPUBs. |
| [Project Gutenberg](https://www.gutenberg.org) | Free public-domain EPUBs. |
| [Kobo](https://www.kobo.com) | Offers selected titles without DRM (listed on each title's store page). |
| Direct from publishers | Several independent and technical publishers sell DRM-free EPUBs directly. |

## Choosing editions that pair well

For Prosody to sync a book, the EPUB and the audiobook must share the same text: unabridged, and the same translation for translated works. Check edition details before buying a second format.

To try Prosody with a free pair, the opening of *Moby-Dick* on the [front page](/) uses Project Gutenberg's public-domain text paired with Stewart Wills's LibriVox recording.

## Converting MP3 chapters to M4B

Prosody expects one `.m4b` file per audiobook. If you download an audiobook as a folder of MP3 tracks, join them into a single AAC-LC `.m4b` before placing it in `audiobooks/<Author>/<Title>/`.

For a folder of numbered `.mp3` files, `ffmpeg` can concatenate and encode them in one step:

```sh
printf "file '%s'\n" *.mp3 > tracks.txt
ffmpeg -f concat -safe 0 -i tracks.txt -c:a aac -b:a 64k -movflags +faststart book.m4b
```

If you want embedded chapter markers preserved or generated from filenames, use a dedicated audiobook joiner (such as `m4b-tool` or Tone) to produce an AAC-LC `.m4b`.

## Optional fetching from the desk

If you already run external services for fetching books, the desk can optionally be wired to them. That integration is disabled unless configured. See [`docs/acquiring`](https://github.com/oscabriel/prosody/tree/main/docs/acquiring) in the repository for setup details.
