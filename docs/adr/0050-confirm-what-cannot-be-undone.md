# Confirm actions that cannot be undone, and answer reversible ones with a toast

## Decision

User actions in `packages/web` are divided by whether they can be taken back cheaply:

- **Nine actions require confirmation:** realigning an open synced book (`Realign`), remaking an open edition alone's reading copy (`Remake`), removing a kept copy (`RemoveCopy`), withdrawing a want (`Withdraw`), abandoning a grab (`Abandon`), releasing a payload (`Release`), signing out another device (`RevokeSession`), revoking an invite (`RevokeInvite`) and removing a reader (`RemoveReader`) dispatch `RequestedConfirm` with a `ConfirmAction` (`packages/web/src/Model.ts`). The page that asked (the desk in `packages/web/src/Desk.ts`, the account page in `packages/web/src/AccountUpdate.ts` or the room in `packages/web/src/RoomUpdate.ts`) holds the action in its own `confirm` and opens the shared `<dialog id="confirm-dialog">` (`confirmDialogView` in `packages/web/src/Ui.ts`) with focus placed on **Cancel** (`#confirm-cancel`). Only `ConfirmedAction` carries the action out. Pressing `Escape`, clicking outside the dialog panel or navigating to another route cancels it. Retrying an unmade or failed book (`unmadeView` in `packages/web/src/Room.ts`) sends `ClickedRealign` directly without a dialog because there is no reading copy to lose.
- **Reversible actions run immediately and show a toast:** finishing, setting aside, keeping a copy, setting a sleep timer, wanting a book, searching again, correcting a title, grabbing, resuming, renaming a device, copying an invite link and changing a reader's role display a toast (`showToast` in `Ui.ts`) for 4.2 seconds (`TOAST_DURATION` in `packages/web/src/Hub.ts`), pausing the timer while hovered or focused. Finishing and setting aside close the room (`closing` in `packages/web/src/RoomUpdate.ts`) and show a shelf toast with an **Open again** link.

The toast is rendered once by the hub, outside every page, so it survives route transitions. Its text is announced through the single polite live region (`liveRegionView`) rather than a `role="status"` on the toast itself, avoiding duplicate announcements.

## Why

Previously, no action asked for confirmation: a single misclick could withdraw a want or evict hundreds of megabytes of cached audio from a phone. Confirming every action would create prompt fatigue, so confirmation is reserved for actions that discard work, delete a large local copy, revoke access or affect state outside Prosody. Everything else is one click to reverse, which a toast with an **Open again** link covers cleanly.

Defaulting focus to **Cancel** ensures an accidental `Enter` never confirms a destructive action.

## What breaks if you change this

- Wiring a button for an open book's realignment or remake, removing a kept copy, withdrawing a want, or abandoning or releasing a grab straight to `ClickedRealign`, `ClickedRemoveCopy`, `withdrawing` or `ClickedGrabMove` bypasses the confirmation dialog.
- Adding a confirmation dialog to finishing or setting aside adds friction to the normal way of leaving a book when the shelf toast already offers **Open again**.
- The dialog is opened with native `showModal()` (`.modal()` in `confirmDialogView`, [ADR 0055](0055-the-interface-runs-on-effect-ui.md)), which makes the page inert, traps Tab and turns `Escape` into the `cancel` event that cancels the action. The scrim is drawn by `dialog.confirm-dialog[open]` itself, so `::backdrop` stays transparent; giving `::backdrop` a colour as well doubles the scrim, and opening the dialog with `show()` instead loses the inert page and the Tab trap.
- Adding `role="status"` back to `.toast` causes screen readers to announce every toast twice (once from the toast and once from `liveRegionView`).
- Rendering `toastView` inside a route view drops the toast whenever finishing or setting aside navigates back to the shelf.
