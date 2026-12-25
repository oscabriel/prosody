---
title: Add books
summary: How to organise your library folders so Prosody discovers, pairs and shelves your books.
section: Set up
order: 6
---

Prosody discovers shared library books by scanning (walking) your library directory: place a file in the right folder and it appears on everyone's shelf. Individual readers can also save articles, PDFs, plain text and Markdown privately using **Add to Prosody** on the shelf.

## Folder layout

Point `PROSODY_LIBRARY` at a directory with two top-level folders, `ebooks` and `audiobooks`, each nested two levels deep by author and title:

```
library/
  ebooks/
    Herman Melville/
      Moby-Dick/
        moby-dick.epub
  audiobooks/
    Herman Melville/
      Moby-Dick/
        moby-dick.m4b
```

A book's identity in the library (its shelfmark) is `<Author>/<Title>`. When the exact same `<Author>/<Title>` exists under both `ebooks` and `audiobooks`, Prosody pairs the text and audio and starts syncing them.

The filenames inside each title folder do not matter. If a folder holds more than one file of the same type, Prosody picks the first one alphabetically.

## Supported editions

| Edition | File type | Folder |
|---|---|---|
| Text | `.epub` | `ebooks/<Author>/<Title>/` |
| Audio | `.m4b` (AAC-LC or MP3) | `audiobooks/<Author>/<Title>/` |
| Pages | `.pdf` | `ebooks/<Author>/<Title>/` |

- **Single editions work on their own.** An EPUB opens to read, an M4B plays by its chapters, and a PDF opens one page at a time.
- **EPUB beats PDF.** If a title folder under `ebooks/` contains both an `.epub` and a `.pdf` (with no audiobook), Prosody uses the EPUB.
- **Unsupported formats.** MOBI files, comic archives (CBZ and CBR) and loose folders of MP3s are ignored.

## Discovery and syncing

The press scans the entire library when it starts and every five minutes after that. Any new folder appears on the shelf on the next pass:

- A **pair** (EPUB and M4B) opens to read or listen within seconds, and starts syncing automatically. On the shelf it shows `Syncing…` until the press finishes. See [Syncing a book](/docs/syncing-a-book).
- A **single-edition book** (called an edition alone in the [Glossary](/docs/words)) is built into a reading copy automatically. On the shelf it shows `Copying…` until the copy is ready, then opens to read (EPUB or PDF) or listen (M4B).

## Your files stay untouched

For books already in your library, Prosody never moves, renames or modifies them. Everything it generates (marked text, rendered PDF pages, covers, timelines and audio copies) is written to `PROSODY_COPIES`, separate from your library.

A library on a network share (such as NFS or SMB) is supported. If the share is temporarily unavailable during a scan, the press logs the unreadable folders and the shelf keeps what it already knows until the next successful pass.

## Mismatched folder names

If the author or title folder is spelled differently under `ebooks/` and `audiobooks/`, Prosody treats them as two separate single-edition books. Rename one folder so both shelfmarks match exactly, and the next scan pairs them.

## The desk (admins only)

**The desk** (visible to admins next to **The shelf** in the top bar, or on the **Desk** tab at the bottom on a phone) lets you keep a list of books you want. Type a title or an author and press **Search**. Prosody searches Open Library and Audible, or Hardcover if your host has a key for it.

Each book in the results shows where it stands:

- **Find offers** adds the book to your **Wants**. Choose **Ebook**, **Audiobook**, or **Both** (the default) beside the search box first.
- **Find audiobook** or **Find ebook** appears when your shelf has only one edition. It asks for the other one and keeps the two together.
- **Wanted** means the book is already on your list, and **On shelf** means you have both editions.

Choose an author's name in the results, on a want or on your shelf to open their page. It lists their books by series, then the standalone books, then **Compilations & extras**. The buttons work as they do in the search results, and you stay on the page as you add books. Catalogues differ, so a page can miss a book or leave out its series.

If the search does not list your book, choose **Enter title and author manually**, fill in a title, an author, or both, then click **Want it**.

If you enter only an author by hand, you can browse offers for several books. Once you find the one you want, use **Correct the title** to add its title before you grab an offer. If you started with a title alone, add the author the same way. **Search again** uses the details you saved. You can edit them until the book is shelved, or click **Withdraw** and confirm to remove the want.

The desk groups ebook and audiobook offers separately. You choose each offer yourself. If you want both and the EPUB arrives first, the desk shows **Needs audiobook**. **Search again** then looks only for the audiobook. A PDF does not take the place of the EPUB for synced reading.

Use **Change format** to update which editions you want at any time. **Fulfilled** means all the editions you asked for are on the shelf. You can still follow the progress of syncing on the shelf.

If you already have the ebook or audiobook, you can also choose **Want audiobook** or **Want ebook** on your shelf.

The desk can also be configured to fetch books through external services you run yourself. That integration is optional and disabled by default. See [`docs/acquiring/README.md`](https://github.com/oscabriel/prosody/blob/main/docs/acquiring/README.md) if you want to enable it.

### Watch an author

Choose **Watch author** on an author's page to hear about their new books. Prosody checks the catalogue once a day and lists what it finds under **New releases** on the desk's **Watching** tab, marked **Out now** or **Upcoming**. Books already listed when you start watching do not count as new.

**Find offers** adds a new release to your wants, and **Dismiss** takes it off the list for good. Prosody never adds a book by itself. To stop, choose **Watching** on the author's page or **Stop watching** on the desk, then confirm.

## Personal imports

Choose **Add to Prosody** on the shelf. Under **Link**, paste a public article address and choose **Preview**. Check the excerpt and source, then choose **Save to shelf**. Prosody saves a snapshot, so you can still read it if the page changes or disappears. The preview shows how many images Prosody could download. A damaged image may still fail to display. If an image cannot be downloaded, Prosody keeps any caption or description it can read.

The host opens the link without your browser cookies. If the preview fails, choose **Paste the text instead**. If it opens but misses part of the article, choose **Back to edit**, then **Text or file**. You can also start with **Text or file** to paste plain text or Markdown, or pick a `.txt`, `.md` or `.pdf` file.

### PDFs

Prosody takes the text out of a PDF so you can change the text size, search it and listen to it. It also keeps a picture of every page and uses the first as the cover. If the file does not name its author, you can type one before you preview. Tables, charts and equations may be jumbled or missing in the text, so choose **Show the original page** in the book menu (**···**) to see the page you are on.

A PDF can be up to 20 MB and 300 pages. It needs to contain text already. Prosody cannot read scans yet, and it cannot open a PDF locked with a password.

This is only for PDFs you add privately. A PDF in the shared library still opens one page at a time.

### How personal imports work

- **Share from another app.** On Android, Prosody appears in the share menu once it is installed. On an iPhone or iPad, a shortcut can share links the same way. See [Sharing to Prosody](/docs/phone-and-offline#sharing-to-prosody).
- **Preview before saving.** Prosody shows the inferred title, optional byline and source, an excerpt and the sentence count before adding the item to your shelf.
- **Private to your account.** Personal imports live outside the shared library folders and are visible only to the reader who saved them. Other accounts on the host, including admins, cannot see or open them.
- **Same reading room.** Once prepared, a personal import opens in the reading room with typography controls, paginated or scroll layouts, in-book search, offline keeping and cross-device reading places. Filter chips on the shelf let you narrow down to **Books**, **Articles**, **Posts** or **Documents**.
- **Removing an import.** Open the book menu (**···**) inside a personal import and choose **Remove from shelf…** to revoke access, remove it from your shelf and nightstand, clear any kept copy on your device and delete its files on the host.
