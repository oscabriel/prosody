# An author watch shows new releases and never fetches them

## Decision

**What a watch is**

- **One stream per author:** the `AuthorWatch` aggregate ([`packages/domain/src/Acquisition/AuthorWatch.aggregate.ts`](../../packages/domain/src/Acquisition/AuthorWatch.aggregate.ts)) is keyed by the catalogue's author id and shared by every admin. `WatchAuthor`, `UnwatchAuthor` and `DismissAuthorRelease` are for admins only.
- **Only later books are new:** `WatchAuthor` carries the key and normalised title of every book on the author's page, compilations included. A book counts as new when neither its key nor its title is known.
- **A release is announced once:** a recorded release joins the known keys and titles, so a dismissed one never comes back. Stopping a watch and starting it again takes a fresh baseline.

**Who checks**

- **The press checks once a day:** `watchAuthors` ([`packages/press/src/AuthorWatch.ts`](../../packages/press/src/AuthorWatch.ts)) first runs 5 minutes after the press starts, then every 24 hours. It reads one author at a time with a 2-second pause, and one author's failure does not stop the rest. It looks at series and standalone books only.
- **It uses the author page's catalogue code:** the press builds the same `Catalogue` service as the Api, so it receives `HARDCOVER_API_KEY` too. It builds the service in its outer setup and passes it into `host.run`.
- **Old books are skipped:** a book dated more than a year before the year the watch began is never announced.
- **An upcoming book is announced again when it is out:** the press compares release dates with the current UTC date and records the change as `promoted`. Each upcoming entry keeps its normalised title and stored release date so a slow catalogue reply with a missing date does not promote it early, and a changed catalogue key still promotes the original entry. With nothing new or promoted, nothing is recorded.

**What an admin sees**

- **An inbox on the desk:** the **Watching** tab lists new releases and watched authors, and a strip above the wants counts the releases.
- **Nothing is wanted or grabbed for you:** **Find offers** sends `WantBook`, then `DismissAuthorRelease` once the want is accepted. It reuses the `WorkId` of a book on the shelf, also when that book is filed under one of the author's other names. Grabbing an offer stays a separate choice.

**Where it is stored**

- **`Wanted` gained `watches` without a version bump:** `AuthorWatch` is a new source of an existing `keyOf` view, and older snapshots decode `watches` as empty.
- **The press reads a view of its own:** `WatchedAuthors` and `RecordAuthorReleases` are served on `/press` only. Neither is in `ReaderApi` or `ReaderHttp`.

## Why

- A watch that grabbed books would spend an admin's tracker standing on a wrong match or an unwanted edition. A list to look over costs nothing to ignore.
- Catalogues give the same book different keys over time, so a key alone would announce old books again. Titles catch those.
- Catalogue lists are cut by popularity. An old book that rises into the list would look new without the date check.
- The author page already settles which catalogue is asked and how a list is cleaned. A second reader of those catalogues would disagree with it.
- Dismissing before the want is accepted would lose the release if the want failed.

## What breaks if you change this

- Bumping `version` on `Wanted` empties the desk, because a `keyOf` view cannot be rebuilt ([issue 0004](../issues/0004-views-cannot-be-rebuilt.md)).
- Adding `Session` to `WatchedAuthors` locks the press out, because it has no session. Serving the view or `RecordAuthorReleases` through the relay lets anyone who can reach it read or write them.
- Calling `yield* Catalogue` inside `host.run` fails when the press starts, because the service is not in that context.
- Removing the title check announces a book again whenever its catalogue key changes.
- Sending `WantBook` or `GrabRelease` from the press turns a suggestion into a download.

## Known limits

- A book the catalogue already lists when the watch begins, upcoming ones included, is part of the baseline and is never announced.
- The same author under two catalogues has two ids, so they can be watched twice and the same new book can appear under both.
- A watch follows one catalogue and its top-popularity window (100 books on Hardcover, 50 on Open Library). A brand-new book by a prolific author outside that window, or absent from that catalogue, is not announced.
- An Open Library book first discovered on a day when Audible enrichment times out has no release date to store, so it is listed as **Out now**.
