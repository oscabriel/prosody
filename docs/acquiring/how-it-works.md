# How acquiring works

Architecture, invariants and edge cases for the desk, `packages/domain/src/Acquisition`, the Prowlarr and qBittorrent adapters, and shelving. For terminology, see [`GLOSSARY.md`](GLOSSARY.md); for host setup, see [`README.md`](README.md).

## End-to-end flow

1. **Want**: The admin searches the outside catalogues at `/desk` and chooses a book. The desk mints a `WorkId` (`w-` plus 12 random hex digits) and sends `WantBook` with the catalogued title and author. Asking for a missing edition, from the shelf or from a search result, reuses the existing `WorkId`.
2. **Catalogue and search (in parallel)**:
   - `Cataloguing` (`packages/domain/src/Library/Cataloguing.policy.ts`) skips an existing shelf work. For a new work it calls `Metadata.describe` once when both fields are present and sends `CatalogueWork` with `shelfmark: null`.
   - `ReleaseSearch` (`packages/domain/src/Acquisition/ReleaseSearch.policy.ts`) calls `Indexer.search` only for missing editions and sends `OfferReleases` or `RecordSearchFailed`.
3. **Grab**: The user clicks **Grab**, sending `GrabRelease` to `Want`. `Grabbing` sends `StartDownload` to a new `Grab` (`<work>.<n>`), and `Downloading` calls `Downloads.download`.
4. **Watch**: Every minute, `watchDownloads` (`packages/press/src/Watch.ts`) polls qBittorrent and sends `RecordProgress`, `RecordStall`, `RecordPayloadArrived` and `RecordSeeding` to the Api's `/press` endpoint.
5. **Shelve**: On `PayloadArrived`, `Shelving` (`packages/domain/src/Library/Shelving.policy.ts`) resolves and claims a shelfmark via `ShelfmarkClaim`, then calls `Stacks.shelve` (`POST /shelve` on the press). The press copies the single `.epub` or `.m4b` into the library, sends `RecordShelved`, and immediately walks the library.
6. **Release**: Once `seeded >= OBLIGATION.hours`, the user clicks **Release**, sending `ReleasePayload`. `Releasing` calls `Downloads.remove` with `deleteFiles: "false"`.

## The desk and wanting

### Route, UI and ids

- The desk lives at `/desk` ([`packages/web/src/Route.ts`](../../packages/web/src/Route.ts), [`packages/web/src/Desk.ts`](../../packages/web/src/Desk.ts)), sharing the app shell and design tokens in [`packages/web/src/styles/tokens.css`](../../packages/web/src/styles/tokens.css) with the shelf. Wants, grabs and watched authors are switched client-side on the single route (`deskUi.tab`), and **Withdraw**, **Abandon**, **Release** and **Stop watching** open a confirmation dialog before dispatching their commands (`RequestedConfirm` in [`packages/web/src/Main.ts`](../../packages/web/src/Main.ts)).
- The search box asks `GET /catalogue/search?q=` on submit ([`packages/web/src/DeskSearch.ts`](../../packages/web/src/DeskSearch.ts), [`packages/web/src/CatalogueQueries.ts`](../../packages/web/src/CatalogueQueries.ts)). Choosing an author opens their author page. [ADR 0060](../adr/0060-catalogue-search-and-release-hygiene.md) and [ADR 0061](../adr/0061-author-pages-from-one-source.md) cover where the answers come from.
- `catalogueMatcherOf` ([`packages/web/src/CatalogueMatch.ts`](../../packages/web/src/CatalogueMatch.ts)) gives each result one of four states: on the shelf in both editions, on the shelf in one, already wanted, or available. The desk offers no action until the shelf and the wants have both loaded, because it could not tell a new book from one it has. While a want is being sent, its button reads **Adding…** and ignores further clicks.
- The two-field form is behind **Enter title and author manually** and behaves as before: one field is enough to search, and both are needed to grab.
- `MintWork` in [`packages/web/src/DeskUpdate.ts`](../../packages/web/src/DeskUpdate.ts) generates `WorkId` values as `w-` followed by 12 random lowercase hex digits (`crypto.getRandomValues(new Uint8Array(6))`).
- `WorkId` ([`packages/domain/src/Library/Work.id.ts`](../../packages/domain/src/Library/Work.id.ts)) validates `/^w-[a-z0-9]+$/u`. Invalid ids are rejected by the Api and fall through to `AppRoute.NotFound` on `/read/<work>`.
- The desk subscribes to the `Wanted` view ([`packages/domain/src/Acquisition/Wanted.view.ts`](../../packages/domain/src/Acquisition/Wanted.view.ts)), which folds `Want`, `Work`, `Grab` and `AuthorWatch` under the single `SHELF` key (`"main"`).

