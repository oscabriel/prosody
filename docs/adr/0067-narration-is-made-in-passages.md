# Narration is made in passages and published whole

## Decision

The press divides a text into passages of about 500 spoken letters that never cross a section (`packages/press/src/SpeechPassages.ts`). It makes one at a time and writes each as `<n>.m4a` with a `<n>.json` timeline, beside a `plan.json` that lists every passage and its sentences. They sit in `.private/speech/.making/<version>` until the last one is done.

While playing or waiting to play, an open page sends the sentence it wants with each request (`?from=`), and the first sentence of that passage once it has the plan. The press makes the first unmade passage from there onwards, then returns to the start for the rest. It counts a page as listening for two minutes after it last sent `?from=`. A work someone is listening to goes ahead of idle ones. Works of the same priority take turns of 12 passages, and an idle work gives way after its current passage if someone starts listening to another.

When every passage is made, the press joins the encoded audio without encoding it again, builds one timeline from the frame counts and publishes `voice.m4a` and `timeline.json` as before ([ADR 0066](0066-generated-speech-belongs-to-the-reader.md)). Only that finished recording can be kept on a device.

In the room, a time of 1,000,000 seconds or more names a passage and a position inside it (`packages/web/src/Tracks.ts`). Below that, a time belongs to the whole recording. A sentence whose passage is not ready still gets a time in that passage, so choosing it waits there. A sentence with nothing to say gets none and is passed over. The kept place stores the sentence and no time until the whole recording is open.

The player holds the current passage, up to two ready ones after it and up to two already loaded before it. It changes to the finished recording when paused or at the end of a passage.

## Why

A long text takes many minutes to make, and a reader who taps a sentence wants to hear that sentence. Short passages bring the first one within seconds.

Separate files let a page play a passage that will never change while the press makes others. Growing one file would change its length and `etag` under the player and the service worker.

Joining encoded frames keeps each sentence where its passage timeline put it. Encoding the whole again would cost time and could move the boundaries.

Finished passages survive a restart of the press, so a deploy costs at most the passage being made.

## What breaks if you change this

- Treating a sentence that is not ready like one with nothing to say sends the reader past it to the next passage that is.
- Saving a passage time as the reader's place gives other devices a time that means nothing in the finished recording.
- Changing passages inside `requestAnimationFrame` stops playback at the end of a passage when the screen is locked.
- Changing how a text is divided makes the press discard unfinished passages, because their `plan.json` no longer matches.
- Keeping passages offline would leave a device with part of a book that looks complete.
- Running two presses on one copies folder makes them overwrite each other's unfinished passage and fail the job. Restart the press through its service, not with `docker restart`, which leaves the old container running beside its replacement.
