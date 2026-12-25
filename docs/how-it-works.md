# How Prosody works

What the source does not show about each part: why it is built this way, and what breaks when it changes. Jump to the section for the part you are editing; each stands on its own.

Terms follow [`GLOSSARY.md`](../GLOSSARY.md). For host setup and assumptions, see [`hosting.md`](hosting.md). For fetching books at the desk, see [`acquiring/`](acquiring/README.md). Single decisions live in [`adr/`](adr/) and known hacks in [`issues/`](issues/).

## Deploying

Prosody deploys to a Docker Swarm host with `pnpm run deploy --yes` (preview changes with `pnpm run plan`). Swarm mode must be enabled, and Alchemy must run under Bun (`bunx --bun alchemy`); this stack does not load under Node.

### Web build and `PageImage`

`pnpm run deploy` and `pnpm run plan` build `packages/web` first. Running plain `alchemy deploy` skips that step, leaving the Api serving stale files.

`PageImage` ([`packages/server/src/Page.ts`](../packages/server/src/Page.ts)) builds [`packages/web/Dockerfile`](../packages/web/Dockerfile) and tags it with a hash of `packages/web/dist` and the Dockerfile so changes to either redeploy the Api ([ADR 0019](adr/0019-redeploy-by-fingerprint.md)). The Api serves:

| Path | File served | `cache-control` |
|---|---|---|
| `/`, `/read/<work>`, `/desk`, `/desk/author`, `/desk/author/<id>`, `/account`, `/login`, `/setup`, `/invite/<token>` | `/page/index.html` | `no-cache` |
| `/assets/<file>` | Hashed build assets | `public, max-age=31536000, immutable` ([ADR 0034](adr/0034-built-files-kept-a-year.md)) |
| `/worker.js`, `/manifest.webmanifest`, top-level `.png` icons | File from `/page/` | `no-cache` |

For local UI work, `pnpm --filter @prosody/web dev` binds `127.0.0.1:3022`. The dev server proxies `/api`, `/auth`, `/copies` and `/catalogue` to the relay, with each entry written as `{ target: api }` rather than a bare string: Vite sets `changeOrigin: true` for string targets and rewrites the `Host` header, causing `isCrossSite` ([`packages/server/src/Session.ts`](../packages/server/src/Session.ts)) to reject requests carrying an `Origin` header (such as sign-in, writes and WebSocket upgrades) because `Origin` and `Host` no longer match.

### Alchemy lifecycle traps

Four behaviours of Alchemy 2.0.0-beta.88 shape how services are written here:

- **Plan runs service setup on the host.** Anything that touches container files, mounts or background loops must go inside `host.run` (`ServerHost` in [`packages/press/src/Press.ts`](../packages/press/src/Press.ts)), not in the top-level service setup ([ADR 0018](adr/0018-host-facts-are-settings.md)).
- **Containers re-run their settings effect at startup without `.env` or source.** Inside a running container, a required host setting with no default reads as `""` ([`packages/server/src/Host.ts`](../packages/server/src/Host.ts), [issue 0013](issues/0013-host-setting-empty-in-container.md)), and `fingerprintOf` reads as `"none"` ([`packages/server/src/Source.ts`](../packages/server/src/Source.ts)).
- **Code-only changes can be missed.** When a service's settings depend on other resources, Alchemy 2.0.0-beta.88 does not redeploy it on a code-only change. Both Api and Press pass `PROSODY_SOURCE` (from `sourceFingerprint` in [`packages/server/src/Source.ts`](../packages/server/src/Source.ts)) in their environment; any new service needs the same ([ADR 0019](adr/0019-redeploy-by-fingerprint.md), [issue 0003](issues/0003-source-fingerprint-workaround.md)). Both also set `runtime: "bun"` because `Docker.Service` defaults to Node 26.
- **`Config` binds to whatever resource is being built.** The Api builds the model's Layer, while the runner rebuilds it at run time from its own environment. So `Runners` in [`packages/server/src/ProsodyLive.ts`](../packages/server/src/ProsodyLive.ts) reads the desk's fetching settings where the pool is declared, giving them to the runner alone and never to the Api. The press reads the settings it needs for its watch in [`packages/press/src/Press.ts`](../packages/press/src/Press.ts). `HARDCOVER_API_KEY` goes to the Api, which serves `/catalogue/*`, and to the press, which checks watched authors. The runner never gets it. Any new setting a runner policy needs must be read in `Runners` the same way, or the runner fails on startup (check with `docker service inspect`).

### Stop-first replacement and Bun connections

Swarm replaces services stop-first. For a few seconds during a deploy, `prosody-api` has no running task, and calls to `http://prosody-api:3000` can resolve to the calling container itself. Bun's HTTP client would reuse that keep-alive connection long after the Api returns, so the press sets `keepalive: false` on every call to the model (`freshConnections` in [`packages/press/src/Press.ts`](../packages/press/src/Press.ts), [ADR 0020](adr/0020-press-reconnects-and-repeats.md)). Give any new Bun-to-service client the same option.

Because the press can start a walk while the Api is mid-replacement, the first walk after a deploy is often refused with `RpcClientError`; the next walk, five minutes later, goes through.

## Signing in

Prosody identifies each reader by an account and a database-backed session ([ADR 0053](adr/0053-readers-sessions-and-single-sign-on.md)). OpenID Connect (Authorization Code + PKCE) is supported as a first-class sign-in method alongside built-in local accounts (first-run setup, `scrypt` passwords and admin invite links).

### Request flow and trust boundaries