### Wanted formats and fulfillment

Each want stores a choice of `both`, `text` or `audio`. Older wants default to `both`. A search takes the requested editions and removes the ones already shelved. With nothing left to find, the want is fulfilled and the search makes no external request. An edition counts once shelved, independently of download progress, seeding, release or alignment. A pages edition never satisfies a request for text.

Changing the choice starts a fresh search and leaves existing grabs alone. A choice of **Both** still requires two separate decisions to grab. The desk groups offers by kind, and the next search looks only for the missing kind after the first edition is shelved.

When the press reports `PayloadShelved`, `Fulfilling` counts the new edition immediately. If another work owns the shelfmark, the policy also counts that holder's existing editions. For example, an audiobook shelved alongside an existing EPUB fulfills a want for both. The next library walk reports `EditionShelved` to `Arriving`, which updates the want keyed by the work on the shelf. Repeated reports leave the recorded editions unchanged.

Each search checks the work and any known holder. Withdrawing and wanting the same work again retains the holder and checks its editions afresh. A search result for a book on the shelf is wanted under that book's id, as are **Want ebook** and **Want audiobook** on the shelf. A want entered by hand always has a fresh id, so matching title and author alone won't connect it to a book already on the shelf.

### Watched authors

An admin watches an author from the author page. The press looks for new books once a day, and the desk's **Watching** tab lists them as **Out now** or **Upcoming** ([`packages/web/src/Watched.ts`](../../packages/web/src/Watched.ts), [`packages/web/src/Watches.ts`](../../packages/web/src/Watches.ts), [ADR 0062](../adr/0062-author-watches-surface-new-releases-only.md)).

**Find offers** on a new release sends `WantBook` with the format chosen beside the search box, or only the missing edition of a book already on the shelf, and then `DismissAuthorRelease` once the want is accepted. Searching then runs as it does for any want, and you still choose the offer to grab. Neither the press nor any policy sends `WantBook` or `GrabRelease` for a new release.

### Want aggregate and search lifecycle

[`packages/domain/src/Acquisition/Want.aggregate.ts`](../../packages/domain/src/Acquisition/Want.aggregate.ts) is keyed by `WorkId`:

- `WantBook` emits `BookWanted` and `SearchStarted({ search: want.search + 1 })`. It trims both fields and rejects two blank fields with `EmptySearch`. For an active want, asking for an additional edition expands the choice to **Both** and starts a search. Asking for an edition already requested or omitting the format leaves the choice and offers unchanged.
- `SearchAgain` keeps the wanted format unless given a new one, clears the previous offers, increments `search` and emits `SearchStarted` (rejects with `NotWanted` if withdrawn).
- `WithdrawWant` emits `WantWithdrawn`, removing the want and its catalogue entry from `Wanted`.
- `OfferReleases` and `RecordSearchFailed` only emit events when `want.isWanted && want.search === cmd.search`. Stale search results and answers for withdrawn wants are silently dropped.
- Failed searches are never retried automatically; the user clicks **Search again**.
- Before a wanted work is shelved, the user can click **Correct the title** (`CorrectTitle` in [`packages/domain/src/Library/CorrectTitle.command.ts`](../../packages/domain/src/Library/CorrectTitle.command.ts), handled in [`packages/web/src/Correcting.ts`](../../packages/web/src/Correcting.ts)). The `Naming` policy sends `NameWant` so the want can accept a grab when both names are present. **Search again** repeats the words you entered unless you corrected them. The work records whether you made a correction so the search can use it even before the want receives it. Older work snapshots lack that flag, so a retry uses their saved names when both are present. A new want under a withdrawn id uses its own words. Once shelved, `CorrectTitle` rejects with `OnTheShelf`.

### Prowlarr indexer adapter

[`packages/server/src/ProwlarrIndexer.ts`](../../packages/server/src/ProwlarrIndexer.ts) implements `Indexer`:

