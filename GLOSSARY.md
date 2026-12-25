# Glossary

Every word below has one meaning in Prosody's code, app text, and documentation. Most live in [`packages/domain/src`](packages/domain/src); the rest name parts of the web app, the press, or the deployed stack.

Each entry gives the word, what it means in the code, and the words to avoid in its place. The separate vocabulary for fetching a wanted book at the desk is in [`docs/acquiring/GLOSSARY.md`](docs/acquiring/GLOSSARY.md).

## Books, editions, and the library

**Work**:
A book's identity in the model, independent of which files exist for it (`Work` aggregate in `packages/domain/src/Library/Work.aggregate.ts`). Its `WorkId` (`w-<hex>`) keys the work itself as well as its `Narration`, `Copy`, and `Want`. Per-reader reading state pairs a `ReaderId` with a `WorkId` in a `ReadingId`.
_Avoid_: Title, item, record

**Book**:
The reader-facing word used in the app and in reader commands (`WantBook`, `OpenBook`, `FinishBook`). The model represents each book as a work.
_Avoid_: Using it for a domain identifier; that is a work

**Edition**:
One file belonging to a work, of one `EditionKind` (`"text"`, `"audio"`, or `"pages"` in `packages/domain/src/Library/ShelveEdition.command.ts`). A work holds at most one shelved edition of each kind.
_Avoid_: File, format, version

**Text**:
A work's `"text"` edition: an `.epub` file, read sentence by sentence.
_Avoid_: Ebook (for the edition)

**Audio**:
A work's `"audio"` edition: a single `.m4b` audiobook file.
_Avoid_: Audiobook (for the edition), track

**Pages**:
A work's `"pages"` edition: a `.pdf` file, rendered as page images and shown one page at a time. Only this edition has pages.
_Avoid_: Scan, document

**Pair**:
A work's text and audio editions together (`Narration.pair` in `packages/domain/src/Narration/Narration.aggregate.ts`). Only a pair is aligned.
_Avoid_: Match, sync pair

**Edition alone**:
The single edition used when a work has no pair. `editionToCopy` in `packages/domain/src/Reading/CopyEdition.command.ts` picks it in priority order: `"text"`, else `"pages"`, else `"audio"`.
_Avoid_: Single, unpaired file

**Library**:
The directory of book files on the host (`PROSODY_LIBRARY`). It has two top-level folders, `ebooks` (for `.epub` and `.pdf` files) and `audiobooks` (for `.m4b` files), each arranged as `<author>/<title>/<file>`.
_Avoid_: Collection, media folder, shelf

**Shelfmark**:
A work's `<author>/<title>` folder path inside the library (`Shelfmark` in `packages/domain/src/Library/Shelfmark.ts`), shared across `ebooks` and `audiobooks` and sanitised for filesystem names by `shelfmarkOf`.
_Avoid_: Path, folder name, location

**Claim**:
A work's ownership of a shelfmark (`ShelfmarkClaim` aggregate in `packages/domain/src/Library/ShelfmarkClaim.aggregate.ts`). The first work to send `ClaimShelfmark` for a shelfmark holds it; any other work trying to claim the same shelfmark is rejected with `ShelfmarkTaken` and given the owning `WorkId`.
_Avoid_: Lock, reservation

**Catalogue**:
The set of works recorded in the model via `CatalogueWork` (`packages/domain/src/Library/CatalogueWork.command.ts`). A work is catalogued either when the press finds it during a walk (with a shelfmark and no description) or when it is wanted (with no shelfmark and a description only if both title and author were given).
_Avoid_: Database, index

