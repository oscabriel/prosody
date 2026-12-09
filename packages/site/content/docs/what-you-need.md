---
title: What you need
summary: The host hardware, supporting software, build tools and book formats required to run Prosody.
section: Start here
order: 3
---

Prosody runs on a single Linux machine with no GPU. Alignment runs on the CPU, and the rest of the stack is light enough to share the host with other services.

## The host

| Requirement | Why it is needed |
|---|---|
| Linux with Docker (swarm mode) | Prosody runs Postgres, the web server, its background worker (called the press), and a Caddy relay container as Docker swarm services. A single-node swarm on one machine is enough. |
| Multi-core CPU | The speech model runs on the CPU using one thread per physical core by default (configurable with `PROSODY_ALIGNER_THREADS`). More cores shorten the initial listen; no GPU is used. |
| Local disk for reading copies | The press builds reading copies (marked text, audio, covers and timelines) in a local folder separate from your library. Each synced book takes roughly twice the size of its audiobook plus the saved speech-model output. |
| About 3.2 GB for the press image | The press container image (3.15 GB) bundles `ffmpeg`, `poppler` and both speech models, downloaded once during the first build. |

## Syncing speed

Listening to an audiobook is the slow step, and it happens only once per audio file. On an 8-core CPU-only Linux host, Prosody listened across five real books (72 hours of audio in total) at 13× to 23× real time (19× overall): roughly 30 minutes for a 10-hour book, and about an hour for a 21-hour book.

Once listening finishes, aligning the text, building the reading copy and running the Whisper [spot check](/docs/syncing-a-book) takes under 35 seconds. Because Prosody saves the speech model's output beside the reading copy, re-aligning the same audio skips listening altogether. See [Measuring the aligner](/blog/measuring-the-aligner) for the full per-book timings.

## Networking and sign-in

| Requirement | Why it is needed |
|---|---|
| Caddy on the host | Caddy terminates TLS and proxies traffic to Prosody's relay locally on `127.0.0.1` (loopback). |
| A domain name for the app | For example `prosody.example.com`, reachable on your network or tailnet, with a TLS certificate Caddy can serve. |
| OpenID Connect provider (optional) | Any OIDC provider supporting Authorization Code + PKCE (such as Pocket ID) works for single sign-on. Without one, built-in local accounts and invite links work on their own. |

## Tools for installing and updating

Run these on the host where you deploy:

| Tool | Version and notes |
|---|---|
| Node.js | 26.11.0 or newer |
| pnpm | 12 (`corepack enable` activates the pinned version) |
| Bun | Required by Alchemy, Prosody's deployment tool |

## Your book files

- **Ebooks:** DRM-free `.epub` files.
- **Audiobooks:** DRM-free `.m4b` files encoded in AAC-LC (or MP3), one file per book.
- **PDFs:** Plain `.pdf` files, displayed one page at a time.

See [Where books come from](/docs/where-books-come-from) for DRM-free sources, and [Add books](/docs/adding-books) for the folder layout.