- Reads `INDEXER_URL` and `INDEXER_API_KEY` from config (both default to `""`). If `INDEXER_URL` is empty, fails with `IndexerFailed("Fetching is not set up on this host")`.
- Sends one `GET ${url}/api/v1/search` with the nonblank fields joined by a space as `query`, `indexerIds: [-2]` (torrent indexers), `type: "search"`, `categories` chosen from `3030` (audiobook) and `7020` (ebook), `limit: 100`, header `X-Api-Key`, and a 1-minute timeout (`SEARCH_TIME`).
- Maps category ranges `3000`–`3999` to `"audio"` and `7000`–`7999` to `"text"`. If the title names formats of only one kind (`M4B`, `MP3`, `EPUB`, `AZW3` and so on), the title decides instead (`kindOf`). Drops results outside those ranges, results marked with a different protocol and results missing `downloadUrl`.
- Sorts by language, then by `seeders` descending, and keeps the first `10` audio offers and the first `10` text offers. `languageRankOf` puts a release last when a bracketed tag (`[SPA / EPUB]`, `(French Edition)`), a language's own name for itself, or a non-Latin script marks it as another language. An English tag beside it cancels that, and a want written in another language turns the ranking off.
- Sets each release's `id` to `${indexerId}_${guid}`. Strips `apikey` from `downloadUrl` and stores the path + query string in `release.link` so the API key never enters an event.
- Prowlarr can answer with HTTP 200 even when a tracker rejects a login. The adapter compares `/api/v1/indexerstatus` before and after the search, checks the book categories of enabled torrent indexers via `/api/v1/indexer`, and matches recent `/api/v1/history` entries by time, search terms and the requested categories when recorded. Only enabled torrent indexers that can search the requested categories count toward diagnostics. A new pause can reveal a failure even when history shows a successful HTTP response. The adapter makes no extra tracker searches.
- If an indexer failed or was skipped and no offers remain, the desk reports a failed search. If other indexers returned offers, the desk keeps them and displays a search note. If no offers remain and the checks time out or the history cannot confirm a response from every eligible indexer, the desk warns that the search could not be verified. A failure note names the affected indexers without copying the raw diagnostic responses into the event log.
- A search timeout, non-200 status (`401` reports `"The indexer refused its API key"`), or decode error becomes `IndexerFailed`, which `ReleaseSearch` turns into `RecordSearchFailed` rather than crashing the policy.

### Cataloguing wanted works

`Cataloguing` ([`packages/domain/src/Library/Cataloguing.policy.ts`](../../packages/domain/src/Library/Cataloguing.policy.ts)) sets `description: null` if either field is missing. Guessing the missing field from the first catalogue match could put the book in the wrong folder. For a want with both fields, it reacts to `BookWanted`, calls `Metadata.describe` ([`packages/server/src/OpenLibraryMetadata.ts`](../../packages/server/src/OpenLibraryMetadata.ts)), and sends `CatalogueWork` with `shelfmark: null`:

- **Open Library** (`https://openlibrary.org/search.json`): reads five results within 5 seconds (`OPEN_LIBRARY_TIME`). It prefers the one whose title matches exactly, then the first that completes what was asked.
- **Audible as a second source**: if Open Library fails or lists nothing that fits, Audible's catalogue gets 4 seconds (`AUDIBLE_TIME`) and must complete both the title and the author. If that fails too, the work is catalogued under the names it was wanted under, with an empty description. The two timeouts together stay under the platform's 10-second policy backstop.
- **Name completion**: `completes(asked, found)` only accepts a title or author from either source if every normalised word of what the user typed appears in the result (for example, `weir` completes to `Andy Weir`, whereas `Homer` is never replaced by `Ὅμηρος`).
- **Audiobook recording**: uses the ASIN Audible already gave, or queries its catalogue (`https://api.audible.com/1.0/catalog/products`) for an exact normalised title match to get one (Audnexus has no search endpoint), then fetches book metadata and chapters from Audnexus (`https://api.audnex.us/books/<asin>`). This whole lookup has a 30-second timeout (`RECORDING_TIME`) and falls back to `null` on failure.
- None of the three services requires an account, and only title and author are sent.
- `Shelf` ([`packages/domain/src/Library/Shelf.view.ts`](../../packages/domain/src/Library/Shelf.view.ts)) ignores `WorkCatalogued` when `shelfmark === null`, so wanted books stay off the shelf until shelved. Works discovered by a library walk are catalogued with `description: null`.

