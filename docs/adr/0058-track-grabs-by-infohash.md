# Track a grab's torrent by its infohash, not by a tag

## Decision

- **No tags:** `add` in `packages/server/src/QBittorrent.ts` uploads each torrent under `DOWNLOADS_CATEGORY` with no tags.
- **Hash derived from the file:** `infoHashOf` in `packages/server/src/TorrentInfoHash.ts` slices the raw top-level `info` dictionary from the `.torrent` bytes and hashes it without re-encoding. Version 1 and hybrid torrents hash with SHA-1; pure version 2 torrents use the first 40 hex digits of SHA-256. Hybrid torrents also carry that truncated SHA-256 as `alternate`.
- **Mapping stored in Postgres:** `GrabTorrents` in `packages/server/src/GrabTorrents.ts` stores one lowercase hash per `GrabId` in `prosody_grab_torrents`, shared by the runner (`CLUSTER_DATABASE_URL`) and the press (`PROSODY_DATABASE_URL`). Connections open lazily on first use, and `packages/domain` remains unaware of hashes.
- **Category-scoped lookups, row kept on upload:** `Downloads.download` writes the `(grab, hash)` row before uploading and leaves it in place if `torrents/add` fails. Every stored-hash lookup in `download` and `remove` filters by `DOWNLOADS_CATEGORY`, so an unmatched row cannot touch torrents in any other category. `Downloads.remove` deletes the row only after removing the torrent.
- **Shared hashes report to every grab:** `GrabTorrents.all` groups every grab mapped to a hash so `watchDownloads` reports progress, arrival and seeding hours to all of them.
- **Legacy tag fallback:** Torrents not matched by a remembered hash fall back to their `GrabId` tag (`grabOf`), whose hash is then saved for subsequent checks. Releasing a tagged torrent also calls `torrents/deleteTags` to remove the old tag from qBittorrent's sidebar.

## Why

- qBittorrent displays every tag in its sidebar and keeps empty tags even after torrents are deleted, so per-grab tags cluttered the sidebar with opaque ids.
- A torrent's infohash is deterministic before upload and never changes, so Prosody needs no per-grab metadata inside qBittorrent.
- qBittorrent builds on libtorrent 1.2 index hybrid torrents by their v1 SHA-1 hash, while libtorrent 2 builds index them by their truncated v2 SHA-256 hash. Querying both hashes during `download` and checking `infohash_v1` in `watchDownloads` covers both builds and updates the stored hash once matched.
- Keeping the row when `torrents/add` fails avoids orphaning a grab when qBittorrent accepted the torrent and the watch already recorded arrival before the HTTP reply was lost. Scoping hash lookups to `DOWNLOADS_CATEGORY` makes stale rows harmless.
- Reusing the cluster's Postgres keeps client-specific hashes out of domain events while remaining reachable from both the runner and the press. Table creation runs under `pg_advisory_xact_lock` so both services can initialize concurrently without racing on `CREATE TABLE IF NOT EXISTS`.

## Consequences

- If two grabs share the same torrent (for example, re-grabbing a torrent already in `DOWNLOADS_CATEGORY`), both receive progress and seeding updates and reach the seeding obligation together. Releasing either removes the torrent; releasing the second finds no torrent and simply removes its row.
- Moving a Prosody-managed torrent to another qBittorrent category detaches it from watching, resuming and releasing, matching how `watchDownloads` already scopes to `DOWNLOADS_CATEGORY`.
- Abandoned grabs leave their rows in `prosody_grab_torrents`; because `Grab` ignores events after abandonment and lookups are category-scoped, those rows are inert.

## What breaks if you change this

- Re-encoding the `info` dictionary instead of hashing the original slice produces a different hash for non-canonical `.torrent` files, causing grabs to go unmatched.
- Dropping hybrid `alternate` / `infohash_v1` matching leaves hybrid grabs stuck at 0% on libtorrent 2 builds.
- Dropping the `grabOf` tag fallback orphans torrents added before this change.
- Removing the `DOWNLOADS_CATEGORY` filter on stored-hash lookups lets stale rows resume or remove unrelated torrents in other categories.
- Connecting eagerly during layer construction makes `pnpm run plan` attempt to reach Postgres from the host.
- Omitting `PROSODY_DATABASE_URL` from `Press` breaks `watchDownloads` so grab progress stops updating.
