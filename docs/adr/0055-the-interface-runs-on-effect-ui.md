# Build the web app and the public site on Effect UI

## Decision

`packages/web` and `packages/site` are built on Effect UI (`@effect/ui`, with `@effect/ui-kit` and `@effect/ui-devtools`), pinned to one pre-release commit ([issue 0017](../issues/0017-effect-ui-is-a-pre-release-snapshot.md)). This replaces Foldkit and `@alchemy.run/domain/Foldkit` in both packages.

- **A headless hub:** cross-cutting state lives in one headless component, `Hub` (`packages/web/src/Hub.ts`), which owns `HubKey` (`packages/web/src/HubContract.ts`). It shares the active route, sign-in state, connectivity, device places, kept copies, appearance, `roomAnswer` outcomes, and the shelf, nightstand and desk snapshots. Pages subscribe via `reads: { hub: HubKey }` and request changes with `$.send(HubKey, …)` (the requests listed in `HUB_RECEIVES`). The room reports `RoomReport` (playback state and toast placement) upward through `collects`, and `collects.onChange` dispatches `SettledReports` so stale-socket reloads fire reliably as soon as listening stops. The root `App` (`packages/web/src/Main.ts`) holds no state of its own: it mounts `Hub` and renders the screen returned by `screenOf`. Pages import `HubKey` from `HubContract.ts` rather than `Main.ts`, keeping the module graph acyclic.
- **One room per book:** `RoomPage` is keyed `room-<work>`. Switching books unmounts the previous room and stops its local commands, subscriptions and mounts, while `withRoom` (`packages/web/src/Steps.ts`) stays as a second check on work-scoped messages. Room-initiated domain commands that must outlive closing the room (`OpenBook`, `FinishBook`, `SetAside`, `RealignNarration`, `RemakeCopy`) run on `Hub` via `HubRequest`, which feeds `opened`, `remakeOk` and `remakeFailed` results back to the room through `HubShared.roomAnswer`. `RoomPage.init` also issues an immediate `SeatRoom` command so the `Place` watch and room subscriptions start alongside `OpenCopy`.
- **A local domain adapter:** `packages/web/src/Prosody.ts` wraps `ReaderApi.Client` directly. Each of the fourteen domain commands is a `Command.Service` named after its domain tag (`KeepPlace`, `WantBook`, …) returning `Succeeded` or `Failed` (`Rejected`, `Denied` for `SignedOut`, or `Unknown`). View watches run through `watchView` as ordinary subscriptions keyed by `[key, isEnabled]`. The `Place` watch is created only when the room holds a real reading id, eliminating the old `w-none` stand-in key.
- **Two command-id lanes:** both emit `<uuid>:<n>` ids via `next` (`Prosody.ts`). The hub lane, seeded from `flags.session`, numbers `KeepPlace` synchronously so each id is written to local storage before the command leaves the browser. `CommandLedger`, seeded with a second random UUID, numbers the other thirteen domain commands inside their services.
- **Subscriptions for domain views, queries for accounts:** `Shelf`, `Nightstand`, `Wanted` and `Place` remain snapshots stored in component state and fed by subscriptions. Account lists (`Sessions`, `Invites`, `Users`) and `CheckInvite` run as `Query.Service`s (`packages/web/src/AccountQueries.ts`, `packages/web/src/AuthCommands.ts`), with account mutations invalidating `AccountTag` and applying optimistic patches (including device renames).
- **Native modal confirmation:** `confirmDialogView` (`packages/web/src/Ui.ts`) renders a native `<dialog>` controlled with `.modal()` (`showModal()`), pairing with `ConfirmBackdrop` (which checks both `pointerdown` and `click` targets). The desk, account page and room each own their own `confirm` state.
- **Desk tabs from ui-kit:** the desk's wants and grabs tab strip uses ui-kit `Tabs` (`makeTabs` in `packages/web/src/Desk.ts`) for `root`, `list` and `tab` roving keyboard focus, while rendering `#panel-wants` and `#panel-grabs` directly with exact `aria-labelledby` links to `#tab-wants` and `#tab-grabs`. No other ui-kit module is used.
- **`/auth/*` links cancel router interception:** each auth link cancels unmodified primary clicks with `preventDefault` and performs a full browser navigation through `HardNavigation` (`packages/web/src/HardNavigation.ts`), while letting modified clicks open in a new tab normally. Full reloads after sign-in, sign-out or reader switches also go through `HardNavigation`.
- **The public site:** `packages/site` parses and renders Markdown with Effect UI's built-in pipeline (`@effect/ui/html/MarkdownVite`, `@effect/ui/html/Markdown`) and prerenders static pages with `HtmlServerVite`. An inline `appMarker` plugin in `packages/site/vite.config.ts` injects the root placeholder in both dev and build so tracked `index.html` contains no HTML comments. `packages/site/alchemy.run.ts` deploys `dist/` via `Cloudflare.Website.StaticSite`.

This supersedes the Foldkit parts of [ADR 0045](0045-the-site-is-its-own-stack.md) and the note on Foldkit's `Dom.showDialog` in [ADR 0050](0050-confirm-what-cannot-be-undone.md).

## Why

- Effect UI is built on Effect 4, as the rest of Prosody is, so the interface uses the same services, layers, schemas and tests.
- Effect UI allows only a headless component to own shared state, and a parent cannot message its children. One headless hub that pages read from and send requests to keeps the state Foldkit held in one root model in one place.
- Keying the room by work makes Effect UI end a closed book's work for us, instead of relying on every handler to compare work ids.
- The model views must keep their last snapshot while a watch is off (the offline shelf and desk), restart only when their key or `isEnabled` changes, and report a failure apart from a defect. A query's caching and idle expiry would change all three. The account lists are plain server data on one page, which is what queries are for.
- A single counter in the hub would need every page to route its commands through the hub. The server treats `commandId` only as an idempotency key, so a second counter with its own UUID cannot collide with the first.
- ui-kit's dialogs render a popover `<div>`, which would break `dialog.confirm-dialog`, `[open]` and `::backdrop` in `packages/web/src/styles/components.css`. A native modal dialog gives the inert page, the Tab trap and the `cancel` event without code of our own.
- The router treats any link it can parse as an in-app move, and the web app's catch-all `NotFound` route parses every path. Without the cancelled click, single sign-on would never reach the server.
- Effect UI's Markdown pipeline produces the same document shape and frontmatter handling as `@foldkit/markdown`, so the site needed no new parser.

## What breaks if you change this

- Giving `Hub` a view, or moving it below a page, fails to compile: only a headless component can share state. Importing `Main.ts` from a page creates an import cycle.
- Dropping the `room-<work>` key lets a late reply for one book land in another book's room.
- Adding a stand-in key to the `Place` watch brings back a subscription to a work that does not exist if `isEnabled` is ever wrong.
- Numbering `KeepPlace` from the ledger lane picks its id only when the command runs, so the id cannot be saved with a queued place, and a place resent after a reload goes out under a new id.
- Turning the model views into queries clears the shelf and desk while offline.
- Replacing the native dialog with ui-kit's `Dialog` or `AlertDialog` breaks `dialog.confirm-dialog`, `[open]` and `::backdrop` in `components.css`.
- A new `/auth/*` link without its cancelling click handler is swallowed by the router and shown as a missing page.
- Writing the app marker into `packages/site/index.html` fails `pnpm comments`. Removing `appMarker` makes `HtmlServerVite` fail the build.
