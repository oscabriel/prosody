# Build an author's page from one catalogue, and only enrich it from another

## Decision

**Where a page comes from**

- **Two plain routes:** `GET /catalogue/authors/<id>` reads an author by id, and `GET /catalogue/authors/resolve?name=` finds one by name ([`packages/server/src/CatalogueRoutes.ts`](../../packages/server/src/CatalogueRoutes.ts)). Both are for admins only and answer `404` when no catalogue knows the author. Nothing they return is stored in the model, as with the search in [ADR 0060](0060-catalogue-search-and-release-hygiene.md).
- **The id names the source:** `hc-`, `ol-` and `au-` ids are read from Hardcover, Open Library and Audible. One catalogue supplies the whole list of books. Lists from two catalogues are never merged.
- **Audible only enriches Open Library:** on an `ol-` page, an Audible recording whose title matches a listed book can add its series, its release date and a missing cover. A recording that matches nothing is dropped. Audible gets 1.5 seconds after Open Library has answered (`ENRICHING_TIME` in [`packages/server/src/Catalogue.ts`](../../packages/server/src/Catalogue.ts)), and the page is shown without it if it is late or fails.
- **Open Library's list comes from its search:** `/search.json?author_key=` is sorted by number of editions and cut at 50. The author's record supplies only the name, biography and photo. Books listed only in other languages are dropped, unless that would leave none.
- **Finding a name:** Hardcover is asked first when it has a key, then Open Library, then Audible. The name must match word for word, in any order.
- **Remembered for 6 hours:** complete author pages stay in memory for 6 hours (`AUTHOR_REMEMBERED_FOR`). An Open Library page returned without Audible enrichment is kept for only 5 minutes (`SHORT_AUTHOR_REMEMBERED_FOR`), and failures or missing authors are never cached.
- **Aliases stay attached:** Open Library alternate names travel in `aliases` on `AuthorBibliography` so a book shelved under a pen name or middle initial (such as "Iain M. Banks" versus "Iain Banks") still matches the shelf and reuses its `WorkId`.

**How the books are grouped**

- `classifyAuthorWorks` ([`packages/server/src/AuthorWorks.ts`](../../packages/server/src/AuthorWorks.ts)) is a pure function. It removes repeated titles and puts each book in a series, in **Standalone**, or in **Compilations & extras**.
- A book in several series goes under the numbered one that most of the author's books share.
- Box sets, omnibuses and positions such as `1-3` are compilations. Study guides, summaries and samplers are extras.

**On the page**

- `/desk/author/<id>` is the page. `/desk/author?name=` looks the name up, then replaces itself in the history with the id's address.
- Author names link there from the desk, and from the shelf for admins who are online. For everyone else they stay plain text.
- **Find offers** keeps the admin on the page. The button reads **Adding…** until the want appears in the `Wanted` view, and the toast offers **View on desk**.
- The buttons wait until both the shelf and the wants have loaded (`isLibraryReady` in [`packages/web/src/CatalogueMatch.ts`](../../packages/web/src/CatalogueMatch.ts)). An empty shelf counts once the model has answered.

## Why

- Two catalogues spell titles and number series differently. Merging their lists shows the same book twice, and an admin could want both.
- Audible lists recordings, so its list alone misses books that were never narrated and repeats those narrated twice. Its series data is better than Open Library's, which is why it is worth asking.
- Open Library's `/authors/<id>/works.json` has no useful order and no language, edition count or first year. For a prolific author the first 50 entries can be translations and fragments.
- A shelved book carries an author's name and no catalogue id, so its link has to be looked up by name.
- A guess at the wrong author looks like a correct page. "Author not found" is easier to act on.
- The want reaches the page a moment after the command is accepted. Without the waiting state, a second click in that gap would mint a second `WorkId`.

## What breaks if you change this

- Adding unmatched Audible recordings to an Open Library page lists translations and repeated editions as separate books.
- Raising `CATALOGUE_TIME` or `ENRICHING_TIME` can push a lookup that falls back from Hardcover past the browser's 12-second timeout.
- Keeping failures in the cache hides an author for 6 hours after a short outage.
- Freeing the button when the command is accepted, before the `Wanted` view has caught up, lets a second click add the book twice.
- Putting an author link inside a card's link to its book is invalid HTML. Browsers split the nested links, and neither behaves as written.
- Leaving `/desk/` out of `Worker.ts` or `/desk/author` out of `ROUTED` in [`packages/server/src/Page.ts`](../../packages/server/src/Page.ts) makes a reload of the page fail offline or return 404.