## Grabs, downloads and seeding

### Grab lifecycle

- **User-only grabbing**: No policy sends `GrabRelease`. A want needs both a title and an author before a grab (`IncompleteBook`). `Want` checks that the book is still wanted, the release has not already been grabbed (`want.grabbed`), and the release is in `want.offers` (otherwise `ReleaseNotOffered`). Offers recorded before `release.link` existed display `"search again to grab it"` on the desk.
- `Want` allocates `GrabId` as `<work>.<want.grabbed.length + 1>` and emits `ReleaseGrabbed`. `Grabbing` sends `StartDownload` to `Grab`, and `Downloading` calls `Downloads.download`.
- [`packages/domain/src/Acquisition/Grab.aggregate.ts`](../../packages/domain/src/Acquisition/Grab.aggregate.ts) enforces monotonic, idempotent transitions:
  - `RecordProgress` only emits when `status` is `"downloading"` or `"stalled"` and `percent > grab.percent`. Progress on a stalled grab transitions it back to `"downloading"`.
  - `RecordStall` only emits when `status === "downloading"`.
  - `RecordPayloadArrived` only emits when downloading or stalled, setting `status: "arrived"` and `percent: 100`.
  - `RecordSeeding` only emits when `status === "arrived"` and `hours > grab.seeded`.
  - `RecordShelved` and `RecordNotShelved` only apply once `payload !== null` and `!isShelved`; duplicate `RecordNotShelved` notes are ignored.
- `ResumeGrab` is accepted whenever `status` is `"downloading"` or `"stalled"`. It emits `GrabResumed`, which triggers `Downloading` to call `Downloads.download` again.
- `AbandonGrab` is accepted whenever `status` is `"downloading"` or `"stalled"`. It emits `GrabAbandoned`, removing the grab from `Wanted.grabs` and causing `Grab` to ignore all future reports from the press watch. It does not touch qBittorrent, and `Want` keeps the release in `want.grabbed` so it cannot be grabbed again on that want.

### qBittorrent adapter and press watch

[`packages/server/src/QBittorrent.ts`](../../packages/server/src/QBittorrent.ts) and [`packages/server/src/QBittorrentDownloads.ts`](../../packages/server/src/QBittorrentDownloads.ts) talk to qBittorrent's Web API:

- Every operation signs in afresh with `DOWNLOADS_URL`, `DOWNLOADS_USERNAME` and `DOWNLOADS_PASSWORD` (15-second timeout per request, `Origin` and `Referer` set to `DOWNLOADS_URL` for qBittorrent 5 CSRF checks, forwarding whatever session cookie qBittorrent sets).
- `GrabTorrents` ([`packages/server/src/GrabTorrents.ts`](../../packages/server/src/GrabTorrents.ts)) keeps each grab's infohash in the `prosody_grab_torrents` table of the cluster's Postgres database, connecting on first use ([ADR 0058](../adr/0058-track-grabs-by-infohash.md)). The runner reaches it through `CLUSTER_DATABASE_URL` and the press through `PROSODY_DATABASE_URL`.
- `Downloads.download`: looks up the torrent in `DOWNLOADS_CATEGORY` by the grab's remembered infohash, falling back to the legacy `grab` tag for older torrents.
  - If a torrent already exists, sends `POST /api/v2/torrents/start` and `POST /api/v2/torrents/reannounce` (recording its hash if matched by tag).
  - Otherwise, fetches `.torrent` bytes from Prowlarr via `torrentOf(release.link)` and computes the infohash with `infoHashOf` ([`packages/server/src/TorrentInfoHash.ts`](../../packages/server/src/TorrentInfoHash.ts)). If that torrent is already in `DOWNLOADS_CATEGORY`, remembers its hash and resumes it.
  - Failing that, remembers the hash and uploads the bytes to `POST /api/v2/torrents/add` with `category = DOWNLOADS_CATEGORY` (default `"books"`) and no tags. The row is retained if the upload fails so a lost reply cannot orphan an accepted torrent; category-scoped lookups keep unmatched rows inert.
  - Any failure becomes `DownloadsFailed`, which `Downloading` records as a stall via `RecordStall`.
