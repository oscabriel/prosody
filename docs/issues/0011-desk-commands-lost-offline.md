# Desk commands lost offline are not retried

**Where:** `packages/web/src/Wants.ts`, `packages/web/src/Correcting.ts`, `packages/web/src/Grabs.ts`, `packages/web/src/Watches.ts`, `packages/web/src/AuthorUpdate.ts`, and the views in `packages/web/src/Desk.ts`, `packages/web/src/Grabbed.ts` and `packages/web/src/Watched.ts` (compared with `packages/web/src/Places.ts`)

## What is wrong

Places kept offline are stored in `localStorage` with their `commandId` and replayed when the connection returns (`sendWaiting` in `packages/web/src/Places.ts`). Desk commands have no offline queue; instead, the desk operates online-only:

- While `!hub.isOnline`, the desk shows an offline banner and disables its form fields, **Want it** and action buttons (`Desk.ts`, `Correcting.ts`, `Grabbed.ts`, `Watched.ts`).
- `submittedWant` (`Wants.ts`) and `submittedCorrection` (`Correcting.ts`) reject submissions while `!hub.isOnline`, preserving the form fields (`"Can't reach the desk. Your book is still in the form."` / `"Can't reach the desk. Your correction is still in the form."`).
- `clickedSearchAgain` and `withdrawing` (`Wants.ts`), `clickedGrab` and `movingGrab` (`Grabs.ts`), `clickedFindRelease`, `clickedDismissRelease` and `unwatching` (`Watches.ts`), and `clickedWatch` and `confirmedAction` (`AuthorUpdate.ts`) each check `hub.isOnline` before sending, so confirming a dialog opened before the connection dropped sends nothing and shows `"Can't reach the desk, so nothing was sent."`.
- When any desk command fails with `Unknown` (such as a dropped connection mid-request), `deskFailed` in `Wants.ts` marks the connection lost and shows `"Not sent: the model could not be reached."`, discarding the command and its `commandId`.

## What it costs

If a desk action's response is lost in transit, it is not retried automatically. The reader must notice the message and submit again, which allocates a fresh `commandId` (and for `WantBook`, mints a second work id if the first request actually reached the server).

## How to fix

Either:

- Persist pending desk commands with their `commandId` in `localStorage` and replay them on reconnect, following `packages/web/src/Places.ts`, or
- Retain the `commandId` when a desk command fails with `Unknown` and provide a manual retry that resends the same command.
