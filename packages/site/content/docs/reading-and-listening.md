---
title: Reading and listening
summary: Navigating the shelf, nightstand and reading room, keyboard shortcuts, and how your reading place stays in sync across devices.
section: Read and listen
order: 7
---

## The shelf

Prosody opens on **The shelf**, listing every book discovered in your library.

When you have books in progress, **On the nightstand** appears at the top of the shelf as a horizontal row of cards, ordered most recently read first. Each card displays the device and day it was last read, a progress bar with your percentage read (such as `28% read`) once a place has been recorded, and a check mark when kept on this device. Below it, **Every work** displays the full library as a cover grid or a compact list.

A toolbar above the library lets you narrow it down:

- **Search.** Filter by title or author (press `/` to focus the search box).
- **Sort.** `Recent`, `Author` (by surname) or `Title`.
- **Grid or list.** Switch layouts with the two buttons beside the sort control (or press `G` and `L`). The choice stays on that device.
- **Filters.** `All`, `Synced`, `Text`, `Audio`, `Pages`, `On this device`, `Finished`, and `Needs attention` whenever a book is still building or has failed.

While a search or filter is active, the nightstand hides so matching books appear immediately under the toolbar.

Each book shows its cover, title and author, plus status cues:

- **Grid view.** Covers carry a small corner format mark for synced pairs, audio alone and PDFs (plus an alert mark if a book failed). Text-only books stay plain.
- **List view.** Idle books carry a kind badge (`Synced`, `Text`, `Audio` or `Pages`). While a book is active or building, status text (`28% read`, `Finished`, `Syncing…`, `Not synced`, `Copying…` or `Not copied`) replaces that kind badge, alongside a storage size badge (such as `420 MB`) when kept on this device.

## The reading room