- `watchDownloads` ([`packages/press/src/Watch.ts`](../../packages/press/src/Watch.ts)) runs every minute (`Schedule.spaced("1 minute")` in [`packages/press/src/Press.ts`](../../packages/press/src/Press.ts)). If `DOWNLOADS_URL` is empty (`isSetUp` is false), it returns immediately. Otherwise it lists torrents in `DOWNLOADS_CATEGORY`, matches each to its grab(s), and reports progress, stalls, arrival and seeding hours.
- Matching loads remembered hashes once per watch and checks each torrent's `hash`, then its `infohash_v1` (for hybrid torrents listed under a v2 hash on libtorrent 2), then a legacy `GrabId` tag (`grabOf`). Matches via `infohash_v1` or tag save the torrent's live `hash` for future checks, and every grab mapped to a shared hash receives updates.
- Stall conditions (`stallOf` in `QBittorrent.ts`):
  - `error` -> `"qBittorrent reports an error with it"`
  - `missingFiles` -> `"qBittorrent can't find its files"`
  - `stoppedDL` or `pausedDL` -> `"It was stopped in qBittorrent"`
  - `stalledDL`, `metaDL` or `forcedMetaDL` with `now - max(last_activity, added_on) >= 1800` (30 minutes) -> `"Nothing has come for half an hour"`
- When `progress >= 1`, `payloadOf` strips `save_path` from `content_path` to produce the relative payload path, and `hours` is `Math.floor(seeding_time / 3600)`.

### Seeding gate and release

- `OBLIGATION` (`{ hours: 72, days: 30 }`) lives in [`packages/domain/src/Acquisition/ReleasePayload.command.ts`](../../packages/domain/src/Acquisition/ReleasePayload.command.ts) so the domain aggregate and the web desk share one constant.
- `ReleasePayload` rejects with `NotArrived({ status })` while the grab is `"downloading"` or `"stalled"`, with `StillObligated({ hours })` until `grab.seeded >= OBLIGATION.hours`, and with `NotDownloading` for `"none"` / `"abandoned"`.
- On `PayloadReleased`, `Releasing` ([`packages/domain/src/Acquisition/Releasing.policy.ts`](../../packages/domain/src/Acquisition/Releasing.policy.ts)) calls `Downloads.remove`, which deletes the torrents matching the grab's remembered infohash or its older tag using `deleteFiles: "false"`. If the grab had a tag or no remembered hash, it also sends `POST /api/v2/torrents/deleteTags` to clear the tag from qBittorrent's sidebar, logging a warning if that fails. It then forgets the hash.

## Shelving

### Claiming a shelfmark

On `PayloadArrived`, `Shelving` ([`packages/domain/src/Library/Shelving.policy.ts`](../../packages/domain/src/Library/Shelving.policy.ts)):

1. Resolves the shelfmark (`shelfmarkFor`): uses `work.shelfmark` if set, else `shelfmarkOf(work.author, work.title)` ([`packages/domain/src/Library/Shelfmark.ts`](../../packages/domain/src/Library/Shelfmark.ts), which replaces `:` with ` -`, strips path-unsafe characters, and collapses whitespace), else falls back to `wants.get(work)` + `metadata.describe` for works created before `Work` stored title/author. If either folder name is empty after cleaning, shelving records `PayloadNotShelved` before claiming a shelfmark.
2. Sends `ClaimShelfmark({ work })` to `ShelfmarkClaim` ([`packages/domain/src/Library/ShelfmarkClaim.aggregate.ts`](../../packages/domain/src/Library/ShelfmarkClaim.aggregate.ts)), keyed by the shelfmark. The first work to claim a shelfmark owns it; later claims receive `ShelfmarkTaken({ work: owner })`.
3. Calls `Stacks.shelve` ([`packages/server/src/PressStacks.ts`](../../packages/server/src/PressStacks.ts) -> `POST http://prosody-press:3000/shelve`) with the owning `work` id. If an ebook is already on the shelf and you grab its audiobook, the audiobook is shelved under the existing work's id so the two pair.

### Copying files in the press

