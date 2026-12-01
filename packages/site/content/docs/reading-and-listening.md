---
title: Reading and listening
summary: Navigating the shelf, nightstand and reading room, and how your reading place stays in sync across devices.
order: 7
---

## The shelf

Prosody opens on **The shelf**, listing every book discovered in your library.

When you have books in progress, **On the nightstand** appears at the top of the shelf as a horizontal row of cards, ordered most recently read first. Each card displays the device and day it was last read, a progress bar with your percentage read (such as `28% read`) once a place has been recorded, and a check mark when kept on this device. Below it, **Every work** displays the full library as a cover grid or a compact list.

A toolbar above the library lets you narrow it down:

- **Search:** Filter by title or author (press `/` to focus the search box).
- **Sort:** `Recent`, `Author` (by surname) or `Title`.
- **Grid or list:** Switch layouts with the two buttons beside the sort control (or press `G` and `L`). The choice stays on that device.
- **Filters:** `All`, `Synced`, `Text`, `Audio`, `Pages`, `On this device`, `Finished`, and `Needs attention` whenever a book is still building or has failed.

While a search or filter is active, the nightstand hides so matching books appear immediately under the toolbar.

Each entry shows its cover, title and author, plus at most one status line:

- **Pairs (EPUB + M4B):** `Syncing…` while the press aligns them, `Not synced` if alignment failed (or `Not paired` before pairing starts). A synced pair shows a small format mark on its cover in grid view and a `Synced` badge in list view.
- **Single editions:** `Copying…` or `Not copied`. In list view, a badge labels the kind (`Text`, `Audio` or `Pages`).
- **Any book:** `Kept` when stored on this device, `Finished` once marked finished, and your reading progress (such as `28% read`) while it is on the nightstand.

## The reading room

Click a book on the shelf to open its reading room (books still `Syncing…` or `Copying…` cannot be opened yet; `Not synced` and `Not copied` books open to a retry button, with the underlying error under **Technical details**).

The book fills the viewport beneath a top bar:

- **Shelf** returns to the shelf.
- **Contents** opens the chapter list (hidden on PDFs with no outline headings).
- **Search** (in books with text, or press `/`) searches across the whole book and jumps straight to any matching sentence.
- **Aa** (or **Page** in a PDF) opens display and appearance settings; audio alone shows the theme toggle instead.
- **···** opens the book menu for finishing, setting aside, keeping on the device, (for an online synced book) **Synced** with the press's sync note and an admin option to [align it again](/docs/syncing-a-book), and (for an admin online in a single-edition book) **Reading copy** to [make its reading copy again](/docs/syncing-a-book#making-a-reading-copy-again).

Books with text open page by page by default (you can switch to continuous scrolling in **Aa**):

- **Turn pages:** Tap the right or left quarter of the screen, swipe left or right, or press `PageDown` and `PageUp` (in text alone, `ArrowRight` and `ArrowLeft` also turn pages). With a mouse, an arrow appears at the edge you point at. Turning past the end of a chapter moves straight into the next one, and turning back from its first page lands on the previous chapter's last page.
- **Show or hide controls:** Tap the middle half of the page (or press `Escape`). In scroll mode, the top bar slides away as you scroll down and returns when you scroll up or move the pointer to the top edge.

### Synced books

A compact player stays docked at the bottom of the screen while listening (and tucks away with the top bar when you tap the middle of the page while paused):

