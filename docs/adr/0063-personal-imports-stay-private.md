# Personal imports stay private to their reader

## Decision

**Identity and ownership**

- **Disjoint work ids:** every personal import receives a `PersonalWorkId` matching `w-p<12 hex>` ([`packages/domain/src/Import/Import.id.ts`](../../packages/domain/src/Import/Import.id.ts)). It satisfies `WorkId` and `ReadingId` (`<readerId>:<workId>`) while remaining disjoint from shared library work ids (`w-<12 hex>`).
- **One aggregate per reader and work:** `PersonalImport` ([`packages/domain/src/Import/PersonalImport.aggregate.ts`](../../packages/domain/src/Import/PersonalImport.aggregate.ts)) is keyed by `ImportId` (`<readerId>:w-p<12 hex>`). `SaveImport` and `RemoveImport` check `asReader` before any state check or no-op, and the `Imports` view ([`packages/domain/src/Import/Imports.view.ts`](../../packages/domain/src/Import/Imports.view.ts)) checks `asReader` on every read and watch. An admin's role alone grants no access to another reader's imports.
- **Opaque lifecycle facts in events:** `PersonalImport` events record only upload id, format, kind, byte count, digest, revision, section/sentence counts, timestamps and status. Raw source text, titles, bylines, sources and excerpts stay in removable files under the reader's private folder so removal can erase them.
- **Outside the shared library:** personal imports never enter `Work`, `ShelfmarkClaim`, `Shelf`, `Wanted`, catalogue lookups or the library walk.

**Upload, preparation and file access**

- **The press owns private storage:** `Api` authenticates the caller first, enforces a bounded upload size on `POST /imports/upload` ([`packages/server/src/ImportRoutes.ts`](../../packages/server/src/ImportRoutes.ts)), derives the reader from the session and forwards the payload to the internal press (`POST /imports/stage`). `PersonalImports` ([`packages/press/src/PersonalImports.ts`](../../packages/press/src/PersonalImports.ts)) enforces per-reader and host quotas, binds retry keys to the reader, stores originals separately from rebuildable copies under `/copies/.private/` and converts plain text and Markdown into safe sentence-marked XHTML using [`packages/aligner/src/Document.ts`](../../packages/aligner/src/Document.ts).
- **Space for previews:** The press reserves the size of the finished import, including originals, copies of images and sidecar files. It serializes admission and publication and checks the limits again before writing. The staged upload and its finished copy can briefly coexist during publication.
- **Separate authenticated file route:** `GET`/`HEAD /private/<work>/<file>` checks the session, checks live ownership against `PersonalImport` and serves only declared reading-copy files from `/copies/.private/copies/<reader>/<work>/` with `cache-control: private, no-cache`. Unknown works, other readers' works, non-served sidecars (`meta.json`, `sentences.json`) and traversal paths all answer with the same `404 Not Found`. `GET /imports/meta` loads display metadata for the signed-in reader's active imports in one batch.
- **Removal revokes access first:** `RemoveImport` emits `ImportRemoved`, hiding the entry from `Imports`, rejecting stale `SaveImport` and late press reports, clearing `Reading` (`Place` and `Nightstand`) via `ClearReading` and asking the press to reclaim copies, originals and staged uploads idempotently. The transaction that removes a reader also records the reader ID in `prosody_reader_cleanups`. The API retries cleanup until the press returns 204. The press keeps an empty directory under `.private/removed` for each removed ID so late requests cannot recreate imports or narration after a restart.

## Why

- The shared library shelf assumes household books every signed-in reader may open, which is the wrong default for saved essays, notes or personal documents.
- Keeping `w-p<12 hex>` disjoint from `/copies/w-<12 hex>` prevents the shared copy handler from ever serving private files even if a caller guesses an id.
- Keeping raw text and display metadata out of event history avoids retaining deleted personal content in Postgres streams.
- Checking live `PersonalImport` state before serving `/private/` revokes access the moment `RemoveImport` commits, even while disk cleanup is still running.

## What breaks if you change this

- Widening `WORK` in `packages/server/src/Copies.ts` to match `w-p` exposes private work ids on the shared `/copies/` route.
- Allowing admins past `asReader` in `PersonalImport`, `Imports` or `ImportRoutes` lets an admin read another reader's private documents.
- Exposing `meta.json` or `sentences.json` in `SERVED` leaks private sidecar metadata or internal sentence tables directly over HTTP.
- Skipping `ClearReading` on `ImportRemoved` leaves stale nightstand entries and places pointing at deleted imports.