- The press mounts `PROSODY_LIBRARY` writable (as its sole writer) and `PROSODY_DOWNLOADS` read-only at `/downloads` ([`packages/press/src/Press.ts`](../../packages/press/src/Press.ts)).
- `POST /shelve` persists the request to `<COPIES>/.pending/<grab>.shelve.json` ([`packages/press/src/Pending.ts`](../../packages/press/src/Pending.ts)) and enqueues it on `pending.shelving`, separate from `pending.waiting` so shelving does not wait behind alignment or copying.
- `Stacks.shelve` ([`packages/press/src/Stacks.ts`](../../packages/press/src/Stacks.ts)):
  1. Checks that the library responds within 8 seconds (`MOUNT_TIME`), contains both `ebooks` and `audiobooks`, and that `/downloads` responds within 8 seconds. Failures return `StacksUnavailable`.
  2. Validates that `payload` is non-empty with no `..` segments and that `shelfmark` has exactly two clean segments (`<Author>/<Title>`). Violations return `Unshelvable`.
  3. Searches the payload (single file or recursively if a directory) for `.epub` (`text`) or `.m4b` (`audio`). Requires exactly one match; 0 or more than 1 returns `Unshelvable`.
  4. Targets `<library>/<ebooks|audiobooks>/<Author>/<Title>/<Title> - <Author>.<ext>`. If a file with that extension already exists in the folder with the same name and byte size, it is treated as an already-completed copy; otherwise returns `Unshelvable`.
  5. Copies to `.<file>.part` and renames to `<file>` so a library walk never sees a partial file. Any filesystem `PlatformError` becomes `StacksUnavailable`.
- **Outcomes in `Press.ts`**:
  - **Success**: sends `RecordShelved` (retried up to 30 times every 10 seconds via `persistently`), immediately runs `walk()`, and removes the `.pending` file.
  - **`StacksUnavailable`**: logs a warning, sends `RecordNotShelved`, keeps the `.pending` file on disk, and forks a 5-minute delay to re-enqueue the request so other shelving requests behind it are not blocked.
  - **`Unshelvable`**: sends `RecordNotShelved` via `persistently` and removes the `.pending` file (permanent failure).

## Known limits

- [Older wants](../issues/0022-older-wants.md) can lack a link to an existing shelf work. The desk checks the shelf and visible grabs alongside the editions recorded on the want. If a different holder gains another edition by hand, the desk reflects it from the shelf and the next search updates the want.

- **Search diagnostics** depend on the most recent 100 query records and two snapshots of paused indexers. Concurrent searches for the same words can share a history match. A pause that ends before the second check can go unseen. A query limit can also leave no record. Without enough evidence, an empty search shows a warning.

- **Payload outside save path** ([`docs/issues/0001-payload-outside-save-path.md`](../issues/0001-payload-outside-save-path.md)): `payloadOf` in `QBittorrent.ts` returns `""` when `content_path` does not start with `save_path`, causing shelving to fail permanently as `Unshelvable`.
- **Failed release is not retried** ([`docs/issues/0007-released-payload-not-retried.md`](../issues/0007-released-payload-not-retried.md)): `ReleasingLive` logs a warning and finishes if `Downloads.remove` fails. Because `Grab` is already `"released"`, the torrent remains in qBittorrent until removed by hand.
- **Desk commands lost offline** ([`docs/issues/0011-desk-commands-lost-offline.md`](../issues/0011-desk-commands-lost-offline.md)): Unlike reading places, desk commands (`Wants.ts`, `Correcting.ts`, `Grabs.ts`) are not queued offline; the desk disables its controls while offline, and a response lost mid-request shows an error and must be sent again.
- **Re-wanting the same `WorkId` loses its catalogue entry in `Wanted`**: `WantWithdrawn` removes `catalogue[work]` from `Wanted`. If `WantBook` is later sent for that same `WorkId`, `Work.aggregate.ts` ignores `CatalogueWork` because `work.catalogued` is already `true` and `shelfmark` is `null`. (A book that is not on the shelf gets a fresh `WorkId` each time the desk wants it, so it does not hit this. A shelved book wanted again for its missing edition does, and the desk then shows the names it was wanted under.)
- **Resuming on qBittorrent 4**: `QBittorrentDownloads.ts` calls `/api/v2/torrents/start` when resuming an existing torrent, which is a qBittorrent 5 endpoint (qBittorrent 4 used `/api/v2/torrents/resume`).