1. The host's Caddy terminates TLS and proxies straight to the loopback `Relay`, which trusts `private_ranges` so `X-Forwarded-Proto` and `X-Forwarded-For` reach `Api` ([ADR 0016](adr/0016-relay-is-the-one-door.md)).
2. `Api` ([`packages/server/src/Api.ts`](../packages/server/src/Api.ts)) rejects any non-`GET`/`HEAD` request carrying `early-data: 1` with `425` (`Too early`) before routing.
3. `/auth/*` ([`packages/server/src/AuthRoutes.ts`](../packages/server/src/AuthRoutes.ts)) handles sign-in (`GET /auth/me`, `POST /auth/setup`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/oidc/start`, `GET /auth/oidc/callback`, `POST /auth/oidc/exchange`), per-reader device sessions (`GET /auth/sessions`, `PATCH /auth/session`, `DELETE /auth/sessions/:id`), invite registration (`GET /auth/invites/:token`, `POST /auth/register`) and admin management (`POST`/`GET`/`DELETE /auth/invites`, `GET`/`PATCH`/`DELETE /auth/users`). Native clients pass `mode=bearer&challenge=<S256>` to `/auth/oidc/start`, receive a short-lived single-use code at `prosody://auth/callback?code=<code>`, and trade `{ code, verifier }` at `POST /auth/oidc/exchange` for a bearer token ([ADR 0056](adr/0056-native-clients-use-http-sse-and-pkce-handoff.md)).
4. Account and session data live in `prosody_users`, `prosody_sessions`, `prosody_invites`, `prosody_oidc_states` and `prosody_oidc_codes`. Pending removals live in `prosody_reader_cleanups` inside the cluster's Postgres database (`AuthStore` in [`packages/server/src/AuthStore.ts`](../packages/server/src/AuthStore.ts)). `AuthDatabase` connects lazily on first use so `pnpm run plan` on the host never tries to reach Postgres. Only SHA-256 hashes of opaque 32-byte tokens and OIDC handoff codes are stored, with a 90-day sliding expiry on sessions and a 2-minute expiry on handoff codes.
5. `Sessions.authenticate` ([`packages/server/src/Session.ts`](../packages/server/src/Session.ts)) accepts either `Authorization: Bearer <token>` or the `prosody_session` cookie (`HttpOnly; SameSite=Lax`, marked `Secure` over HTTPS). Cookie requests fail closed when `isCrossSite(headers)` is true ([ADR 0015](adr/0015-other-sites-pages-refused.md)).
6. `SessionLive` refuses unauthenticated `/api` and plain HTTP (`ReaderHttp` in [`packages/server/src/Http.ts`](../packages/server/src/Http.ts), exposing commands, `.get`, `.watch` SSE streams and `/openapi.json`) calls with `SignedOut` (`401`) and provides `Actor` (`{ reader, role, device }`) to commands and view validators. `/copies/` accepts `GET` and `HEAD`, carries weak `ETag` and `Last-Modified` headers with `If-None-Match` (`304`), and returns `401` (`Signed out`) when unauthenticated or `503` if the auth store is unreachable.
7. `/imports/upload`, `/imports/pdf`, `/imports/article`, `/imports/meta` and `/private/<work>/<file>` ([`packages/server/src/ImportRoutes.ts`](../packages/server/src/ImportRoutes.ts), [ADR 0063](adr/0063-personal-imports-stay-private.md)) serve personal imports strictly to their owner. `Api` authenticates the session before reading upload bytes, forwards bounded payloads to the internal press, serves private reading-copy files with `cache-control: private, no-cache` only after verifying live ownership on `PersonalImport`, and returns `404` for unknown or other readers' works (including admins).
8. `/catalogue/search?q=` ([`packages/server/src/CatalogueRoutes.ts`](../packages/server/src/CatalogueRoutes.ts)) searches outside book catalogues for the desk. `/catalogue/authors/<id>` and `/catalogue/authors/resolve?name=` return one author and their books for the author page, or `404` when no catalogue knows them. All three accept only `GET` from an admin, answer `401` when signed out and `403` for a reader, and return `502` when no catalogue answered. Nothing they find is stored in the model ([ADR 0060](adr/0060-catalogue-search-and-release-hygiene.md), [ADR 0061](adr/0061-author-pages-from-one-source.md)).
9. [`SpeechRoutes`](../packages/server/src/SpeechRoutes.ts) authenticates each request under `/speech/<work>`. GET checks progress, POST requests narration and DELETE cancels the job or removes its output. A versioned GET or HEAD serves `timeline.json` or `voice.m4a` only if the press confirms that version belongs to the signed-in reader and is ready. While the press is still making that version, a versioned GET or HEAD also serves `plan.json` and the finished passages (`<n>.m4a` and `<n>.json`). For personal imports the API also verifies that the reader still owns the text.
10. Every guarded command and view enforces `asAdmin` or `asReader` in `packages/domain` before any state check or no-op, returning `Forbidden` (`403`). Even admins cannot read or write another reader's `Reading`, `Place`, `Nightstand`, `PersonalImport` or `Imports`.

Keep two boundaries intact:

- **`/press` is internal only.** The Api rejects any `/press` request carrying `x-forwarded-for` with `404` ([`packages/server/src/Api.ts`](../packages/server/src/Api.ts)), blocking everything that comes through the relay.
- **Keep `USER nobody` and `/health`.** The Api runs as `USER nobody` ([`packages/web/Dockerfile`](../packages/web/Dockerfile), [ADR 0017](adr/0017-api-runs-as-nobody.md)). Its Docker Swarm healthcheck probes `GET /health` (which does not touch Postgres) so a transient database blip does not put Swarm in a restart loop.

### In the browser

- **`/auth/*` links cancel their own click.** The web app's router treats every link whose path its routes parse as an in-app move, and the catch-all `NotFound` route parses every path, so a plain link to `/auth/oidc/start` would never reach the server. The single sign-on button therefore handles its own click with `preventDefault` (which the router respects) and loads the page through `HardNavigation` ([`packages/web/src/HardNavigation.ts`](../packages/web/src/HardNavigation.ts), `ClickedSso` in [`packages/web/src/AuthUpdate.ts`](../packages/web/src/AuthUpdate.ts)). Any new link under `/auth/` needs the same handler ([ADR 0055](adr/0055-the-interface-runs-on-effect-ui.md)).
- **Full page loads go through `HardNavigation`.** Signing in, first-run setup, registering and signing out end with a full page load (`SignIn`, `SetUp`, `Register` and `SignOut` in [`packages/web/src/AuthCommands.ts`](../packages/web/src/AuthCommands.ts)), so the app starts again under the new session. Tests replace `HardNavigation` with a stub.
- **Two command-id lanes.** Every domain command carries a `commandId` of the form `<uuid>:<n>` (`next` in [`packages/web/src/Prosody.ts`](../packages/web/src/Prosody.ts)), which the server treats only as an idempotency key. The hub's lane is seeded with the page's session id and numbers only `KeepPlace`, so the id can be saved with the place before it is sent (`keepIn` in [`packages/web/src/Places.ts`](../packages/web/src/Places.ts)). The ledger lane (`CommandLedger` in `Prosody.ts`) is seeded with a second random UUID and numbers every other domain command. The two lanes cannot collide because their UUIDs differ.

## The model

`packages/domain` imports only `effect` and `@alchemy.run/domain`, enforced by the linter ([ADR 0001](adr/0001-model-knows-nothing-of-its-host.md)).

### Policies only see new events

Policies react to events emitted after they are deployed; they never replay history. Any rule that must also apply to existing books needs a live trigger. That is why the press re-reports every work, edition, pair and edition alone on every five-minute walk: commands like `PairEditions` and `CopyEdition` emit nothing when nothing has changed, and emit fresh events when a new rule needs them ([ADR 0006](adr/0006-press-reports-facts-every-walk.md)).

### Views and the `keyOf` backfill bug

On Alchemy 2.0.0-beta.88's Effect Cluster host:

- **Single-aggregate views** keyed directly by their aggregate (like `Place`, keyed by `Reading`) rebuild in place when their `version` is bumped.
- **Multi-instance views routed through `keyOf`** (`Shelf`, `Nightstand`, `Wanted`) cannot be backfilled. Their directory listing sends `after` as `null` instead of `undefined`, which matches no rows, so a new or version-bumped `keyOf` view starts empty ([issue 0004](issues/0004-views-cannot-be-rebuilt.md)). `Nightstand` started empty when added and fills as books are opened.
- Adding a new source aggregate to an existing `keyOf` view without bumping `version` works on this host (live events route to the view), provided all events from that new source are newer than the change. `Shelf` gained `Copy` this way, and `Wanted` gained `Grab` and `AuthorWatch`. A new field in the view's state needs a decoding default, as `watches` has, because stored snapshots lack it.

### Schema evolution without migrations

Event history, stored aggregate/view state and `contents.json` files on disk are never migrated ([ADR 0007](adr/0007-stored-state-read-with-defaults.md)). When adding a field to stored state, give it a `Schema.withDecodingDefaultKey(...)` default, and never rename a stored key without `Schema.encodeKeys(...)`.

## The press

The press ([`packages/press`](../packages/press)) is the only service that touches book files, and it only ever adds copied files to the library ([ADR 0002](adr/0002-press-only-adds-to-the-library.md)).

### Base image and user

The press runs from [`packages/press/image/Dockerfile`](../packages/press/image/Dockerfile) as the UID in `PROSODY_UID` (default `1000`), which must own the library and copies folders on the host. The image bundles `ffmpeg`, `poppler-utils`, `espeak-ng`, `@huggingface/transformers` and `onnxruntime-node`. It holds pinned revisions of Parakeet, Whisper and Kokoro in `/models` so alignment and narration run offline ([ADR 0024](adr/0024-press-image-holds-its-models.md)). `@huggingface/transformers` is kept external in the service bundle (`Press.ts`) because it loads native libraries installed in `/app`.

Because the image is slow to build, its tag is bumped by hand via `IMAGE` in [`packages/press/src/Press.ts`](../packages/press/src/Press.ts). Bump `IMAGE` whenever the Dockerfile or any model changes, or the press keeps running the old image ([ADR 0019](adr/0019-redeploy-by-fingerprint.md)). A UID other than `1000` gets its own tag (`<IMAGE>-uid<uid>`).

### The walk, claims and titles

The library has two halves (`HALVES` in [`packages/press/src/Stacks.ts`](../packages/press/src/Stacks.ts)):

- `<PROSODY_LIBRARY>/ebooks/<Author>/<Title>/` (`.epub`, `.pdf`)
- `<PROSODY_LIBRARY>/audiobooks/<Author>/<Title>/` (`.m4b`)

On each walk, the press derives a deterministic `WorkId` (`w-` plus 12 hex characters of `sha256(shelfmark.normalize("NFC"))`) and sends `ClaimShelfmark`. The first work to claim a shelfmark owns it ([ADR 0004](adr/0004-first-claim-holds-a-folder.md)), so a folder shelved for a wanted book keeps the wanted work's id. When the walk first finds a wanted work that was catalogued without a shelfmark, `CatalogueWork` records it again with its shelfmark so it appears on the shelf.

`CorrectTitle` can change a wanted work's title and author until it is shelved (`OnTheShelf` after), because its folder is named from them. For older works stored before `Work` kept titles, `Shelving` ([`packages/domain/src/Library/Shelving.policy.ts`](../packages/domain/src/Library/Shelving.policy.ts)) falls back to asking `Metadata` with the want's title and author to name the folder.

The library may be a network share that hangs or appears empty; the walk skips unreadable folders rather than failing, and shelving checks both mounts answer within 8 seconds and that the library has both halves before copying ([ADR 0023](adr/0023-library-may-drop.md)).

### The on-disk queue (`.pending`)

[PressRuntime](../packages/press/src/PressRuntime.ts) builds the press services in the container’s scope. The handlers and queue workers use the same services after registration returns. Providing the layer only around registration closes the locks for reading copies and personal imports before the workers run.

Requests from the model are written to `/copies/.pending` and removed only after the press sends its answer ([`packages/press/src/Pending.ts`](../packages/press/src/Pending.ts), [ADR 0021](adr/0021-press-queue-on-disk.md)):

| Filename | Queue | Purpose |
|---|---|---|
| `<work>.<attempt>.json` | `preparing` (1 at a time), then `waiting` (1 at a time) | Prepare a pair, then align it |
| `<work>.<attempt>.copy.json` | `waiting` (1 at a time) | Copy an edition alone |
| `<grab>.shelve.json` | `shelving` (separate line) | Shelve a fetched book |
| `<reader>_<work>.<attempt>.import.json` | `importing` (separate line) | Prepare a personal import |
| `<reader>_<work>.reclaim.json` | `importing` (separate line) | Reclaim a removed personal import |

Shelving runs in its own queue so it never waits behind a long alignment, and so does preparing. On restart, `.pending` files are resumed in numeric filename order, so `<work>.<attempt>.copy.json` runs before `<work>.<attempt>.json` (which replaces it), and any legacy `<work>.json` file is migrated on load. `done` removes the file and clears its deduplication key so later attempts run cleanly. Both alignment answers (`RecordAlignment`, `RecordAlignmentFailed`) and copy answers are retried with `persistently` so they survive an Api deploy.

### Generating narration

[`GeneratedSpeech`](../packages/press/src/GeneratedSpeech.ts) stores a separate `speech.json` per reader and work under `/copies/.private/speech`. On startup the press checks each record against its audio, timeline and text. It requeues unfinished requests and withdraws a version with a missing or broken file so the reader can ask again. [`CpuTurns`](../packages/press/src/CpuTurns.ts) gives the other press jobs priority over speech. Removing an import also removes its narration.

The press makes a text in passages of about 500 letters ([`SpeechPassages`](../packages/press/src/SpeechPassages.ts)) and starts from the sentence the reader wants. While playing or waiting to play, an open page names the sentence or passage it wants with `?from=` when it asks for progress. Finished passages wait in `.private/speech/.making/<version>` and survive a restart. When the last one is made, the press joins them into one recording and publishes it. Works that readers are listening to go first and take turns ([ADR 0067](adr/0067-narration-is-made-in-passages.md)).

[`SpeechText`](../packages/press/src/SpeechText.ts) reads the saved sentences of an import or the marked spans of a text-only EPUB. [`SpeechEngine`](../packages/press/src/SpeechEngine.ts) runs Kokoro locally with one English voice. It measures the audio samples to build the timeline and checks the encoded audio before publication. A job keeps the text revision it was requested for. The press checks that revision when the job starts and again before publication, and gives up if the text has changed or a recording has arrived. A finished version stays until its text changes. `SpeechText` refuses an EPUB whose own ids clash with the sentence markers. A generated recording belongs to the reader and never fills a request for an audiobook ([ADR 0066](adr/0066-generated-speech-belongs-to-the-reader.md)).

[`RoomSpeech`](../packages/web/src/RoomSpeech.ts) checks for an existing recording when opening a text. While the press works, the text stays readable. Playback starts once the passage with the chosen sentence is ready ([`PassagePlay`](../packages/web/src/PassagePlay.ts)). At the end of a passage the player moves to the next one. If that one is not ready, the room keeps the place, shows `Preparing this part…` and carries on when it arrives. The player shows the percentage made instead of times, and its position bar is disabled. Once the whole recording is ready, the room changes to it when paused or at the end of a passage. A ready timeline uses the same player and sentence identifiers as an aligned pair. If the browser blocks playback, the reader can press Play. The app orders narration requests and cancellations by reader and work, even if the reader leaves the room. The API compares the expected reader with the session before acting. Before attaching a new timeline, the room refreshes the manifest and the sections it has opened. Reconnecting during playback defers the status check until playback pauses or ends. Once an audiobook arrives, it plays by default and the book menu still offers removal of an existing voice.

### Checking watched authors

Once a day, starting 5 minutes after the press starts, `watchAuthors` ([`packages/press/src/AuthorWatch.ts`](../packages/press/src/AuthorWatch.ts)) reads the `WatchedAuthors` view over `/press`, looks each author up in the same catalogues as the author page, and sends `RecordAuthorReleases` when it finds a book that was not listed before or an upcoming book that is now out. It only records what it finds and never sends `WantBook` or `GrabRelease`. `Catalogue` is built in the press's outer setup and passed into `host.run`, because services from outside are not available in there ([ADR 0062](adr/0062-author-watches-surface-new-releases-only.md)).

### Edition-alone copies vs pairs

A work with one edition is managed by the `Copy` aggregate (`packages/domain/src/Reading/Copy.aggregate.ts`):

- On every walk, the press sends `CopyEdition` for works without both text and audio. Re-sending the same kind, filename and byte size records nothing.
- Before calling the `Copier`, the `ReadingCopy` policy checks `editionToCopy` against `Work` (priority: `text`, then `pages`, then `audio`; `undefined` if both `text` and `audio` exist). Because `Work` never forgets an edition, a dropped mount hiding one half of a pair for a single walk cannot downgrade a synced copy or swap a text's copy for a PDF's ([ADR 0009](adr/0009-copy-from-one-edition.md)).
- `Copy` has no deadline; the press retries `RecordCopy` and `RecordCopyFailed` every 10 seconds for up to 30 tries (~5 minutes, `persistently` in `Press.ts`) so answers survive an Api deploy ([ADR 0020](adr/0020-press-reconnects-and-repeats.md)).
- A failed copy stays failed until either the file is replaced with a different size under the same filename (a different filename is rejected by `ShelveEdition` with `AlreadyShelved` before `CopyEdition` runs) or `RemakeCopy` is sent. On the shelf, a failed copy links to its reading room, which shows the failure reason and a retry button. An EPUB with no readable sentences fails with `its text has no sentences to read`.

### A pair opens before it is aligned

A pair is readable and playable within seconds of arriving, and syncs in the background ([ADR 0059](adr/0059-read-and-listen-while-syncing.md)):

1. `ReadingCopies.prepare` marks the text, remuxes the audio, reads the audio's chapters and extracts the cover, then publishes a copy with `synced: false` in `contents.json`. A fresh pair has no `timeline.json`; re-preparing a previously synced pair leaves the old `timeline.json` on disk until alignment replaces it, and unsynced rooms ignore it. If preparation fails, the press logs a warning and still runs alignment.
2. `ReadingCopies.make` aligns the pair and runs the spot check. If both succeed, it publishes the text, cover and timeline, then `contents.json` with `synced: true`, serialized per work against `prepare`. If either fails, the prepared copy stays.

Both build in a folder inside the work's copy folder (`.preparing` and `.aligning`) and move finished files into place, so an open book is never emptied under its reader. Audio whose modification time matches the source is not copied again. Re-aligning goes through the same two steps, so the book opens unsynced until the new alignment is done.

### Reading copy layout, covers and section titles

The Api serves `/copies/<work>/` read-only ([`packages/server/src/Copies.ts`](../packages/server/src/Copies.ts)), exposing only `contents.json`, `timeline.json`, `cover.jpg`, `text/`, `pictures/` and `audio/` ([ADR 0022](adr/0022-copy-whole-once-contents-written.md)), returning `206` for valid byte ranges and `416` for unsatisfiable single ranges. When copying `.m4b`, `.m4a` or `.mp4` files, `ReadingCopies` remuxes with `ffmpeg -movflags +faststart` (falling back to a plain file copy if `ffmpeg` fails) so the container index sits at the start for faster streaming and seeking.

- **`contents.json`** is written last; a folder without it is unfinished, failed or predates the reading room, and the room offers `RealignNarration` or `RemakeCopy`, or waits while the press is still preparing a pair. When online, an admin can also send `RealignNarration` under **Synced** or **Not synced** in an open pair's book menu, or `RemakeCopy` under **Reading copy** in an open edition alone's book menu. In the file, `audio` is `null` for text alone and pages; `sections` is encoded under the legacy key `pages` ([ADR 0007](adr/0007-stored-state-read-with-defaults.md)); `synced` is `false` for a pair not aligned yet, and reads as `true` when missing; `chapters` holds ffprobe chapters for audio alone and unsynced pairs (or one full-length chapter if none are embedded); `pictures` and `headings` hold PDF page images and outline entries. Only synced pairs have a `timeline.json` the room reads.
- **Covers** (`cover.jpg`) are extracted with `ffmpeg`, scaled to at most 800 px tall ([`packages/press/src/Covers.ts`](../packages/press/src/Covers.ts)), from the EPUB's cover image, else the audio's embedded art, or for a PDF from its first rendered page. Copies made before cover support have none until remade; the shelf draws a plain binding with the title's first letter behind every cover as a fallback, and hides any cover image that fails to load, trying it again a few times because a book can reach the shelf before its cover (`HideBrokenCover` in [`packages/web/src/Ui.ts`](../packages/web/src/Ui.ts)).
- **Section titles and filtering:** `Epub.open` reads the EPUB 3 navigation document (`properties="nav"`) first, fills any missing sections from the EPUB 2 NCX table of contents, and falls back to the first `h1`–`h3` heading or `<title>` ([`packages/aligner/src/Epub.ts`](../packages/aligner/src/Epub.ts), [`packages/aligner/src/Sections.ts`](../packages/aligner/src/Sections.ts)). Non-narrated sections (covers, contents, indexes, colophons, etc.) are filtered out for both pairs and text alone so both kinds mark the same sections.

### The aligner and emissions

Alignment uses NVIDIA Parakeet CTC 0.6B (int8 ONNX) for acoustic emissions and Whisper `base.en` for the spot check ([ADR 0025](adr/0025-aligner-keeps-what-it-heard.md), [ADR 0028](adr/0028-second-model-listens.md)). The spot check must hear at least 75% of checked sentences (`4 * heard >= 3 * checked`, and `checked > 0`) or the alignment is refused ([`packages/press/src/ReadingCopies.ts`](../packages/press/src/ReadingCopies.ts)).

Emissions are cached beside the copy as `heard-<size>.emissions` so realigning never runs the speech model again. If you change the emissions binary format, invalidate or rebuild existing `heard-*` files.

`packages/aligner/bench/` runs the aligner outside the press on saved emissions: `run.ts` end to end, `emit.ts` to record emissions, `align.ts` to test alignment costs, `reorder.ts` and `unread.ts` for out-of-order audio or unread text, and `profile.ts` to benchmark inference.

## The reading room

### Places

`PlaceAt` ([`packages/domain/src/Reading/Sentence.ts`](../packages/domain/src/Reading/Sentence.ts)) has four nullable fields: `sentence` (for pairs and text alone), `time` in seconds (for audio alone or a listening place alongside a sentence), `page` counted from 1 (for pages) and `progress`, recording how far through the work the place is from 0 to 1. Fields added later decode as `null` for older events ([ADR 0007](adr/0007-stored-state-read-with-defaults.md), [ADR 0008](adr/0008-a-place-is-a-sentence.md)).

- A book heard as audio alone and later paired opens at the sentence spoken at its kept `time` (`goToPlace` in [`packages/web/src/Steps.ts`](../packages/web/src/Steps.ts)).
- While audio plays (paired or audio alone), the place is kept every 15 seconds (`KEEP_EVERY` in [`packages/web/src/Places.ts`](../packages/web/src/Places.ts)), on pause, when the page becomes hidden, when following a link back to the shelf, when the browser goes back or forward, and when the book is finished or set aside ([ADR 0038](adr/0038-opening-is-something-you-did.md)). Moving the audio by more than 1 second while paused (chapter jump, skip or lock-screen seek) also keeps the place (`isMovedByHand` in [`packages/web/src/Rooms.ts`](../packages/web/src/Rooms.ts)).
- Dragging an audio scrubber updates only `room.scrubbingTime`; releasing it seeks and keeps the place once, and only when `room.knowsPlace` is true (`scrubbed` in [`packages/web/src/Rooms.ts`](../packages/web/src/Rooms.ts)).
- The room measures `progress` whenever it keeps a place (`progressOf` in [`packages/web/src/Progress.ts`](../packages/web/src/Progress.ts), [ADR 0054](adr/0054-the-room-measures-progress.md)): for a pair, the sentence's 1-based position in `timeline.json`; for text alone, the sentences up to and including it using each section's `sentences` count in `contents.json`; for audio alone, `time` divided by the last chapter's `end`; and for pages, `page` divided by `contents.pictures.length`. It is `null` when unmeasurable, such as in a text-alone copy built before sections carried a `sentences` count.

### The nightstand

The nightstand is driven by `OpenBook`, `FinishBook` and `SetAside` on `Reading` (keyed by `ReadingId`, `<readerId>:<workId>`) and projected by the `Nightstand` view (keyed by `ReaderId`, storing `works` keyed by `WorkId`). Each `Standing` also stores the `progress` of the most recent place kept while the book is in `"reading"`, clamped to `[0, 1]`; a place arriving with `progress: null` keeps the existing figure, and opening, finishing or setting aside leaves it unchanged. On the shelf, `readOf` ([`packages/web/src/ShelfBooks.ts`](../packages/web/src/ShelfBooks.ts)) rounds it to `1`..`100` for reading books, shown with a progress bar on nightstand cards (`readBarView` in [`packages/web/src/Shelf.ts`](../packages/web/src/Shelf.ts)) and as `N% read` in the status line.

`OpenBook` puts a finished or set-aside book back on the nightstand, so it is sent once a room's copy has opened (and retried on reconnect until `OpenBook` succeeds, tracked by `room.hasOpened`). Finishing a book or setting it aside from the book menu replaces the room's URL with the shelf's (`Nav.Shelf.replace()` in `closing`, [`packages/web/src/RoomUpdate.ts`](../packages/web/src/RoomUpdate.ts)) rather than pushing a new entry, so reloading or pressing Back cannot land in the room and send `OpenBook` again ([ADR 0038](adr/0038-opening-is-something-you-did.md)). The shelf then shows a toast whose **Open again** link is an ordinary link to the room ([ADR 0050](adr/0050-confirm-what-cannot-be-undone.md)). Readings stored before stages existed decode as `unopened` and join the nightstand the next time they are opened.

### An unsynced pair in the room

`activeKindOf` ([`packages/web/src/Copy.ts`](../packages/web/src/Copy.ts)) gives an unsynced pair the kind `text` or `audio`, following `room.unsyncedMode`, so the room behaves exactly like text alone or audio alone ([ADR 0059](adr/0059-read-and-listen-while-syncing.md)).

- **Read | Listen:** the toggle in the top bar sends `SwitchedUnsyncedMode`. `facing` ([`packages/web/src/Steps.ts`](../packages/web/src/Steps.ts)) closes panels the other side does not have, and pauses playing audio with `LeaveAudio`, which reports the time to keep. The sentence and the time are both remembered while the room is open. A kept place opens the side it belongs to.
- **Waiting for the copy:** while the press is preparing a pair that has no copy yet, the room checks for one every three seconds (`isPreparing` in [`packages/web/src/Rooms.ts`](../packages/web/src/Rooms.ts)) and opens it when it appears.
- **When syncing finishes:** `hasSyncCue` shows **Synced · Switch** over the open book. `ClickedSwitchToSynced` opens the copy again, and `switchedCopy` carries the place over without stopping the audio. After the cue is dismissed, the book menu still offers the switch.

### The room's bar, panels and keys

The reading room has no permanent side panel ([ADR 0049](adr/0049-a-room-without-a-side-panel.md)). [`packages/web/src/Room.ts`](../packages/web/src/Room.ts) renders a top bar, the book stage, and at most one panel at a time (`room.openPanel`: `toc`, `search`, `player`, `aa`, `menu`, `speed`, `sleep` or `jump`).

- **One room per book:** `RoomPage` is keyed `room-<work>` (`roomKeyOf` in [`packages/web/src/Main.ts`](../packages/web/src/Main.ts)), so opening another book mounts a fresh room and ends the old room's commands, subscriptions and mounts. A late reply for the previous book cannot reach the new room. `withRoom` ([`packages/web/src/Steps.ts`](../packages/web/src/Steps.ts)) still checks the `work` on messages that carry one, as a second guard ([ADR 0055](adr/0055-the-interface-runs-on-effect-ui.md)).
- **Mounts:** behaviour tied to one element lives in a mount attached to that element: `Listen` and `Scrub` ([`packages/web/src/Player.ts`](../packages/web/src/Player.ts)), `Read` ([`packages/web/src/Text.ts`](../packages/web/src/Text.ts)), `Paginate` ([`packages/web/src/Paginate.ts`](../packages/web/src/Paginate.ts)), `Leaf` ([`packages/web/src/Pages.ts`](../packages/web/src/Pages.ts)) and `Flick` ([`packages/web/src/RoomParts.ts`](../packages/web/src/RoomParts.ts)). `Read` writes the section's HTML into the `<article class="text prose">`, which the view leaves without children. That article is keyed by section path and reading mode, so switching between pages and scroll remounts it.
- **After paint:** commands that need the DOM of the render that triggered them (`Show`, `ToTop`, `EnterPanel`, `FocusIfLost`, `FocusPageIfLost`, and `Reseek` when the player is not yet on the page) first wait one animation frame (`afterPaint` in [`packages/web/src/Dom.ts`](../packages/web/src/Dom.ts)).

- **Reading layouts** ([`Paginate.ts`](../packages/web/src/Paginate.ts), [`Pager.ts`](../packages/web/src/Pager.ts), [`Text.ts`](../packages/web/src/Text.ts)). Books with text open in horizontal columns. A swipe, an edge arrow or `PageUp` and `PageDown` turns the page. A forward turn opens the next chapter at the start, a backward turn opens the previous one at the end, and restoring a place shows its sentence. Readers can switch to continuous scroll in **Aa**.
- **Choosing where to listen** ([ADR 0064](adr/0064-browsing-keeps-the-listening-place.md)). A tap or click in the reading area chooses a sentence, including the closest visible one in a margin or gap. For a pair, `spokenNear` picks the nearest spoken sentence in the chapter and plays from there. In a text that offers narration, the same gesture requests it. Selections, swipes, long presses, pinches and touches on controls leave the listening place alone. Only PDFs still turn on a touch at the edge. A mouse can also turn a page by clicking the edge of a text that cannot play along.
- **In-book search (`RoomSearch.ts`):** Pressing `/` or clicking the search icon opens the search drawer, fetches any unfetched sections (`FetchBook`), matches case-insensitively with typographic quote/apostrophe folding, and jumps to the chosen sentence with a **Back to \<chapter\>** return option.
- **Panels** ([`packages/web/src/RoomPanels.ts`](../packages/web/src/RoomPanels.ts)): opening a panel moves focus to its first interactive control after the next paint (`EnterPanel`); closing restores focus to its opener (`FocusOn`). A panel opened from the full player sheet closes back to the sheet (`room.returnToPlayerSheet`), and selecting a chapter closes the contents (seeking audio when opened from the player sheet).
- **Auto-hiding the bar** (`roomChrome` in [`packages/web/src/RoomSubscriptions.ts`](../packages/web/src/RoomSubscriptions.ts), scroll mode): scrolling down more than 80 px hides the bar; scrolling up more than 12 px or reaching within 40 px of the top brings it back (`chromeAfter`), ignoring programmatic jumps (`isJumpingItself` in [`packages/web/src/Text.ts`](../packages/web/src/Text.ts)). Moving the pointer into the top 24 px `.room-peek-zone`, focusing the bar, opening a panel or pressing `Escape` also reveals it. In paginated books that offer listening, swipe up to hide controls and down to reveal them. In other paginated books a touch anywhere toggles the controls. PDFs use a tap in the middle half. The dock stays visible during playback and hides with the top bar while paused.
- **Focus after moving** ([`packages/web/src/Ui.ts`](../packages/web/src/Ui.ts)): switching between route kinds moves keyboard focus via `movedTo` ([`packages/web/src/Hub.ts`](../packages/web/src/Hub.ts)). Sign-in routes dispatch `FocusAuthField` ([`packages/web/src/AuthUpdate.ts`](../packages/web/src/AuthUpdate.ts): `#auth-username` on `/login`, `#auth-display-name` on `/setup` and `/invite/<token>`), falling back without scrolling to the sign-in page's `<main>` (`.auth-main`, focus outline hidden in [`packages/web/src/styles/auth.css`](../packages/web/src/styles/auth.css)) when that field is not on the page, such as on `/invite/<token>` while the invite is still being checked or on a `/login` offering only single sign-on. When an invite check succeeds, `CheckedInvite` (`authUpdate`) dispatches `FocusAuthField({ field: "displayName" })` so focus moves into the form once it appears (or falls back to `.auth-main` if password accounts are turned off). Every other route focuses `<main>` (`PAGE_SELECTOR`: `.app-main, #room-main`) without scrolling via `FocusPage` ([`packages/web/src/Dom.ts`](../packages/web/src/Dom.ts)); because opening a reading copy restructures the room around `#room-main`, `OpenedCopy` dispatches `FocusPageIfLost` to refocus it if focus fell back to `document.body`.
- **The confirmation dialog:** the desk, the author page, the account page and the room each hold their own `confirm` and render the shared `confirmDialogView` ([`packages/web/src/Ui.ts`](../packages/web/src/Ui.ts)), a native `<dialog id="confirm-dialog">` opened with `showModal()`. The browser focuses **Cancel** (the first button), makes the rest of the page inert, keeps Tab inside the dialog and turns `Escape` into a `cancel` event. A click on the dialog outside its panel also cancels (`ConfirmBackdrop`). `dialog.confirm-dialog` fills the viewport and draws the scrim itself, so its `::backdrop` stays transparent ([ADR 0050](adr/0050-confirm-what-cannot-be-undone.md)).
- **Focus after confirming:** confirmed actions whose trigger button disappears restore focus rather than leaving it on `document.body`. On the desk, `closingConfirm` ([`packages/web/src/Desk.ts`](../packages/web/src/Desk.ts)) focuses the active tab (`#tab-wants`, `#tab-grabs` or `#tab-watching`, `FocusOnDesk`) for `Withdraw`, `Abandon`, `Release` and `UnwatchAuthor`. On the author page, `closingConfirm` ([`packages/web/src/AuthorUpdate.ts`](../packages/web/src/AuthorUpdate.ts)) returns to `#watch-author-btn`, which stays on the page. On the account page, `closingConfirm` ([`packages/web/src/AccountUpdate.ts`](../packages/web/src/AccountUpdate.ts)) focuses `<main>` (`FocusPage`) for `RevokeSession`, `RevokeInvite` and `RemoveReader`. In the room, `executeConfirm` ([`packages/web/src/RoomUpdate.ts`](../packages/web/src/RoomUpdate.ts)) focuses `#room-main` for `Realign` (**Align it again…**) and `Remake` (**Make it again…**). `RemoveCopy` asks the hub to remove the copy, and once it is gone `RemovedCopy` ([`packages/web/src/Hub.ts`](../packages/web/src/Hub.ts)) dispatches `FocusIfLost` to focus **Keep on this device** (`.keep-button`).
- **Keyboard shortcuts** live in subscriptions rather than element mounts ([`packages/web/src/RoomSubscriptions.ts`](../packages/web/src/RoomSubscriptions.ts)): `roomKeys` listens for `keydown` on the document and matches each kind's bindings (`BINDINGS`, plus `PAGED_BINDINGS` in paginated mode), ignoring form inputs, IME composition and auto-repeat except for `PageUp` and `PageDown`. `roomSpace` toggles playback unless focus is on an interactive control, and `roomEscape` is active only when a panel is open or the bar is hidden. All dispatch `PressedRoomKey` (`pressKey` in [`packages/web/src/RoomUpdate.ts`](../packages/web/src/RoomUpdate.ts)), and none run while the room's confirmation dialog is open. The shelf's `/`, `G` and `L` use `shelfShortcuts` ([`packages/web/src/ShelfUpdate.ts`](../packages/web/src/ShelfUpdate.ts)).

| Key | Action | Applies to |
|---|---|---|
| `Space` | Play or pause | Pairs, audio alone |
| `ArrowLeft`, `ArrowRight` | Skip back 15 s, skip forward 30 s (or turn page in paginated text alone / pages) | Pairs, audio alone, paginated text alone, pages |
| `PageUp`, `PageDown` | Turn page | Paginated pairs and text alone, pages |
| `,` `.` | Decrease or increase speed by 0.1 | Pairs, audio alone |
| `F` | Return to the spoken sentence | Pairs |
| `/` | Open in-book search | Pairs, text alone |
| `-` `=` `0` | Decrease, increase or reset text size | Pairs, text alone |
| `T` | Toggle contents | Every kind |
| `[` `]` | Previous or next chapter | Every kind |
| `G` | Open go-to-page | Pages |
| `Alt+ArrowUp`, `Alt+ArrowDown`, `Enter` | Move focus between sentences, jump to the focused sentence | Pairs, text alone (`Read` in `Text.ts`) |

### Following, yielding and returning

In a pair, the text follows playback until the reader turns or scrolls the active sentence out of view, then stays out of the way ([ADR 0039](adr/0039-room-follows-the-audio.md)).

- **Following:** on each `Ticked`, `follow` ([`packages/web/src/Rooms.ts`](../packages/web/src/Rooms.ts)) highlights the active sentence. While `room.isFollowing` is true, it switches to the sentence's section if needed and dispatches `Follow` ([`packages/web/src/Text.ts`](../packages/web/src/Text.ts)), which turns to the sentence's page in paginated mode or scrolls in scroll mode (skipping queued DOM work while the page is hidden, then syncing once on `PageVisible`).
- **Yielding and auto-resuming:** turning away from the spoken page in paginated mode, or scrolling the spoken sentence out of view in scroll mode, sets `isFollowing` to `false` and shows an inline **Back to audio** button inside the player dock (never a floating pill over the text). Returning to the spoken page or scrolling the spoken sentence back into view automatically resumes following (`ResumedFollow`). Clicking **Back to audio**, pressing `F`, pressing play or choosing a sentence also sets `isFollowing` back to `true`.
- **Chapter lookup:** jumping to another chapter from contents or search while paused records the original chapter in `room.returnChapter` and shows **Back to \<chapter\>** (`lookedUp`, `returnToChapter`). Reading while `returnChapter` is set does not overwrite your saved place until you explicitly jump or play from there.
- **Silent reading**. Before the first listen, `ReadTo` keeps the sentence reached by reading. Once playback or a seek establishes a listening place, browsing leaves both the sentence and the time alone, even while paused. Reopening uses the exact time if the timeline still maps it to that sentence.

### The player

- **Single audio element:** `audioView` ([`packages/web/src/Listening.ts`](../packages/web/src/Listening.ts)) mounts a keyed `<audio id="prosody-player">` at the room root so opening or closing the player sheet never remounts it. `Seek` cancels superseded pending metadata waits and suppresses bogus `timeupdate` ticks until the seek lands.
- **Resilient resume and lifecycle:** `resumeAudio` ([`packages/web/src/Player.ts`](../packages/web/src/Player.ts)) tracks live position and speed in memory, reloads and reseeks `<audio>` if the browser reclaimed or errored the media element while paused, resumes pairs at the paused time, rewinds audio alone by up to 3 seconds after pauses of 30 seconds or longer (clamped to the chapter start), and surfaces playback failures via `AudioFailed`. `roomLifecycle` flushes the kept place on `visibilitychange` (hidden) / `pagehide`, re-syncs the player and lock screen on return (`SyncPlayer`), and `roomWakeLock` keeps the screen awake while playing a synced book.
- **Chapter-scoped scrubber:** `hearingOf` reads chapter bounds from `contents.chapters` (audio alone) or from the section's first and last aligned sentence (`sectionBounds` in [`packages/web/src/Timeline.ts`](../packages/web/src/Timeline.ts)). The `Scrub` mount ([`packages/web/src/Player.ts`](../packages/web/src/Player.ts)) emits `ScrubbedAudio` on `input` and debounces `CommittedScrub` 180 ms after `change`. Skipping clamps to the end of the heard audio (`bookEnd`).
- **Speed:** `SetSpeed` rounds to 0.05× steps between 0.75× and 2.5× (`rateOf` in `RoomUpdate.ts`). Speed persists to `localStorage` under `prosody:speed` (`SaveRate` in `Player.ts`, `saveRate` and `savedRate` in `Appearance.ts`), and every room opens at the saved rate ([ADR 0051](adr/0051-appearance-stays-on-the-device.md)). Because `<audio>` starts at `1×` when mounted or reloaded, `played` (`Rooms.ts`) dispatches `SetRate` again whenever playback starts.
- **Sleep timer** ([`packages/web/src/RoomSleep.ts`](../packages/web/src/RoomSleep.ts)): stored only in room state, so leaving the room clears it. Because `Stream.tick` fires immediately on its first pull, `roomSleep` sets `room.sleepEndsAt` at once, refreshes the remaining minutes every 20 seconds (`sleepClock`), and schedules `SleepTimerFired` for `endsAt` (`sleepEnd`). **End of chapter** pauses when playback advances naturally into a later chapter (`playedOn`: a forward step under 12 seconds). `sleptThrough` checks both conditions on every `Ticked` so a throttled background tab still pauses on the next audio tick.

### Appearance

Theme (`auto`, `light`, `sepia`, `dark`), reading mode (`pages` or `scroll`), font (`serif` or `sans`), alignment (`left` or `justify`), text size, line spacing, column width, focus dimming, page fit and dark-mode page brightness live in one `Appearance` struct ([`packages/web/src/Appearance.ts`](../packages/web/src/Appearance.ts)) saved in `localStorage` under `prosody:appearance`; the shelf's grid or list layout is saved under `prosody:shelf-view`, and the last opened room for standalone PWA cold resume is saved under `prosody:last-room`. None are synced through the model ([ADR 0051](adr/0051-appearance-stays-on-the-device.md)), and storage errors fall back to defaults.

- `applyAppearance` updates `data-theme` on `document.documentElement` (removed for `auto`), sets `--reader-size`, `--reader-leading`, `--reader-measure`, `--reader-font` and `--reader-align`, and updates both `theme-color` `<meta>` tags (`paintTheme` in [`packages/web/src/Theme.ts`](../packages/web/src/Theme.ts)).
- The `themeBoot` plugin in [`packages/web/vite.config.ts`](../packages/web/vite.config.ts) bundles [`packages/web/src/ThemeBoot.ts`](../packages/web/src/ThemeBoot.ts) inline into `<head>` so a forced theme paints before the app loads. Keep `Theme.ts` free of `effect` imports so that script stays minimal.
- Text size steps through fixed stops (85, 90, then increments of 10 from 100 to 150 via `stepTextSize`) so stepping down and back up lands on the same values.

### Lock screen

[`packages/web/src/LockScreen.ts`](../packages/web/src/LockScreen.ts) sets `navigator.mediaSession.metadata` (title, author, current chapter and absolute cover URL with MIME type, falling back to `/icon-512.png`), and [`packages/web/src/Player.ts`](../packages/web/src/Player.ts) updates `mediaSession.playbackState` and `setPositionState` across playback state changes, wiring `play` (through `resumeAudio`), `pause`, `seekbackward` (15 s), `seekforward` (30 s), `seekto`, `previoustrack` and `nexttrack` to the player. Works without audio (text alone and pages) render no player and touch nothing in `mediaSession`.

### Pages (PDF)

This section covers PDFs in the shared library. A PDF that a reader adds privately opens as text ([Personal imports in the web app](#personal-imports-in-the-web-app)).

A work's `pages` edition is the first `.pdf` in its `ebooks/<Author>/<Title>/` folder. MOBI and CBZ files are ignored.

- **Press rendering** ([`packages/press/src/Pages.ts`](../packages/press/src/Pages.ts)): `pdftoppm` renders every page to `pictures/` as JPEG (quality 80, 1600 px on the longer side, roughly 250 KB per page; a 324-page book is about 82 MB on disk and 85 MB in the Cache API), and `pdftohtml -xml` extracts top-level outline entries as `headings`. The first page becomes `cover.jpg`. Any failure in `pdftoppm` fails the copy with its reason.
- **Navigation and zoom** ([`packages/web/src/Pages.ts`](../packages/web/src/Pages.ts)): One page is shown at a time. Tapping the left quarter or swiping right turns back; tapping the right quarter or swiping left turns forward; tapping the middle half toggles both the top bar and the bottom page bar (`turnOf`, `ToggledChrome`). Keyboard page turns are handled by `roomKeys` rather than `Leaf`. Touch input reads `touchstart`/`touchend` directly and ignores multi-touch or touches while `visualViewport.scale > 1` so pinch-zoomed pages pan without turning; mouse clicks are read from `pointerdown`/`pointerup` filtered to `pointerType === "mouse"` so touch taps never fire twice.
- **The page bar:** dragging its scrubber previews the page number (`ScrubbedAudio`) and releasing turns to that page (`TurnedPage` on `change`); **Go to page** dispatches `JumpedToPage`. Page fit (`page` or `width`) and dark-mode page brightness (`original`, `dimmed` or `inverted`) are stored in `Appearance`.
- **Keeping a page place:** The `Leaf` mount waits 1 second before emitting `ShowedPage`, so flipping through pages only records where you stop. Nothing is kept before `room.knowsPlace` is true or if the page matches the last kept page (`showedPage` in [`packages/web/src/Rooms.ts`](../packages/web/src/Rooms.ts)).
- **Keeping offline:** Page pictures are cached 6 at a time, skipping any picture already in the work's cache (`keepText` in [`packages/web/src/DeviceCopies.ts`](../packages/web/src/DeviceCopies.ts)).

## Offline

### Service worker

[`packages/web/src/Worker.ts`](../packages/web/src/Worker.ts) is built separately from the app bundle by the `worker` plugin in [`packages/web/vite.config.ts`](../packages/web/vite.config.ts), which injects `SHELL` (`/`, `/icon-512.png` and every file under `/assets/`). Only production builds register it (`import.meta.env.PROD` in [`packages/web/src/entry.ts`](../packages/web/src/entry.ts)); the dev server has none ([ADR 0035](adr/0035-service-worker-network-first.md)).

A same-origin GET marked `?fresh` bypasses the worker, including requests for private text and narration.

| Request | Strategy |
|---|---|
| Navigation to `/`, `/desk`, `/desk/author`, `/desk/author/<id>`, `/account`, `/add`, `/read/<work>` | Network first with a 3-second timeout, then cached `/` |
| `POST` navigation to `/add` | Answered on the device with a redirect to `/add#…`, so what was shared stays off the host until the reader previews it ([ADR 0068](adr/0068-shares-arrive-through-the-worker.md)) |
| URLs in `SHELL` | Cache first, then network |
| `/copies/<work>/...` (excluding `/audio/`) | Wait for the host to answer or fail for the manifest and text. Other assets fall back to a cache entry after three seconds. |
| `/copies/<work>/audio/...?kept` | Served from cached 8 MiB pieces (synthesising `200`/`206`/`416` byte ranges) |
| `/private/<work>/...` (excluding `/audio/`) | Network first; falls back strictly on network failure to the active reader's `private-<reader>-<work>` cache (never on HTTP 401/403/404 or slow responses) |
| `/private/<work>/audio/...?kept` | Served only from the active reader's `private-<reader>-<work>` cache |
| `/speech/<work>` and `/speech/<work>/<version>/timeline.json` | Ask the host first. On network failure use a completed version belonging to the active reader. An HTTP error passes through. |
| `/speech/<work>/<version>/voice.m4a?kept` | Assemble the requested range from the active reader's completed version. If unavailable, ask the host. |
| Everything else (including `/auth/*`, `/catalogue/*`, `/imports/*`, `/login`, `/setup`, `/invite/*`, unkept audio and `/api`) | Untouched; goes straight to the network |

### Queued places and connectivity

Offline writes are queued intent ([ADR 0037](adr/0037-offline-is-queued-intent.md)):

- Each kept place is saved in `localStorage` under `prosody:places:<readerId>` along with its `commandId` ([`packages/web/src/Places.ts`](../packages/web/src/Places.ts)), and the last signed-in reader summary is kept under `prosody:reader` so kept copies remain readable offline. When online, places are sent immediately; on reconnect or reload, every entry with a non-null `commandId` is resent. The `commandId` clears once the model accepts it or rejects it (for example with `StalePlace`).
- An `Unknown` transport failure marks the app offline and starts polling `HEAD /` every 5 seconds until a 2xx response returns (`TryAgain` in [`packages/web/src/AuthCommands.ts`](../packages/web/src/AuthCommands.ts), `lostConnection` in [`packages/web/src/Connection.ts`](../packages/web/src/Connection.ts)); the browser's `online` event also triggers reconnection.
- When opening a book online, the `placeWait` subscription waits up to 3 seconds once signed in and watching the `Place` view (`placeWatch` in [`packages/web/src/Room.ts`](../packages/web/src/Room.ts)) before settling on the device's own saved place. The watch runs only while the room has a reading to key it by; there is no stand-in key.
- `/copies/<work>/audio/...?kept` streams cached 8 MiB pieces lazily through a `ReadableStream`, honoring exact `200`/`206`/`416` byte ranges without buffering the whole audiobook in memory.

Desk commands (wants, title corrections, grabs, author watches) are not queued offline. While the hub reports the app offline, the desk disables its form and action buttons, `submittedWant` ([`packages/web/src/Wants.ts`](../packages/web/src/Wants.ts)) and `submittedCorrection` ([`packages/web/src/Correcting.ts`](../packages/web/src/Correcting.ts)) refuse submission, and `clickedSearchAgain`, `withdrawing` (`Wants.ts`), `clickedGrab` and `movingGrab` ([`packages/web/src/Grabs.ts`](../packages/web/src/Grabs.ts)), `clickedFindRelease`, `clickedDismissRelease` and `unwatching` ([`packages/web/src/Watches.ts`](../packages/web/src/Watches.ts)) send nothing, so a confirmation dialog left open when the connection dropped sends nothing. The author page disables its buttons the same way, and `clickedFindOffers`, `clickedWatch` and `confirmedAction` ([`packages/web/src/AuthorUpdate.ts`](../packages/web/src/AuthorUpdate.ts)) send nothing ([issue 0011](issues/0011-desk-commands-lost-offline.md)).

### The shelf offline

- While offline, `listedBooks` and `nightstandBooks` ([`packages/web/src/ShelfBooks.ts`](../packages/web/src/ShelfBooks.ts)) show kept works only. Clicking **Show all titles** (`shelfUi.showAllOffline`) reveals unkept works as well, labelled `Not on this device` and non-openable (`isAvailable`). Coming back online resets the toggle (the shelf's `reads.hub.onChange` in [`packages/web/src/ShelfUpdate.ts`](../packages/web/src/ShelfUpdate.ts)), so the next offline visit starts with kept works again.
- When launched cold offline with no `Shelf` snapshot, `booksOf` builds the shelf from local kept-copy records (`kept.json`): titles and authors only, with no edition kinds and no nightstand.

### Kept copies

"Keep on this device" stores a shared book in `copy-<work>` and a personal import in `private-<reader>-<work>` ([`packages/web/src/OnDevice.ts`](../packages/web/src/OnDevice.ts), [`packages/web/src/DeviceCopies.ts`](../packages/web/src/DeviceCopies.ts), [`packages/web/src/PrivateDevice.ts`](../packages/web/src/PrivateDevice.ts), [ADR 0036](adr/0036-kept-copy-in-pieces.md), [ADR 0063](adr/0063-personal-imports-stay-private.md)):

- A pair that is not synced cannot be kept: the menu says `Available to keep once synced`, and `keepText` refuses it before writing to the cache, so an earlier kept copy is not damaged.
- It fetches `contents.json`, `timeline.json` (if synced), `cover.jpg` (for shared books), text sections and their referenced assets (read from `contents.assets` when present, falling back to parsing cached section XHTML for older copies), page pictures (6 at a time, skipping cached ones), and audio in 8 MiB range requests stored under `<audio>?piece=<n>` (skipping cached pieces).
- It writes `/copies/<work>/kept.json` (or `/private/<work>/kept.json?reader=<readerId>`) last. A cache without `kept.json` is treated as incomplete, and keeping the work again resumes without re-downloading cached page pictures, or audio pieces that still match the host's audio by size and `etag`.
- A `keeping.json` marker beside it records a download that has not finished. When the connection drops, the hub waits for the host and carries on ([`packages/web/src/Transfer.ts`](../packages/web/src/Transfer.ts)). When the app is closed and opened again, `unfinishedCopyFor` finds the marker and the hub carries on from there. **Stop** or a `CopyFailed` failure deletes the marker ([ADR 0036](adr/0036-kept-copy-in-pieces.md)).
- For works with audio, **Keep on this device** in the book menu shows the audio's size, measured when the menu opens (`MeasureCopy`). Before fetching audio, `ensureRoom` refuses a download that will not fit, when the browser reports its space, with the space it needs and the space left. A wake lock keeps the screen on during the download. Once the book is kept, the menu says if the browser refused persistent storage ([`packages/web/src/DeviceStorage.ts`](../packages/web/src/DeviceStorage.ts)).
- Reported size is the audio byte length for works with audio, or the sum of cached blob sizes when `contents.audio === null` (text alone and pages, because Caddy compresses text responses and omits uncompressed lengths).
- When a room opens for a kept work, `<audio>` uses `<audio>?kept` (`Listening.ts`) for the whole visit. Mixing network and cache bytes on one media URL breaks browser media elements.
- Signing out, switching accounts, or receiving a cross-tab `prosody:auth-signal` storage event clears in-memory personal imports, deletes private caches for other readers, forgets a private `prosody:last-room`, and notifies the service worker (`prosody:clear-private` / `prosody:reader:<id>`) so private copies are never exposed across accounts on a shared device.

### Keeping generated speech

[`KeptSpeech.ts`](../packages/web/src/KeptSpeech.ts) stores the timeline and audio in `private-speech-<reader>-<work>-<version>`, including for shared EPUBs. Each piece retains the byte range and total length from the host. [`KeptText.ts`](../packages/web/src/KeptText.ts) fetches the text directly from the host. The device checks that the version is still current before replacing any changed files. The final write stores the ready status under `/speech/<work>`. Until then, an interrupted download can resume but the worker cannot play it. It carries on when the connection returns, and when the book is opened again with a partial download of the current version. Removing the kept work deletes its speech, and removing a personal import also clears partial speech downloads when the device next receives the reader's list.

### Personal imports in the web app

Signed-in readers add public articles, PDFs, plain text or Markdown through **Add to Prosody** on the shelf ([`packages/web/src/Shelf.ts`](../packages/web/src/Shelf.ts), [`packages/web/src/ShelfImport.ts`](../packages/web/src/ShelfImport.ts), [`packages/web/src/ImportApi.ts`](../packages/web/src/ImportApi.ts)):

- **Preview a link**. The host receives the link at `/imports/article`. [`PublicWeb`](../packages/server/src/PublicWeb.ts) checks each destination and connects to a validated address. [`Articles`](../packages/server/src/Articles.ts) extracts the body and downloads supported images. The press stages the snapshot for preview. Saving, opening and keeping it use that snapshot without fetching the page again ([ADR 0065](adr/0065-keep-a-private-article-snapshot.md)).
- **Compose, preview and save:** Pasting text or picking a `.txt` / `.md` file (`ReadImportFile`) posts to `/imports/upload` (`StageImport`) with a draft-scoped retry key and displays the inferred title, byline, source, excerpt and sentence count before sending `SaveImport`.
- **Add a PDF:** The same picker takes a `.pdf`, and **Preview** posts it to `/imports/pdf` (`StagePdf`). [`PersonalImports`](../packages/press/src/PersonalImports.ts) checks its size and page count, and [`Pdf.ts`](../packages/aligner/src/Pdf.ts) turns its words into sections and paragraphs. The press draws a picture of each page when the reader saves and makes the cover from the first. `pdfinfo` names the author when the reader leaves it blank. **Show the original page** (`FindOriginal`) opens the picture for the sentence on screen, and keeping the import keeps every picture too ([ADR 0069](adr/0069-a-pdf-reads-as-text.md)).
- **Share from another app:** [`Share.ts`](../packages/web/src/Share.ts) keeps what arrives at `/add` in session storage until the shelf opens, then fills in the draft (`TakeShare`). The reader still presses **Preview** and **Save to shelf** ([ADR 0068](adr/0068-shares-arrive-through-the-worker.md)).
- **Shelf and room:** `Hub` watches `Imports` alongside `Shelf` and batch-loads display metadata from `/imports/meta` (`FetchImportMeta`). `booksOf` joins ready and preparing personal imports with shared books and exposes `Books`, `Articles`, `Posts` and `Documents` filter chips once personal imports exist. Personal imports stay off the nightstand until opened, open through `/private/<work>/...`, and offer **Remove from shelf…** (`RemoveImport`) in the room's book menu rather than shared admin remake controls.

## The site

`packages/site` is the public landing page, docs and blog, deployed to Cloudflare by its own Alchemy stack (`packages/site/alchemy.run.ts`, [ADR 0045](adr/0045-the-site-is-its-own-stack.md)).

- **Prerender and hydrate:** `vite build` runs Effect UI's `HtmlServerVite` plugin, which renders every path in `prerender` ([`packages/site/src/entry.server.ts`](../packages/site/src/entry.server.ts)) to static HTML, including `404.html`, and the browser hydrates each page with the same `Site` component ([`packages/site/src/entry.ts`](../packages/site/src/entry.ts)). Keep the view free of browser-only values or hydration will discard and rebuild the DOM.
- **The app marker:** `HtmlServerVite` fills a marker inside `#root` in `index.html`. The `appMarker` plugin in [`packages/site/vite.config.ts`](../packages/site/vite.config.ts) inserts that marker in dev and at build time, because a marker written in `index.html` would be an HTML comment, which `pnpm comments` rejects. The plugin fails the build if `index.html` has no empty `#root`.
- **Markdown content:** Docs (`packages/site/content/docs/`, ordered by `order`) and blog posts (`packages/site/content/blog/`, ordered newest-first by `date`) require non-empty `title` and `summary` frontmatter ([`packages/site/src/Frontmatter.ts`](../packages/site/src/Frontmatter.ts)). Effect UI's Markdown plugin (`markdown` from `effect/ui/html/MarkdownVite`) parses each file and validates its frontmatter during the build, and [`packages/site/src/Prose.ts`](../packages/site/src/Prose.ts) renders the parsed document, giving headings their anchors and wrapping tables in `div.table`. [`packages/site/test/Content.test.ts`](../packages/site/test/Content.test.ts) fails on broken internal links or em dashes.
- **Static assets on Cloudflare:** [`packages/site/alchemy.run.ts`](../packages/site/alchemy.run.ts) deploys `dist/` with `Cloudflare.Website.StaticSite`, which runs the build and uploads the files to an assets-only Worker. `notFoundHandling: "404-page"` serves `404.html` for unknown paths.
- **Trailing slashes:** each page is written to `dist/` as `<path>.html` (`docs/installing.html`). Cloudflare serves them with `htmlHandling: "drop-trailing-slash"`, so `/docs/installing/` redirects to `/docs/installing`. `vite preview` serves `/docs/installing` from the same file, but answers `404` for `/docs/installing/` and does not serve `404.html` for unknown paths.
- **Shared fonts:** [`packages/site/src/style.css`](../packages/site/src/style.css) loads the reader's font files via relative paths from `packages/web/src/fonts/`.

## Known limits

- **Audio format:** The press only scans for one `.m4b` per book (`Stacks.ts`). For alignment, `isDecodable` ([`packages/aligner/src/Audio.ts`](../packages/aligner/src/Audio.ts)) allows only `mp3` or `aac` (`LC` profile), rejecting codecs like xHE-AAC up front with `UndecodableAudio`, and `Aligner.ts` also checks decoded length against container duration (`AudioCutShort`, unless the container states no duration; see [issue 0009](issues/0009-no-stated-length-skips-check.md)). Audio-alone copies skip `isDecodable` and rely on browser playback.
- **Reading copies over 4 GB:** The EPUB writer in `packages/aligner/src/Overlay.ts` does not write ZIP64, so pairs whose combined copy exceeds 4 GB fail ([issue 0008](issues/0008-copies-over-4-gb.md)).
- **Remaking an edition alone empties the copy first:** `freshFolder` in [`packages/press/src/ReadingCopies.ts`](../packages/press/src/ReadingCopies.ts) deletes the work's copy folder (keeping only `heard-*`) before rebuilding, so the book cannot be opened while it is being remade ([issue 0002](issues/0002-remaking-a-copy-empties-it.md)).
- **Queue time counts toward the alignment deadline:** An alignment's 6-hour window starts when requested rather than when the press begins work, so a large batch of new pairs can expire in the queue ([issue 0006](issues/0006-deadline-counts-queue-time.md)).
- **Phone audio is only lightly tested:** Background playback, lock-screen controls and offline playback were only verified on an iPhone in a prototype for runs of one to four minutes. Long sessions, interruptions (calls, other apps, Bluetooth), iOS cache eviction and Android are untested.
- **No progress for older text-alone copies:** A text-alone reading copy built before `contents.json` sections carried a `sentences` count decodes each count as `0` and keeps places with `progress: null`, so the shelf shows no `N% read` until an admin remakes the copy from the book menu (**Reading copy**, then **Make it again…**, which sends `RemakeCopy`) and a new place is kept.
- **Duplicate `h1` in EPUB sections:** The reading room renders the book title as a visually hidden `h1`, and an EPUB section may contain its own `h1`, so text-alone and synced rooms can contain two `h1` elements.