**Description**:
Outside catalogue details for a work (`Description` in `packages/domain/src/Library/Metadata.external.ts`): first publication `year`, `openLibrary` work key, and `recording` if an audiobook match was found.
_Avoid_: Metadata (for one work's details), details

**Recording**:
An audiobook entry returned by external catalogues (`Recording` in `packages/domain/src/Library/Metadata.external.ts`): its `asin`, `narrators`, length in `minutes`, and `chapters`. It is metadata about an audiobook, never an audio file on disk.
_Avoid_: Audio, edition

**Shelved**:
The state of an edition that sits in its work's folder in the library and has been recorded by `ShelveEdition` (`packages/domain/src/Library/ShelveEdition.command.ts`). To shelve a fetched book is to copy its edition into the library while leaving the original fetched file untouched.
_Avoid_: Import, move, file

**Walk**:
One pass by the press (`Stacks.walk` in `packages/press/src/Stacks.ts` and `Press.walk` in `packages/press/src/Press.ts`) over both halves of the library, running every 5 minutes and after shelving a fetched book. For each book found, the press claims its shelfmark, catalogues the work, records each edition, and sends `PairEditions` or `CopyEdition`.
_Avoid_: Scan, sync, import

**Shelf**:
The `Shelf` view (`packages/domain/src/Library/Shelf.view.ts`) and main library screen (`packages/web/src/Shelf.ts`). The view lists every catalogued work that has a shelfmark, together with its editions and the state of its reading copy. The screen also shows personal imports that belong to the signed-in reader.
_Avoid_: Library (for the view), list, home

## Alignment and reading copies

**Narration**:
The `Narration` aggregate (`packages/domain/src/Narration/Narration.aggregate.ts`), keyed by `WorkId`. It holds a work's pair (`shelfmark`, `text`, `audio`), its alignment status (`"unpaired"`, `"aligning"`, `"aligned"`, or `"failed"`), and the current attempt number.
_Avoid_: Sync, audiobook

**Alignment**:
Matching each sentence of a pair's text to the start and end times where it is spoken in the audio (`packages/aligner/src/Align.ts`). In the domain, `Alignment` (`packages/domain/src/Narration/Alignment.policy.ts`) is the policy that schedules a 6-hour `ExpireAlignment` deadline and dispatches an `AlignRequest` to `Aligner`.
_Avoid_: Sync (for the process), matching, transcription

**Synced**:
The shelf's label for a paired work whose alignment succeeded (`Sync.state` `"synced"` in `packages/domain/src/Library/Shelf.view.ts`, rendered as `Synced` by `packages/web/src/ShelfBooks.ts`). While alignment is running, the shelf shows `Syncing…`; if it fails, `Not synced`.
_Avoid_: Aligned (in the app's own text), matched

**Unsynced pair**:
A pair whose reading copy has both its text and its audio but no alignment yet (`synced: false` in `Contents`, `packages/domain/src/Reading/Copy.ts`; `isUnsyncedPair` in `packages/web/src/Copy.ts`). The reading room shows one side at a time, chosen with **Read** and **Listen**.
_Avoid_: Partial copy, draft

**Prepare**:
To make the reading copy of an unsynced pair before aligning it (`ReadingCopies.prepare` in `packages/press/src/ReadingCopies.ts`).
_Avoid_: Stage, preprocess

**Try**:
One attempt to align a pair or make a reading copy for an edition alone. Both `Narration` and `Copy` number each try with `attempt` (`Schema.Int`) and ignore any result whose `attempt` does not match the running one.
_Avoid_: Job, run, retry

**Request**:
Work dispatched from the model to the press: `AlignRequest` (`Aligner.external.ts`), `CopyRequest` (`Copier.external.ts`), or `ShelveRequest` (`Stacks.external.ts`). The press persists each request under `.pending` (`packages/press/src/Pending.ts`) and queues it until finished.
_Avoid_: Job, task, message

**Timeline**:
The ordered list of every sentence in a paired work (`Timeline` in `packages/domain/src/Reading/Copy.ts`, written to `timeline.json`). Each entry is either `"aligned"` with `start` and `end` times in seconds, or `"unaligned"` when the sentence was not found in the audio.
_Avoid_: Sync map, overlay

**Spot check**:
Verifying an alignment with a second speech model (`SpotCheck` in `packages/aligner/src/SpotCheck.ts`), which transcribes up to 40 aligned sentences (3 to 15 seconds long) spread across the book. `ReadingCopies.make` (`packages/press/src/ReadingCopies.ts`) refuses the alignment if no sentences can be checked or fewer than three-quarters match. On `RecordAlignment` and `NarrationAligned` (`packages/domain/src/Narration/RecordAlignment.command.ts`), `heard` records the count of matching sentences rather than the emissions cache below.
_Avoid_: Verification, QA

**Heard**:
The acoustic model's cached output for a work's audio (`heard-<size>.emissions`, kept in the reading copy folder by `packages/press/src/ReadingCopies.ts` and reused by `packages/aligner/src/Aligner.ts`), so re-aligning the same audio file skips listening to it again.
_Avoid_: Transcript, cache

**Reading copy**:
The set of files the press builds for a work in the reading room (`packages/press/src/ReadingCopies.ts`): `contents.json`, a `cover.jpg` if available, and whichever of sentence-marked text, audio, `timeline.json`, an aligned `.epub`, or rendered page pictures the work requires. Both pairs and editions alone have reading copies (`Copy` aggregate and `ReadingCopy` policy handle editions alone).
_Avoid_: Cache, transcode, derivative

**Contents**:
The `Contents` schema (`packages/domain/src/Reading/Copy.ts`), written to `contents.json` in each reading copy. It lists the copy's `audio` file, text `sections`, audio `chapters`, `cover`, rendered page `pictures`, PDF `headings`, and the `originals` of a PDF saved as a personal import.
_Avoid_: Manifest, index

**Section**:
One narrated HTML document from an EPUB, paired with a `title` (`Contents.sections` in `packages/domain/src/Reading/Copy.ts` and `packages/aligner/src/MarkedSections.ts`). Text editions are read one section at a time and do not have pages.
_Avoid_: Page, document, file

**Sentence**:
One marked sentence in a work's text (`Sentence` branded string in `packages/domain/src/Reading/Sentence.ts`, identified as `<section-path>#<span-id>`). It is the unit of alignment and of place in text and paired works.
_Avoid_: Span, segment, line

**Chapter**:
An entry in the reading room's table of contents (`chaptersIn` in `packages/web/src/Steps.ts`): a `section` for text or paired works, a `Chapter` (`title`, `start`, `end` in `packages/domain/src/Reading/Copy.ts`) for audio alone, or a `Heading` for pages.
_Avoid_: Track, part

**Heading**:
An outline entry from a pages edition (`Heading` in `packages/domain/src/Reading/Copy.ts`), holding a `title` and the 1-based `page` number where it begins.
_Avoid_: Bookmark, outline entry

## Reading and devices

**Reading room**:
The web view where one work is opened to read or listen (`packages/web/src/Room.ts`): paired text with synchronised audio, text alone, audio alone, or printed pages.
_Avoid_: Reader, player, viewer

**Reading**:
The `Reading` aggregate (`packages/domain/src/Reading/Reading.aggregate.ts`), keyed by `ReadingId` (`<readerId>:<workId>` in `packages/domain/src/Reading/Reading.id.ts`). It stores one reader's current `place` and `stage` in a work.
_Avoid_: Progress, session

**Place**:
A reader's current spot in a work (`PlaceAt` and `KeptPlace` in `packages/domain/src/Reading/Sentence.ts`, exposed by the `Place` view in `packages/domain/src/Reading/Place.view.ts`): a `sentence` for text or paired works, a `time` for audio alone, or a `page` for pages, stamped with `at` and `device`, together with the `progress` measured by the reading room. Each reader keeps one place per work across all of their devices; older timestamps are rejected with `StalePlace`.
_Avoid_: Position, bookmark

**Listening place**:
The sentence and playback time where the reader paused or last listened. Browsing other pages leaves it alone. Choosing a sentence to hear or seeking in the player moves it.

**Progress**:
How far through a work a place is, from 0 to 1 (`progress` on `PlaceAt` and `Standing`). The reading room measures it against the open reading copy whenever it keeps a place (`progressOf` in `packages/web/src/Progress.ts`), and the shelf displays it for active reading as `N% read` (`readOf` in `packages/web/src/ShelfBooks.ts`). It is `null` when the room cannot measure it.
_Avoid_: Percentage, completion, position

**Stage**:
Where a work stands in your reading (`Stage` in `packages/domain/src/Reading/Stage.ts`): `"unopened"`, `"reading"`, `"finished"`, or `"setAside"`.
_Avoid_: Status, state

**Standing**:
A work's `stage` together with `at`, `device` and `progress` (`Standing` in `packages/domain/src/Reading/Nightstand.view.ts`). It updates when a work is opened, finished, or set aside, and also whenever a place is kept while the work is in `"reading"`.
_Avoid_: Bedside

**Nightstand**:
The `Nightstand` view (`packages/domain/src/Reading/Nightstand.view.ts`, keyed by `ReaderId`) and the top section of the shelf (`packages/web/src/Shelf.ts`). The view records the `Standing` of every work a reader has opened; the shelf displays those in stage `"reading"`, most recently read first, under "On the nightstand".
_Avoid_: Continue reading, in progress, recents

**Set aside**:
Moving a work from `"reading"` to `"setAside"` (`SetAside` command in `packages/domain/src/Reading/SetAside.command.ts`). It removes the work from the nightstand without finishing it or clearing its `place`; sending `OpenBook` returns it to `"reading"`.
_Avoid_: Archive, pause, hide

**Kept copy**:
A reading copy stored in full in a device's browser Cache Storage (`packages/web/src/DeviceCopies.ts`) so the work can be opened offline. A copy that is still downloading has a `keeping.json` marker and carries on after a lost connection or when the app reopens.
_Avoid_: Download, offline cache

**Bar**:
The top strip of a reading room (`barView` in `packages/web/src/Room.ts`): the link back to the shelf, the book's title and current chapter, and the buttons for contents, display or appearance settings, and the book menu. In pairs and text alone it hides when scrolling down.
_Avoid_: Header, toolbar, navbar

**Dock**:
The player bar for synced books and generated narration. It stays visible while playing and hides with the top bar while paused (`dockView` in `packages/web/src/Listening.ts`): play/pause, skip back and forward, the chapter scrubber, remaining chapter time, and playback speed. Tapping its middle section opens the full player sheet. Audio alone has no dock; its player fills the room.
_Avoid_: Mini player, footer, toolbar

**Panel**:
An overlay opened on demand inside a reading room, one at a time (`RoomPanel` in `packages/web/src/Model.ts`, stored in `room.openPanel`): contents, the full player sheet, appearance or page display, the book menu, playback speed, the sleep timer, and go-to-page.
_Avoid_: Modal, sidebar, drawer (for the concept)

**Book menu**:
The panel opened from the bar's `···` button (`bookMenuView` in `packages/web/src/Moves.ts`). It holds once-per-book actions: marking finished, setting aside, keeping on the device or removing a kept copy, (for an online open pair) **Synced** with the press's note and admin realignment, and (for an online admin in an open edition alone) **Reading copy** to remake it.
_Avoid_: Side panel, settings, options

**Following**:
A pair's reading room automatically scrolling to keep the spoken sentence in view during playback (`room.isFollowing`, `follow` in `packages/web/src/Rooms.ts`, `Follow` in `packages/web/src/Text.ts`).
_Avoid_: Auto-scroll, tracking, karaoke

**Yielding**:
Stopping automatic following when the reader scrolls manually (`YieldedFollow` from `roomYield` in `packages/web/src/RoomSubscriptions.ts`). The highlight keeps advancing with the audio, and following resumes when the reader returns to the spoken sentence, clicks **Back to audio**, presses `F` or play, or taps a sentence.
_Avoid_: Pausing sync, unlocking, detaching

**Sleep timer**:
A scheduled pause for a room's audio, either after a set number of minutes or at the end of the current chapter (`packages/web/src/RoomSleep.ts`). It lives only in the room's client state and is discarded when leaving the room; the model never sees it.
_Avoid_: Alarm, auto-stop, snooze

**Appearance**:
Device-local display preferences (`Appearance` in `packages/web/src/Appearance.ts`): theme (`Auto`, `Paper`, or `Ink`), reading-room text size, line spacing, column width, focus dimming while listening, and pages fit and dark-mode brightness. Stored in `localStorage`, never in the model.
_Avoid_: Settings, preferences, theme (for the whole set)

**Reader**:
A person with an account in Prosody, identified by a `ReaderId` (`u-<hex>` in `packages/domain/src/Reader.id.ts`). Every reader shares the library shelf and reading copies while keeping their own places and nightstand.
_Avoid_: User (in domain code)

**Role**:
A reader's permission level (`Role` in `packages/domain/src/Reader.id.ts`): `"admin"` or `"reader"`. Admins may also use the desk, realign narrations, remake copies, create invites and manage reader roles.
_Avoid_: Permission, group

**Actor**:
The signed-in caller carried into domain command decisions and view validators (`Actor` request context in `packages/domain/src/Actor.context.ts`), holding `reader`, `role` and `device`.
_Avoid_: CurrentUser, Principal

**Device**:
The editable name of one signed-in session (defaulting to the browser and platform parsed from `User-Agent`, renamed via `PATCH /auth/session`), carried on `Actor.device` and recorded on each kept place and nightstand standing.
_Avoid_: Client, user, account

## Wanting books

**Desk**:
The web view (`packages/web/src/Desk.ts`) backed by the `Wanted` view (`packages/domain/src/Acquisition/Wanted.view.ts`), where you record books you want, fetch them, and follow them to the shelf.
_Avoid_: Requests, downloads page, queue

**Author page**:
The admin-only web view (`packages/web/src/Author.ts`) at `/desk/author/<id>` that lists one author's books by series, then standalone books, then compilations and extras. Each book shows whether it is wanted or on the shelf. Its books (`AuthorBibliography` in `packages/domain/src/Library/Catalogue.ts`) come from an outside catalogue and are never stored in the model.
_Avoid_: Bibliography page, author profile

**Author watch**:
The `AuthorWatch` aggregate (`packages/domain/src/Acquisition/AuthorWatch.aggregate.ts`), keyed by the catalogue's `AuthorId` and shared by every admin. It remembers the books already listed when the watch began, so the press can record the ones that appear later.
_Avoid_: Follow, subscription, author alert

**New release**:
A book (`DiscoveredWork` in `packages/domain/src/Acquisition/RecordAuthorReleases.command.ts`) that appeared in the catalogue after an author watch began. It is **Out now** or **Upcoming**, and stays on the desk's **Watching** tab until you dismiss it or find offers for it. It is not a want, and not a `Release` in an indexer's offers.
_Avoid_: Discovery, alert, offer

**Want**:
The `Want` aggregate (`packages/domain/src/Acquisition/Want.aggregate.ts`), keyed by the `WorkId` the book will have. A want can start with just a title or an author. A request with neither is an empty search (`EmptySearch`).
_Avoid_: Request, wishlist item

**Wanted format**:
The editions you want for a work. **Ebook** means the text edition (EPUB), **Audiobook** means the audio edition, and **Both** means one of each. The pages edition (PDF) does not count toward this choice.

**Fulfilled**:
A want is fulfilled when every edition you asked for is on the shelf. The press may still be making the reading copy or aligning the pair.

**Naming**:
The `Naming` policy copies a correction from the work to the want. The want records `WantNamed` if the title or author changed.

**Withdraw**:
Stopping a want via `WithdrawWant` (`packages/domain/src/Acquisition/WithdrawWant.command.ts`). It marks the want inactive and removes it (and its catalogue entry on the desk) from the `Wanted` view; any fetch already started continues independently.
_Avoid_: Cancel, remove

The words for fetching a wanted book are in [`docs/acquiring/GLOSSARY.md`](docs/acquiring/GLOSSARY.md).

## External systems

**Personal import**:
A document a reader saves for their own use (`PersonalImport` aggregate in `packages/domain/src/Import/PersonalImport.aggregate.ts`, listed per reader in `Imports` in `packages/domain/src/Import/Imports.view.ts`). Each save gets a disjoint `PersonalWorkId` (`w-p<12 hex>`) paired with its owner's `ReaderId` (`ImportId`), stays off the shared shelf and library walk, and keeps its files under `/copies/.private/` behind authenticated `/private/` and `/imports/` routes.
_Avoid_: Upload (for the saved item), private book

**Article snapshot**:
A personal import made from a public link. The reader previews the extracted article before saving it. Prosody reads the saved copy even if the publisher later changes or removes the page.

**Original page**:
The picture of a page from a PDF that a reader added privately, listed in `originals` in its `Contents`. The room opens the PDF as text and shows its original page on request. A work's pages edition has page `pictures` instead and opens on them.
_Avoid_: Scan, facsimile

**Importer**:
The `Importer` external system (`packages/domain/src/Import/Importer.external.ts`) through which the model asks the press to prepare a staged personal import into a private reading copy or reclaim removed files, backed by `packages/press/src/PersonalImports.ts`.
_Avoid_: Converter, uploader

**Metadata**:
The `Metadata` external system (`packages/domain/src/Library/Metadata.external.ts`) that looks up a work's title, author, and `Description` from external book and audiobook catalogues (`packages/server/src/OpenLibraryMetadata.ts`).
_Avoid_: Scraper, provider

**Stacks**:
The `Stacks` external system (`packages/domain/src/Library/Stacks.external.ts`) through which the model asks the press to shelve a fetched edition into the library, implemented by `packages/press/src/Stacks.ts`.
_Avoid_: Storage, importer

**Aligner**:
The `Aligner` external system (`packages/domain/src/Narration/Aligner.external.ts`) that aligns a pair and writes its reading copy, backed by `packages/aligner/src/Aligner.ts` inside the press.
_Avoid_: Syncer, transcriber

**Copier**:
The `Copier` external system (`packages/domain/src/Reading/Copier.external.ts`) that makes a reading copy for an edition alone, handled by the press (`packages/press/src/ReadingCopies.ts`).
_Avoid_: Converter, transcoder

## Runtime parts

**Model**:
The `Prosody` domain model (`packages/domain/src/Prosody.model.ts`): its aggregates (`Want`, `Grab`, `AuthorWatch`, `Work`, `ShelfmarkClaim`, `Narration`, `Copy`, `Reading`, `PersonalImport`), views (`Wanted`, `WatchedAuthors`, `Shelf`, `Place`, `Nightstand`, `Imports`), and policies.
_Avoid_: Backend, server, database

**Runner**:
The `Runners` container pool (`packages/server/src/ProsodyLive.ts`) that hosts the model's cluster entities and policies.
_Avoid_: Worker, node

**Api**:
The `Api` service (`packages/server/src/Api.ts`): serves the web app, `/auth/*` sign-in and account routes, the desk's book search and author pages at `/catalogue/*`, private import upload, metadata and file routes at `/imports/*` and `/private/*`, `ReaderApi` at `/api`, reading copy files at `/copies/` (mounted read-only), `/health`, and `PressApi` at `/press` (refused if relayed via `x-forwarded-for`).
_Avoid_: Backend, gateway

**Session**:
The `Session` RPC middleware (`packages/domain/src/Session.middleware.ts`, implemented in `packages/server/src/Session.ts`) that checks incoming `prosody_session` cookies (enforcing `isCrossSite`) or `Authorization: Bearer` tokens against `AuthStore` and provides `Actor`, or fails with `SignedOut`. Also refers to one signed-in device record in `prosody_sessions`.
_Avoid_: Login, auth

**Press**:
The `Press` service (`packages/press/src/Press.ts`): the only part that mounts the library or writes reading copies. It walks the library, shelves fetched books, builds reading copies and prepares personal imports, implementing `Stacks`, `Aligner`, `Copier`, and `Importer`.
_Avoid_: Worker, processor, scanner

**Relay**:
The `Relay` Caddy container (`alchemy.run.ts`) that reverse-proxies `PROSODY_RELAY` on the host to `Api` inside the Docker network.
_Avoid_: Proxy, ingress

**Host**:
The machine Prosody is deployed to, configured via `.env` and read by `packages/server/src/Host.ts`.
_Avoid_: Server, box, any machine's own name

## Generated speech

**Text revision**:
One fixed version of the words, their order and their sentence identifiers. Several voices can read the same text revision.

**Generated narration**:
Speech made from a text revision, with timings for following the sentences. It leaves the work's audio edition available for a published audiobook.

**Passage**:
A run of sentences from one section, about 500 letters long, that the press reads aloud as one file. A reader can hear a finished passage while the press makes the others. The finished narration joins them all.
_Avoid_: Chunk, segment; "part" in code and technical docs
