# Browsing keeps the listening place

## Decision

The page on screen and the point reached in the audio can differ. The player owns the listening place during playback and after a pause. A reader can turn pages, scroll, look up a chapter, change the type size or switch layouts without seeking. Play resumes the audio and brings the spoken sentence back into view.

Choosing a sentence is an explicit seek. A tap or click in the reading area starts playback at that sentence. In a gap between lines or in a margin, the room uses the nearest visible sentence. If the sentence has no recording, the nearest spoken sentence in that chapter takes its place. On a text that offers narration, a tap requests it. Touch taps act immediately. A mouse click waits 300 ms so a second click can select a word without starting playback. A horizontal swipe turns the page. Selections, long presses, zoom gestures and actions on controls must leave playback alone.

The sentence stays the common reference across layouts and recordings ([ADR 0008](0008-a-place-is-a-sentence.md)). A time within a sentence only makes sense on the matching timeline. A recording and a generated voice can speak the same sentence at very different times.

Allow one microsecond at sentence boundaries. Chromium can report a seek to 1.001 seconds as 1.000999 seconds. A strict comparison would assign that seek to the previous sentence or clear the first highlight.

## Why

Pausing to look back at a passage used to replace the listening place with the first visible sentence of each page. Turning back to the original page still lost the point in the recording where the reader paused. A late image load could have the same effect as a deliberate page turn.

## What breaks if you change this

Saving a new listening place whenever a page settles makes resuming depend on the screen size. Giving an edge tap two meanings makes it easy to turn the page while trying to hear a line near the margin. Handling the click that follows a touch gesture a second time can start playback after a swipe.
