# Search outside catalogues over HTTP, and judge a release by its title

## Decision

**Searching for a book**

- **A plain route, not a model read:** the desk asks `GET /catalogue/search?q=` ([`packages/server/src/CatalogueRoutes.ts`](../../packages/server/src/CatalogueRoutes.ts)). It is for admins only, and nothing it returns is stored in the model. The shared shapes are in [`packages/domain/src/Library/Catalogue.ts`](../../packages/domain/src/Library/Catalogue.ts).
- **Works with no account:** `Catalogue` ([`packages/server/src/Catalogue.ts`](../../packages/server/src/Catalogue.ts)) asks Open Library and Audible together (6 seconds each, `CATALOGUE_TIME`) and merges books with the same title and author. With `HARDCOVER_API_KEY` set it asks Hardcover first (4 seconds, `HARDCOVER_TIME`), and falls back to the other two if Hardcover fails, keeping worst-case latency inside the browser's 12-second timeout.
- **Cover images:** Cover URLs returned in search results are restricted to four HTTPS hosts and rendered with `no-referrer`, though the admin's browser fetches those thumbnails directly from the catalogue CDN.
- **Remembered for 15 minutes:** a good answer is kept in memory under the query with its case and spacing evened out. A failure is never kept. The search fails only when neither Open Library's books nor Audible answered.
- **Sent only on submit:** the desk searches when the admin presses Enter or **Search**, never while they type.

**Wanting a book that was found**

- `catalogueMatcherOf` ([`packages/web/src/CatalogueMatch.ts`](../../packages/web/src/CatalogueMatch.ts)) compares each result with the shelf and the wants: first by exact shelfmark, then by title and author with case, accents and punctuation removed (`comparableName`).
- A book on the shelf with one edition is wanted under the `WorkId` it already has, and only for the edition it lacks. A book already wanted links to its want. Any other book gets a new `WorkId`.
- The two-field form stays, behind **Enter title and author manually**.

**Looking up a wanted book**

- `OpenLibraryMetadata` ([`packages/server/src/OpenLibraryMetadata.ts`](../../packages/server/src/OpenLibraryMetadata.ts)) reads five Open Library results in 5 seconds, then tries Audible for 4 seconds if none fits. If both fail, the book keeps the names it was wanted under. This replaces the single 8-second lookup in [ADR 0012](0012-catalogues-asked-once.md) that failed the policy.

**Judging a release**

- `kindOf` ([`packages/server/src/ProwlarrIndexer.ts`](../../packages/server/src/ProwlarrIndexer.ts)) corrects the indexer's category when the title names formats of only one kind, such as `M4B` or `EPUB`. A title that names both kinds or neither keeps the category. A result outside the book categories is still dropped.
- `languageRankOf` moves releases marked as another language below the rest, before the limit of ten per kind is applied. It hides nothing, and it does not apply when the want is itself written in another language.

## Why

- Catalogue answers are other people's data and change daily. Storing them as events would fill the model with books nobody wanted, and views cannot be rebuilt cheaply ([issue 0004](../issues/0004-views-cannot-be-rebuilt.md)).
- Typing two fields by hand led to misspelt wants, and misspelt wants find no offers. Choosing a result sends the catalogued names.
- Giving a shelved book a new `WorkId` leaves its second edition to be matched by folder name later. Reusing the id keeps the pair together from the start.
- Hardcover has better series data but needs a key, so it cannot be required.
- The key is read by the Api, so it never reaches the browser.
- Indexers often file an audiobook under ebooks, or the reverse. The title is written by whoever made the release and is usually right about the format.
- Language marks are guesses. Ranking a wrong guess lower costs a scroll, and hiding it would lose the book.
- The platform retries a policy that fails within 10 seconds. Two lookups of 5 and 4 seconds finish inside that time, and an unlisted book no longer waits on retries.

## What breaks if you change this

- Searching on every keystroke sends a request to each catalogue per letter, and they start refusing the host.
- Keeping failures in the cache turns a short outage into 15 minutes without search.
- Matching on the title alone takes one author's book for another's, and adds an edition to the wrong work.
- Offering **Find offers** before the shelf and the wants have loaded mints a second `WorkId` for a book that is already there.
- Raising the two metadata timeouts past 10 seconds together puts the lookup outside the policy's retry window.
- Leaving `HARDCOVER_API_KEY` out of the `Api` environment in [`packages/server/src/Api.ts`](../../packages/server/src/Api.ts) makes the search use the other catalogues with no error.
- Adding `opus` as a bare audio word files every title containing "Magnum Opus" as an audiobook. It counts only alone in brackets or between slashes.