Click a book on the shelf to open its reading room. Books marked `Syncing…` or `Not synced` open to [read or listen](#books-that-are-not-synced-yet). Books marked `Copying…` open once the press finishes. For admins, a book without a reading copy opens to a retry button with the underlying error under **Technical details**; other readers see a notice that the book is not ready yet.

The book fills the viewport beneath a top bar:

- **Shelf.** Returns to the shelf.
- **Contents.** Opens the chapter list for books with text and PDFs with outline headings. (In audio-alone books, **Contents** sits below the player controls instead.)
- **Search.** Searches across the whole book (press `/` in books with text), works offline on loaded or kept chapters, ignores straight vs curly quotes, and jumps to any matching sentence with a **Back to \<chapter\>** return button when paused.
- **Aa** (or **Page** in a PDF). Opens display and appearance settings. Audio alone shows a theme button instead.
- **···** (book menu). Lets you finish the book, set it aside, or keep a copy on this device. While online, books with both text and audio also show whether they are **Synced**, **Syncing** or **Not synced**. Admins see options to [align a synced book again](/docs/syncing-a-book) or [make a single-edition reading copy again](/docs/syncing-a-book#making-a-reading-copy-again).

Books with text open page by page by default (you can switch to continuous scrolling in **Aa**):

- **Turn pages.** Swipe left or right, or press `PageDown` and `PageUp` (in text alone, `ArrowRight` and `ArrowLeft` also turn pages). With a mouse, an arrow appears at the edge you point at. Click the arrow itself to turn a page. When listening is available, tapping the margin starts audio. Turning past the end of a chapter moves straight into the next one, and turning back from its first page lands on the previous chapter's last page.
- **Show or hide controls.** When listening is available, swipe up to hide the controls and down to bring them back. While paused, tap the page number at the foot of the screen to bring the controls back. When listening is unavailable, tap anywhere on the page to show or hide the controls. Press `Escape` to bring hidden controls back or close an open panel. In scroll mode, the top bar slides away as you scroll down and returns when you scroll up or move the pointer to the top edge.

### Synced books

A compact player stays docked at the bottom of the screen while listening, and tucks away with the top bar when you swipe up on a page while paused:

- **Play or pause.** Starts or pauses playback at your current place (or press `Space`). Even after a long pause, Play resumes at the moment you stopped. While playing, the spoken sentence highlights with a margin bar, and the room turns pages (or scrolls) to keep it in view.
- **Look around.** Turn pages, scroll or open another chapter, while the audio plays or while it is paused. Your listening place stays where it was, down to the moment you paused. **Back to audio** in the player dock takes you back to it, as does pressing `F` or turning back to that page yourself. Pressing play carries on from there.
- **Play from a sentence.** Tap or click anywhere in the text to start playing from that sentence. In a margin or between lines, playback starts from the nearest sentence. Swiping, selecting text, pinching and pressing for longer leave the audio alone.
- **Read silently.** Until you first listen to a book, your place follows the pages you read, and play starts from there. Once you have listened, your place is where the audio stopped.
- **Skip and scrub.** Skip back 15 seconds or forward 30 seconds (`ArrowLeft` and `ArrowRight`), or drag the chapter scrubber. The dock shows elapsed chapter time, time remaining in the chapter at the current speed, and overall book progress.
- **Speed.** Click the speed button to open a slider from `0.75×` to `2.5×` in `0.05×` steps and six presets (`0.8×`, `1×`, `1.25×`, `1.5×`, `1.75×`, `2×`). Your chosen speed stays on that device and carries over to every book you open there.
- **Full player.** Click the chapter name in the dock to expand the full player sheet. It shows cover art, total time remaining in the book, previous and next chapter controls, and **Sleep** (pause after 15, 30, 45 or 60 minutes, or at the end of the chapter).
- **Contents.** Lists every section with its spoken duration so you can jump between chapters. Opening contents from the full player sheet seeks playback to the chosen chapter. Peeking at another chapter while paused from the reading room shows **Back to \<chapter\>** without overwriting your saved place.
- **Appearance (Aa).** Choose layout (`Pages` or `Scroll`), theme (`Auto`, `Paper`, `Sepia` or `Ink`), font (`Serif` or `Sans`), alignment (`Left` or `Justify`), text size, line spacing, column width (on wider screens), **Focus while listening** (dims surrounding text during playback) and **Reset** to restore defaults. Preferences stay on the device where you set them.
- **Finishing.** Reaching the end of the book shows a **Mark as finished** card on the final section, and finishing the audio shows a **You have heard the end of this book.** banner with **Mark as finished**.

### Books that are not synced yet

A book with both an EPUB and an audiobook opens within seconds of arriving, before its text follows the audio. Until then, the top bar has a **Read** and **Listen** switch:

- **Read** keeps your place in the text. Since the book already has an audiobook, Prosody leaves narration to **Listen**.
- **Listen** works like [audio alone](#audio-alone). Going back to **Read** pauses the audio.

Each side stays where you left it while the book is open. When you open the book again, it opens on the side you used last.

When the press finishes, a small **Synced** notice appears with **Switch**. Nothing changes until you press it. If you are listening, the audio carries on and the page moves to the sentence being spoken. If you dismiss the notice, you can still switch from the book menu (**···**).

You can keep the book on your device once it is synced.

### Text alone

You can read an EPUB without an audiobook, or any [personal import](/docs/adding-books#personal-imports), at your own pace. Prosody keeps your place by sentence. The foot of the screen shows your page or section and overall progress.

**To hear the text, tap or click a sentence.** The first time, the host prepares an English narration for your account. It starts with the sentence you chose, so you can listen while it prepares the rest. If the host is busy syncing a book, narration waits its turn.

The same highlighting and controls work as in [synced books](#synced-books), except you cannot drag the scrubber yet and the player shows how much is prepared instead of times. You can tap any sentence. If that part is not ready, the player shows `Preparing this part…`, keeps your place and plays once it is. If playback does not start automatically, press **Play**.

The host carries on if you leave the book. To stop it, choose **Cancel** in the book menu. Once the whole recording is ready, the player switches to it when paused or at a break between sentences. You can [keep the recording offline](/docs/phone-and-offline#generated-narration) or choose **Remove narration…** in the book menu to delete the audio and keep the text.

If an audiobook joins the shelf later, Prosody plays that recording when you open the book. You can still remove the generated voice from the book menu.

### Audio alone

An audiobook without an EPUB opens directly as a full player: cover art, chapter number and title, chapter scrubber with time remaining in the book, previous and next chapter, skip back 15 seconds and forward 30 seconds, and **Speed**, **Sleep**, **Contents** and **Keep** below. Reaching the end shows a **Mark as finished** banner. Your place is tracked by time.

### Printed pages

A PDF opens one page at a time, sized to fit the viewport:

- **Turn forward.** Tap the right quarter of the page, swipe left, press `ArrowRight` or `PageDown`, or click the next-page arrow (an edge arrow also appears when you point near either side with a mouse).
- **Turn back.** Tap the left quarter of the page, swipe right, press `ArrowLeft` or `PageUp`, or click the previous-page arrow.
- **Show or hide controls.** Tap the middle half of the page.
- **Jump.** Drag the page scrubber, or click the page count below it (or press `G`) to jump to a page number.
- **Zoom.** Pinch to zoom in. While zoomed in, dragging pans the page instead of turning it.
- **Page display (Page).** Choose theme (`Auto`, `Paper`, `Sepia` or `Ink`) and switch between fitting the whole page or its width. In the dark theme, you can also keep bright pages original, dim them or invert them.
- **Contents.** Shows the PDF's top-level outline headings when present.

Your place is saved as a page number once you stay on a page for a second.

## Keyboard shortcuts

| Key | Action | Where it works |
|---|---|---|
| `/` | Focus shelf search or open in-book search | Shelf, synced books, text alone |
| `G`, `L` | Switch shelf to grid or list view | Shelf |
| `Space` | Play or pause audio | Synced books, audio alone |
| `ArrowLeft`, `ArrowRight` | Skip back 15 s / forward 30 s, or turn page | Synced and audio alone (skip); paginated text alone and PDFs (page turn) |
| `PageUp`, `PageDown` | Turn page | Paginated text, synced books, PDFs |
| `[`, `]` | Previous or next chapter | Every book kind |
| `T` | Toggle **Contents** | Every book kind |
| `F` | Return to the spoken sentence | Synced books |
| `,`, `.` | Decrease or increase playback speed by `0.1×` | Synced books, audio alone |
| `-`, `=`, `0` | Decrease, increase or reset text size | Synced books, text alone |
| `G` | Open **Go to page** | PDFs |
| `Alt+ArrowUp`, `Alt+ArrowDown`, `Enter` | Move focus between sentences, then start listening from the focused sentence when available | Synced books, text alone |
| `Escape` | Close an open panel or bring back hidden controls | Reading room |

## One place across devices

Your place in each book lives on your host, not on a single device. Stop listening on your phone and the book opens at the same sentence on your laptop.

- In a synced book, Prosody saves the sentence and the time within the recording. If the recording changes and the time falls outside that sentence, playback starts at the beginning of the sentence.
- In a book that is not synced yet, your saved place is the sentence or the time you reached last.
- If you start a book as **Audio alone** and later pair it with its EPUB, opening the synced book lands on the sentence spoken at your saved timestamp.
- If two devices report different places, the newer timestamp wins.
- If another device moves ahead while a book is already open in front of you, a banner at the top of the page shows `Further on <device>` with a **Jump there** button.

## Finishing and setting aside

Opening any book puts it on the nightstand. While online, the book menu (**···**) offers two actions:

- **Set it aside.** Removes the book from the nightstand without losing your place. Opening it again puts it back.
- **Mark as finished.** Marks the book finished and removes it from the nightstand while keeping your place.

Choosing either returns you to the shelf with a brief toast offering **Open again** in case it was accidental. Finished books show `Finished` on the shelf until opened again.