- **Play / Pause:** Starts or pauses playback at your current place (or press `Space`). Resuming after a pause of 30 seconds or longer backs up 3 seconds so you catch the start of the thought. While playing, the spoken sentence is highlighted and marked with a margin bar, and the room turns pages (or scrolls) to keep it in view.
- **Look around while listening:** Turning to another page or scrolling the spoken sentence out of view pauses auto-following and shows **Back to audio** inside the player dock. Returning to the spoken page (or clicking **Back to audio** or pressing `F`) resumes following automatically.
- **Jump audio to a sentence:** Double-tap or double-click any sentence in paginated mode (or click a sentence in scroll mode) to move your place and seek the audio there.
- **Read silently:** Turn pages or scroll without audio; your place follows where you read without moving the audio until you press play again.
- **Skip and scrub:** Skip back 15 seconds or forward 30 seconds (`ArrowLeft` and `ArrowRight`), or drag the chapter scrubber. The dock shows elapsed chapter time, time remaining in the chapter at the current speed, and overall book progress.
- **Speed:** Click the speed button to open a slider from `0.75×` to `2.5×` and six presets (`0.8×`, `1×`, `1.25×`, `1.5×`, `1.75×`, `2×`). Your chosen speed stays on that device and carries over to every book you open there.
- **Full player:** Click the chapter name in the dock to expand the full player sheet with cover art, total time remaining in the book, previous and next chapter controls, and **Sleep** (pause after 15, 30, 45 or 60 minutes, or at the end of the chapter).
- **Contents:** Lists every section with its spoken duration so you can jump between chapters. Opening contents from the full player sheet seeks playback to the chosen chapter; peeking at another chapter while paused from the reading room shows **Back to \<chapter\>** without overwriting your saved place.
- **Appearance (Aa):** Choose layout (`Pages` or `Scroll`), theme (`Auto`, `Paper`, `Sepia` or `Ink`), font (`Serif` or `Sans`), alignment (`Left` or `Justify`), text size, line spacing, column width (on wider screens) and focus dimming while listening. These preferences stay on the device where you set them.

### Text alone

An EPUB without an audiobook opens in the same reading room without the player dock, showing `Page <n> of <m>` and overall progress at the foot of the screen (or `Section <n> of <m>` in scroll mode). Reaching the end of the book offers a **Mark as finished** card. Your place is tracked by sentence.

### Audio alone

An audiobook without an EPUB opens directly as a full player: cover art, chapter number and title, chapter scrubber with time remaining in the book, previous and next chapter, skip back 15 seconds and forward 30 seconds, and **Speed**, **Sleep**, **Contents** and **Keep** below. Your place is tracked by time.

### Printed pages

A PDF opens one page at a time, sized to fit the viewport:

- **Turn forward:** Tap the right quarter of the page, swipe left, press `ArrowRight` or `PageDown`, or click the next-page arrow in the page bar.
- **Turn back:** Tap the left quarter of the page, swipe right, press `ArrowLeft` or `PageUp`, or click the previous-page arrow in the page bar.
- **Show or hide controls:** Tap the middle half of the page.
- **Jump:** Drag the page scrubber, or click the page count below it (or press `G`) to jump to a page number.
- **Zoom:** Pinch to zoom in. While zoomed in, dragging pans the page instead of turning it.
- **Page display (Page):** Switch between fitting the whole page or its width. In the dark theme, you can also keep bright pages original, dim them or invert them.
- **Contents:** Shows the PDF's top-level outline headings when present.

Your place is saved as a page number once you stay on a page for a second.

## One place across devices

Your place in each book lives on your host, not on a single device. Stop listening on your phone and the book opens at the same sentence on your laptop.

- Reading and listening share one place in a synced book.
- If you start a book as **Audio alone** and later pair it with its EPUB, opening the synced book lands on the sentence spoken at your saved timestamp.
- If two devices report different places, the newer timestamp wins.
- If another device moves ahead while a book is already open in front of you, a banner at the top of the page shows `Further on <device>` with a **Jump there** button.

## Finishing and setting aside

Opening any book puts it on the nightstand. While online, the book menu (**···**) offers two actions:

- **Set it aside:** Removes the book from the nightstand without losing your place. Opening it again puts it back.
- **Mark as finished:** Marks the book finished and removes it from the nightstand while keeping your place.

Choosing either returns you to the shelf with a brief toast offering **Open again** in case it was accidental. Finished books show `Finished` on the shelf until opened again.
