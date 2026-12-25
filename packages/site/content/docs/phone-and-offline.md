---
title: On your phone, and offline
summary: Installing Prosody to a phone home screen, lock-screen playback, offline reading and keeping books on a device.
section: Read and listen
order: 8
---

Prosody is a web app that installs directly from your browser. Once installed, it opens full screen, shows playback controls on the lock screen and works without a network connection.

## Installing on a phone

There is no app store listing. Open your Prosody address in the browser, sign in, and add it to the home screen:

- **iPhone or iPad (Safari).** Tap Share, then **Add to Home Screen**.
- **Android (Chrome).** Open the browser menu, then tap **Add to Home screen** or **Install app**.

## Sharing to Prosody

On Android, install Prosody from Chrome and open it once. It then appears in the share menu of other apps. Share a link or some text, choose **Prosody**, and **Add to Prosody** opens with it filled in. Choose **Preview**, check it, then choose **Save to shelf**. Files cannot be shared this way yet.

iPhones and iPads do not offer web apps in the share menu. You can make a shortcut in Apple's Shortcuts app to share links instead:

1. Create a shortcut, open its info (**i**) panel, turn on **Show in Share Sheet** and set it to receive **URLs**.
2. Add **URL Encode** and choose **Shortcut Input**.
3. Add **URL**, enter `https://prosody.example.com/add#url=` with your own Prosody address, and insert **URL Encoded Text** straight after it.
4. Add **Open URLs**.

The shortcut opens Prosody in your browser rather than the installed app, so sign in there once. What you save appears in both.

## Lock-screen playback

While audio plays, Prosody sends the cover, title, author, current chapter and position to your lock screen and media controls. You can play, pause, scrub, switch chapters, skip back 15 seconds and skip forward 30 seconds without unlocking your phone.

When installed to a phone home screen, reopening Prosody returns to the book you were last reading. While a synced book plays on screen, Prosody requests a screen wake lock so the display stays lit while you read along.

## Reading without a network

A service worker caches the app itself so Prosody opens even when your device is offline. When it cannot reach your host:

- An offline banner appears at the top of each screen. Inside a reading room, it confirms that your place is saved on the device and will be sent when you reconnect.
- The shelf shows only the books kept on that device. Clicking **Show all titles** reveals the rest of the library, labelled `Not on this device`, until you are back online.
- The desk disables its form and action buttons until the connection returns.
- Every place you reach while offline is stored in local browser storage and sent to the host as soon as the connection returns.

## Keeping a book on a device

To read or listen offline, open a book while online and click **Keep on this device** in the book menu (**···**), or **Keep** in the full player. Prosody downloads the book's entire reading copy into browser cache storage: its text, timeline, cover, rendered PDF pages and audio (fetched in 8 MB pieces).

A book that is still `Syncing…` or `Not synced` cannot be kept yet. The book menu says `Available to keep once synced`.

For books with audio, **Keep on this device** in the book menu shows the size of the audio. If the browser does not have enough room, Prosody says how much space the download needs and how much is left.

While downloading, the book menu displays progress and a **Stop** button, and the top bar across the app tracks progress as well. Leave Prosody open and on screen until it is done, because phones pause web apps in the background. Prosody tries to keep the screen lit while it downloads. If the connection drops or the app closes, the download carries on from where it was once Prosody is open and can reach your host. Once stored, the book shows `Kept` on the shelf (and its size badge in list view), and the **On this device** filter chip shows how many books are kept and how much space they occupy.

| Edition type | Typical size on device |
|---|---|
| Synced book or audio alone | Roughly the size of its `.m4b` file |
| Text alone (EPUB) | A few megabytes |
| Printed pages (PDF) | Depends on page count (each page is stored as a 1600 px JPEG) |
| PDF you added privately | Often under 200 KB a page, including its text and page pictures |

To free space, open the book menu, click **Remove** and confirm. Removing a kept copy deletes only the browser cache on that device. Your reading place and the copy on your host stay untouched.

Personal imports can be kept on your device the same way. They are stored separately per account and cleared automatically from the device if you sign out or switch accounts. Stopping a first download of a personal import clears the partial copy. If you remove an import from your shelf on another device, this device closes the open import, stops any download and clears the kept copy when it receives the change.

### Generated narration

You can keep a narration once all of it is ready. While the host is still preparing it, listening needs a connection. A phone may also pause Prosody in the background if playback has to wait for the next part with the screen locked.

Choose **Keep on this device** in the book menu. If you already have the text, choose **Keep the narration too**. Keep the book open until you see **Narration kept too**. If the download is interrupted, it carries on when your connection returns or the next time you open the book online. You can keep reading the text during the download. Once the voice is on your device, you can tap a sentence to hear it even without a connection.

Generated narration belongs to your account, including when the book is on the shared shelf. Removing a book from the device also removes its downloaded narration. Signing out or switching accounts clears all your downloaded narration. A shared book's text stays on the device.

## Limits to keep in mind

- **Phone audio is lightly tested.** Background playback, lock-screen controls and offline playback have only been verified on an iPhone in short runs of one to four minutes. Long sessions, interruptions (calls, other apps, Bluetooth) and Android playback are untested.
- **Browser storage eviction.** Prosody asks your browser not to clear kept books, but a browser may refuse and remove them when the device runs low on space. When the browser refuses, the book menu warns you on kept books. Installing Prosody to the home screen makes a refusal less likely. If a copy is cleared, keep the book again when you are back online.
- **Native app.** There is no native mobile app yet. A native iOS app is planned next.
