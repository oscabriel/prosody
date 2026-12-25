# Read and listen to what you save

Implementation proposal. The [current reader](how-it-works.md#the-reading-room) still expects books from the library.

**Start with [the first changes to review](#first-changes-to-review)** for the proposed work order and tests. The [design notes](#how-the-parts-fit) cover the changes that cross package boundaries.

## The first release

Save an essay from a phone. Open it immediately, read a few paragraphs and choose **Listen from here**. Keep reading while the press makes the audio. When it is ready, start at the sentence you have reached. Pause on the phone and resume on a second device at the same sentence. Keep the essay with its voice, go offline and seek backwards by tapping the text.

Run the same test on an existing EPUB without an audiobook. Then add the matching M4B to an isolated test library. The press should still align the recording. The reader should be able to switch voices at the same sentence and keep both choices. An open book should never switch on its own.

Those two tests protect the main promise. Once the words are on screen, reading, listening and keeping a place should work the same way.

## Boundaries to keep

| Existing decision | Consequence for this proposal |
| --- | --- |
| [The model is independent of the host](adr/0001-model-knows-nothing-of-its-host.md) | Keep decisions, commands, events, policies and views in the Effect and Alchemy domain. Put parsers, files, network access and speech models behind adapters. |
| [The press owns book files](adr/0002-press-only-adds-to-the-library.md) | The press prepares sources and publishes copies. Keep imports out of the library walk. Leave originals and downloads untouched. |
| [A place is a sentence](adr/0008-a-place-is-a-sentence.md) | Reuse the same section paths and sentence IDs across voices. Keep page and time locators for sources that lack text. |
| [Readers share books](adr/0053-readers-sessions-and-single-sign-on.md) | Personal imports need their own access rules for metadata, content and offline storage. Leave the shared shelf intact. |
| [A want names the editions wanted](adr/0057-wanted-editions.md) | A generated voice never satisfies a want, occupies the audio edition or participates in pairing. A reflowed PDF remains a PDF. |
| [Read while the press works](adr/0059-read-and-listen-while-syncing.md) | Publish readable text first. A failed, cancelled or superseded narration must leave the last usable copy available. |
| [Stored data stays readable](adr/0007-stored-state-read-with-defaults.md) | Default new fields on decode. Keep existing wire names and view versions. A new view can start with new events. Avoid depending on [historical backfill](issues/0004-views-cannot-be-rebuilt.md). |

## Delivery order

Ship the first release after milestones 1 through 3. Prototype speech quality and PDF extraction independently while building the private import path.

| Milestone | Reader outcome | Depends on |
| --- | --- | --- |
| [1. Personal imports](#1-save-text-and-open-it-in-the-reading-room) | Save text and Markdown privately | Reader access and common sentence marking |
| [2. Articles](#2-save-a-public-article) | Paste a link and keep a readable snapshot | 1 |
| [3. Generated narration](#3-listen-to-saved-text-and-existing-books) | Switch between reading and listening on any supported text | 1 and a voice that passes the listening tests |
| [4. PDFs](#4-keep-pdf-pages-and-add-a-text-view) | Move between the original page and spoken text | 1 for reading, 3 for listening |
| [5. Capture](#5-capture-posts-threads-and-more-files) | Save a selection, a thread or a shared file | 1 and 2, plus native clients for native sharing |
| [6. Progressive playback](#6-start-listening-before-the-whole-work-is-ready) | Listen from the current sentence while later audio is made | 3 and measured generation speed |

### 1. Save text and open it in the reading room

Add **Add to Prosody** beside the shelf controls for every reader. Start with pasted text, plain text files and Markdown. Show a title, optional byline, source and an excerpt before saving. Keep the original input available for a retry. Infer a title from the first heading when possible. An author and a book folder should never be required.

Evaluate the installed Effect Markdown parser in the press. Convert its allowed blocks to safe XHTML, disable interactive directives and test code, lists, quotations and empty input.

Keep a single shelf experience. Join the reader's imports to shared books in the client. Let the reader filter by books, articles, posts or documents and search titles and authors. Keep the nightstand, finish and set-aside actions. Opening the reading room still records an intentional open, while saving alone leaves the import unopened.

**Prove it** with two accounts on one browser. Import a Markdown essay twice through a retried request, open it on two devices and resume mid-paragraph. Confirm one entry, the same sentence and no title, excerpt, image or file access from the other account. Run existing book, desk and reading stories unchanged.

### 2. Save a public article

A pasted public link should save the article body, including headings, lists, quotations, captions, byline and source. Save a snapshot so a later site edit or disappearance cannot move the reader's place. Offer paste as a fallback when extraction finds a login page, a teaser or too little text. A failed image should leave its caption and alt text.

- Try [Mozilla Readability](https://github.com/mozilla/readability) against saved HTML with an inert DOM. Compare the extracted body with hand-checked fixtures. Disable scripts and automatic resource loading. [Readability explicitly leaves sanitization to its caller](https://raw.githubusercontent.com/mozilla/readability/main/README.md).
- Keep public fetching in a server adapter without access to library files or credentials. Only accept public HTTP(S) destinations. Validate all resolved addresses, bind the connection to a validated address and repeat for each permitted redirect and image. Reject local, private and reserved destinations. Apply byte, time, image and redirect limits. Test those rules with a controlled resolver and transport. See [OWASP's guidance on server-side requests](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
- Rebuild allowed markup and local asset references before publishing, including for Markdown and browser captures. Drop scripts, handlers, forms, embedded frames, active SVG, remote styles and tracking pixels. Bound image decoding. Serve only declared assets with explicit types. Directly opening a chapter must be safe too. The current [web reader](../packages/web/src/Copy.ts) drops some elements and strips links, so give validated source links an explicit action.
- Keep source URLs, including sensitive query strings, out of logs, filenames and shared views. Do not silently send a link to a third-party extractor. Show the source domain and a reader-approved link. Save only chosen content. Never forward browser cookies to the host.

**Prove it** with an essay, a newsletter, a broken image, a script-heavy page, a sign-in wall and a hostile redirect. Confirm the stored article opens with the publisher offline and makes no further network requests to the publisher.

### 3. Listen to saved text and existing books

Make speech an optional local capability of the press. Start with one tested English voice and an explicit request. Let any reader try a short sample before requesting a long work. Keep reading available with speech disabled or unavailable. Offer the same control on imported text and on the marked text of an EPUB. Run the two first-release tests above.

**Choose the engine by listening.** Benchmark [Kokoro ONNX](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) in the press's Bun environment against [Piper](https://github.com/OHF-Voice/piper1-gpl) as a CPU baseline. Include [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) as a multilingual candidate, subject to reviewing its model terms. The [current image](../packages/press/image/Dockerfile) already includes Transformers.js and ffmpeg. Check offline startup, memory and compatibility with that exact runtime before adding a dependency. Review distribution terms separately for the runner, phonemizer, weights and each voice. Pin approved artifacts and revisions in the image as in [ADR 0024](adr/0024-press-image-holds-its-models.md). Require no GPU or remote account.

| Measure on the same CPU | What the result decides |
| --- | --- |
| Cold and warm time to first playable audio, generation time divided by audio duration, peak memory and interference with an alignment | Whether the host can keep ahead of playback and how many jobs can run |
| Blind listening on dialogue, names, abbreviations, numbers, short posts, quotations and long paragraphs | Which voice and synthesis unit are pleasant enough to use for a chapter |
| Missing, repeated or truncated words, sentence boundary error against hand-marked clips, drift near the end of a chapter | Whether to use direct timing, align smaller passages or reject a candidate |
| Offline image size, disk per hour, recovery cost after a restart | Which assets to bundle and which intermediate files to discard |

Use the same permitted fixture texts, record hardware and model revisions and publish results before choosing defaults. Include a one-sentence post and a sentence longer than the model input limit. The [current segmenter](../packages/aligner/src/Sentences.ts) and [alignment normalization](adr/0031-text-as-a-narrator-says-it.md) assume English. Preserve punctuation, case and accents for speech. Keep language as source metadata and expose only tested language and voice combinations.

**Build the timeline from audio.** Start with one sentence at a time. Split overlong sentences internally and rejoin them under the original sentence ID. Count actual decoded samples, including inserted pauses, on a single sample clock. Derive times from cumulative offsets. Encode once, then check against the decoded playback file for delay, padding and drift. Compare against synthesizing paragraphs for smoother delivery. For a paragraph, require reliable boundary marks or forced alignment within the passage. The [community Kokoro export with token durations](https://huggingface.co/shawnahmed/Kokoro-82M-v1.0-ONNX-timestamped) is worth testing. Verify that normalized tokens map back to the original sentence boundaries before trusting its predictions. Never apportion duration by character count.

Keep one timeline entry per marked sentence in reading order. Mark intentionally silent passages explicitly. Reject missing speech, empty clips, invalid bounds, overlaps or an unexplained length mismatch. Spot-check intelligibility, including clips too short for the [existing audiobook checks](adr/0028-second-model-listens.md). Surface the error and keep the text readable. Confirm exact seeks on the first, middle and last sentence and across section boundaries on phone and desktop.

### 4. Keep PDF pages and add a text view

Private uploads of PDFs that already contain text are built, with a way back to the original page ([ADR 0069](adr/0069-a-pdf-reads-as-text.md)). Scans, and **Read as text** for PDFs in the shared library, are not.

Support private PDF uploads and existing pages editions. Keep the [original page reader](../packages/press/src/Pages.ts), zoom, outlines and page-only places. Offer **Read as text** when the press has usable text. Give the reader a way back to the source page for a chart, equation or questionable paragraph.

1. Extract blocks, lines and word coordinates with [Poppler](https://manpages.debian.org/trixie/poppler-utils/pdftotext.1.en.html) from the existing image. Match crop and rotation to the displayed image and store coordinates relative to it. Reconstruct paragraphs, remove repeated margin text conservatively, join split words and preserve the originating page range for each sentence.
2. Add local OCR for scans and pages with unusable text. Render those pages afresh at OCR resolution. Evaluate [Tesseract hOCR or TSV](https://tesseract-ocr.github.io/tessdoc/Command-Line-Usage.html) for boxes and confidence. Avoid duplicating an existing text layer. Cache successful extraction by source digest, page, language and extractor version. Bound pages, pixels, processing time and memory.
3. Check reading order on columns, tables, footnotes, sidebars and mixed scans. Keep figure and table regions with captions when prose reconstruction would mislead. Flag incomplete coverage and let the reader inspect it. Fall back to pages where order or wording is unreliable.

Use separate selectable page and text presentations. [The current room](../packages/web/src/Copy.ts) always chooses pages when pictures exist. Map a saved page to the first reliable sentence on it and a sentence to its source page. Preserve the exact sentence through a round trip unless the reader actually moved. Never compare the page number to a sentence ordinal.

**Prove it** on a born-digital report, a two-column paper, a scanned chapter, a mixed PDF, a sentence spanning pages and a page containing only a diagram. Check order against a hand-written reference. Include a PDF and EPUB sharing a title folder. Existing edition priority must stay intact.

### 5. Capture posts, threads and more files

Use one preview and save flow for a link, a selection, a full article or a file. Accept long social posts as text from milestone 1. Add richer capture in this order.

- Let a browser extension collect the selected text or visible article on an explicit gesture. Preview exactly what will leave the device. Pass the cleaned content and attribution through the same import path. Offer this for pages the reader can access in their browser when a public fetch fails.
- Preserve authorship, order, links, quoted posts and boundaries between posts. Treat a thread as one reading copy. Start with explicit selections. Only offer automatic assembly for sources with a tested, permitted interface. Flag gaps, previews and missing posts. Never present one visible post as a complete thread.
- Web app shares are built for links and text as described in [ADR 0068](adr/0068-shares-arrive-through-the-worker.md). Shared files, native share extensions and holding interrupted shares for the right account are not. Accept [installed web app shares](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/share_target) where supported. Stage incoming shares for review and require a signed-in, same-origin save without relaxing [cross-site checks](adr/0015-other-sites-pages-refused.md). Keep paste and file selection everywhere. When native clients are available, add an [Apple share extension](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/Share.html) and [Android share receiver](https://developer.android.com/training/sharing/receive) using the same authenticated upload. Hold interrupted shares locally for the right account.
- Add personal DRM-free EPUB uploads with archive expansion limits and the same sanitization rules. Evaluate FB2, MOBI and AZW3 individually against representative DRM-free samples. Isolate conversion from the library and reject protected or unsupported files with a useful explanation. Keep the original available to its owner.

**Prove it** by capturing a long post, a thread with a missing middle, a visible subscriber article and a file while disconnected. Test duplicates, account changes and resuming after the sharing app closes. The host must never receive unrelated page content or session credentials.

### 6. Start listening before the whole work is ready

Built as described in [ADR 0067](adr/0067-narration-is-made-in-passages.md), except for voice choice, pronunciation overrides and automatic narration. Locked screens, sleep timers and lost connections still need a pass on real phones.

Start at the selected sentence, then generate ahead in bounded passages. Prioritize requests from active readers fairly. Resume background generation when demand falls. Publish only complete, immutable passages, each with a local timeline and a range of sentence IDs. Keep pending sentences distinct from intentionally silent text. [Seeking skips unheard sentences](../packages/web/src/Timeline.ts), which would take a reader to the wrong passage if reused for pending audio.

Keep the existing single-file player for completed works. Prototype a passage queue in the same room with local seek times and a sentence cursor. Show what is ready. Seeking into an unmade passage should reprioritize it and keep the reader there. Report progress from the whole text and omit totals until measured. Exercise gaps, backgrounding, lock-screen controls, sleep timer and loss of connection on real devices.

Assemble the final file and timeline from the same ordered audio, verify boundary offsets and publish them together. Offer the finished version at a sentence boundary without interrupting active playback. Only complete versions can be kept offline. Add voice choice, pronunciation overrides and opt-in automatic narration per reader once resource limits and cancellation work. Consider a hosted voice only as a separate, explicit opt-in that describes which text leaves the host.

**Prove it** by starting halfway through a long work, seeking to an unmade section, restarting the press and going offline after keeping the finished copy. Confirm no skipped sentence, duplicate playback, false completion or lost place. If measured generation cannot sustain playback, offer preparation ahead of time.

## How the parts fit

### Ownership from upload to removal

1. **Authenticate before accepting bytes.** The Api derives the reader from the cookie or bearer session. Stream a bounded upload to private staging in the press over the internal network. Store original uploads separately from rebuildable copies, outside the shared library. Include them in the host backup guide. Bind each upload ID and retry key to the reader. Verify type, length and digest, expire abandoned uploads and enforce per-reader and host storage and CPU budgets. Add resumable parts before large uploads. Keep the Api's copies mount read-only and [the press internal](adr/0016-relay-is-the-one-door.md).
2. **Give each save an identity.** Reserve a disjoint work ID such as `w-p` followed by random hex digits. It fits [WorkId](../packages/domain/src/Library/Work.id.ts) and [ReadingId](../packages/domain/src/Reading/Reading.id.ts) while remaining distinct from [shared copy IDs](../packages/server/src/Copies.ts). Check every route, including cold-start URLs. IDs carry no permission. Repeating a save with the same retry key returns the same result. A different reader saving the same URL gets a separate snapshot.
3. **Keep a reader-owned record.** Add a personal import aggregate keyed by reader and work, and a list keyed by reader following [Nightstand](../packages/domain/src/Reading/Nightstand.view.ts). Check `asReader` before every decision, query and subscription. Store opaque references and lifecycle facts in events. Keep the source body, private URL and sensitive metadata in removable storage. Load display metadata for the owner's list in one batch. Exclude private saves from shared projections, catalogue lookups, shelfmark claims and the desk.
4. **Authorize the files too.** Give private artifacts a separate route and storage tree outside the shared copy handler. Derive the storage scope from the session and check live ownership before serving any manifest, text, cover, asset, range, conditional request or download. Return the same missing-file response for unknown and other readers' files. Keep raw input and staging out of the reader's origin. Only the owner may manage imports and their generated voices. For a shared EPUB, offer personal generation under the reader's quota without changing the book for others.
5. **Isolate kept copies.** [OnDevice](../packages/web/src/OnDevice.ts) currently keys by work, and [Worker](../packages/web/src/Worker.ts) searches across caches. Scope private cache names and request paths by account, work and version. Use only the active account's cache. Never fall back on authorization failure. Clear private data, active playback and last-room pointers across tabs on logout, revocation or account change. Let offline use continue only for the last signed-in account that explicitly kept the copy. Test a cold offline launch and a previously installed service worker.
6. **Remove access first.** Confirm removal, revoke access, hide the entry, clear its place and nightstand state, and reject stale queued writes. Cancel pending work and let the press reclaim managed copies and staged bytes idempotently. Handle account removal as well. Clear kept copies at the next contact. Explain that disconnected devices, backups and event history cannot be erased immediately. Privacy here means isolation between app accounts. The host operator still controls the storage.

Test both ordinary readers and admin accounts. Include another user's guessed URL, a range request, a stale watch, a duplicate upload, an expired session, concurrent tabs and deletion during generation. An admin's role alone must grant no access to another reader's imports.

### One reading copy format

Give each importer a small internal contract in the press. Return ordered sections with stable paths, titles, language, safe XHTML, local assets and optional source locations. Carry article and post boundaries through that conversion. Adapt the existing EPUB input to the common marking step while preserving its package information and [rules for unread matter](adr/0030-unread-text-left-unmarked.md). An essay titled “Notes” must survive even though EPUB endnotes are skipped.

Refactor [markSections](../packages/aligner/src/MarkedSections.ts) so this input can use the existing sentence marker without manufacturing an EPUB archive. Feed the room the same [contents and timeline](../packages/domain/src/Reading/Copy.ts) it reads today. Preserve section-relative `ps-N` ordinals because [progress](../packages/web/src/Progress.ts) parses them. Save the ordered sentence IDs and exact text privately when marking. For existing EPUB copies, verify the ordered IDs against the open text before offering speech. Rebuild safely if the text has changed.

Version a text by the ordered marked content and the preparation rules. Keep the source digest separately so a changed file of the same size is detected. Freeze saved articles. A deliberate refresh initially saves a new snapshot. Never assume that `ps-12` still means the same thing after a change. A future in-place refresh must map unchanged sentences by content and context and ask the reader where to resume on ambiguous matches.

Keep [EPUB 3 Media Overlays](adr/0032-reading-copy-is-epub-3.md) for aligned pairs. After milestone 3, add a portable export for a completed generated voice by building the EPUB package at export time, using the same sections and timeline. Check the archive with EPUBCheck. The [archive size limit](issues/0008-copies-over-4-gb.md) should affect that export alone.

### Reliable work in the press

Treat generating speech as a separate operation from [aligning a pair](../packages/domain/src/Narration/Narration.aggregate.ts). Keep reader requests and press reports in their respective APIs. Give generation its own policy and Effect service. Identify reusable output by its access scope, text revision, language, voice, model, pronunciation rules and encoder settings. Give each published result an immutable ID. Keep generated files outside the work folder that [ReadingCopies](../packages/press/src/ReadingCopies.ts) prunes on remakes and pairing.

| Transition | Rule |
| --- | --- |
| Request to queued | Validate access and quotas. Deduplicate equivalent requests. Persist the numbered request in [Pending](../packages/press/src/Pending.ts) before acknowledging it. |
| Queued to running | Start an inactivity deadline on pickup. Renew it on progress. Avoid the [alignment queue timeout](issues/0006-deadline-counts-queue-time.md). |
| Running to ready | Checkpoint complete passages on disk. Stream bounded audio to ffmpeg. Validate files, publish the manifest last and expose only the result accepted for the active attempt and revision. |
| Interrupted or retried | Resume verified checkpoints with matching inputs. Retry transient reporting failures. Ignore stale answers and deadlines. Reconcile orphaned files after a crash. |
| Cancelled or failed | Stop between passages, release resources and keep the prior result. Report a useful reason without logging source content. Retry under a new attempt. |

Use a separate queue for speech with a shared CPU limit across speech, OCR and alignment. Start with one heavy task at a time, yield at passage boundaries and measure contention. Report when an alignment is ahead of a request. Require a latency test during alignment before advertising immediate playback. Keep quick preparation and shelving responsive. Test restart after writing a passage, after final publication and before receipt of the answer. Apply the same staged publication discipline to [edition-alone remakes](issues/0002-remaking-a-copy-empties-it.md).

### Listening and keeping a copy

Keep a reader's voice choice separate from their place. Resolve the chosen text and audio version when opening the room. When a recording arrives, offer **Switch** once its timeline matches the text. On a switch, invalidate outstanding seeks and the previous [player time](../packages/web/src/Player.ts), find the same sentence in the destination timeline and preserve the paused or playing state. An unsynced recording can still play on its own. Offer an explicit choice when there is no matching sentence.

A completed generated version supplies one seekable audio file, its timeline and the matching text revision. Pin that set for the visit. Reuse [8 MiB range downloads](adr/0036-kept-copy-in-pieces.md) and publish the kept record last. Download a replacement separately, check it and switch only once complete. Never splice bytes from different versions. Leave old kept books readable.

## First changes to review

| Order | Change | Evidence before moving on |
| --- | --- | --- |
| 1 | Add characterization tests for EPUB marking and a fake voice with known sample counts. Exercise a text-only copy, a paired copy and an imported essay. | Unchanged EPUB IDs, search, progress, alignment and archive output. A generated timeline seeks to the expected samples. |
| 2 | Extract the common marking input. Add plain text and Markdown adapters. Test local voice candidates separately in the [benchmark directory](../packages/aligner/bench/). | A sanitized fixture opens in the existing room. No voice dependency is required to read. |
| 3 | Add owner-scoped stories, the private list, bounded upload, storage, removal and authenticated file routes. Wire the [model](../packages/domain/src/Prosody.model.ts), reader and press APIs, [HTTP and SSE](../packages/server/src/Http.ts) and OpenAPI tests together. | Two-reader denial tests pass through the web and native contracts. Old snapshots, native clients and kept books still work. |
| 4 | Connect the Effect UI shelf, add flow, room and service worker. Complete milestone 1 before accepting links. | Pass the account-switch, offline and cross-device scenarios in an isolated stage. |
| 5 | Add public URL capture with controlled network fixtures. Integrate the winning speech adapter, durable attempts, source switching and offline audio in separate changes. | Pass milestones 2 and 3, including a delayed M4B and a cancelled generation. Record measured performance and remaining limitations. |

Before expanding to more formats, record accepted decisions on ownership, source revisions and generated voices in ADRs. Update the [glossary](../GLOSSARY.md), [system description](how-it-works.md) and [reader guides](../packages/site/content/docs/) as behavior ships. Put host settings in [Host.ts](../packages/server/src/Host.ts), the example environment and the [hosting assumptions](hosting.md). Check installed Effect UI and Alchemy sources before introducing new APIs. Run `pnpm check` on each implementation change and rehearse with stand-ins and copied fixtures.

Roll out public fetching, OCR and speech independently. Disabling any of them should stop new jobs while preserving readable snapshots, completed audio and the existing book pipeline.
