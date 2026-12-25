# Read a private PDF as text and keep its pages as pictures

## Decision

A reader can add a PDF of up to 20 MB and 300 pages under **Text or file** in **Add to Prosody**. The browser sends the file as it is to `POST /imports/pdf`, with the title in a header.

`pdftotext -bbox-layout` gives the press every word with its position. [`PdfLayout.ts`](../../packages/aligner/src/PdfLayout.ts) reads that output and [`PdfText.ts`](../../packages/aligner/src/PdfText.ts) rebuilds the text from it:

- It detects two-column pages and puts the lines in order itself.
- It joins paragraphs across columns and pages, and words split at a line end.
- It leaves out running headers and footers, page numbers, contents pages, chart labels and lines that are only symbols.
- It moves captions and footnotes after the paragraph they interrupt.

[`Pdf.ts`](../../packages/aligner/src/Pdf.ts) then makes a `Document` with a section for each heading, so search, places, narration and offline reading work as they do for any other import.

Each heading and paragraph carries its starting page in `data-original-page`. Text that runs onto a later page carries that page on a `<span>`. When the reader saves the import, the press draws every page as a 1,200 px JPEG and lists the pictures in `originals` in `contents.json`. **Show the original page** in the book menu opens the page of the sentence on screen ([`Original.ts`](../../packages/web/src/Original.ts)).

The first page is also the cover. The author comes from the file's own details unless the reader types one. Prosody ignores placeholders such as "Administrator", and does not guess an author from the page.

A PDF with no text is refused with a message that it may be a scan. Prosody does not read text from pictures yet.

A PDF import takes far more space than an article, so each reader can now store 500 MB and all readers together 5 GB.

## Why

A page of small print is hard to read on a phone, and a picture of a page cannot be narrated. Text solves both, but no reading of a PDF's layout is certain. Charts, tables and equations often make sense only on the page, so the page has to stay one step away.

Poppler's own reading order put one section of a two-column paper after the section that follows it. Its word positions were right, so Prosody uses those and decides the order.

The title goes in a header because a query string would leave it in access logs.

`originals` is separate from `pictures` because the room opens any copy that has `pictures` as pages instead of text.

## What breaks if you change this

- Naming the attribute `data-page` collides with the reader's own page counter, and the panel can open the wrong page.
- Putting the page pictures in `pictures` makes the room show pages instead of the text.
- Changing how the text is split moves sentence numbers. Saved places and narration of PDFs already on a shelf depend on them, so do not remake those copies with new rules.
