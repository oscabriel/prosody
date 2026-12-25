# Serve app pages and copy files network-first in the service worker, and isolate kept audio under ?kept

## Decision

`packages/web/src/Worker.ts` handles same-origin `GET` requests with these strategies. Any request marked `?fresh` bypasses the worker.

1. **App navigations** (`/`, `/desk`, `/add`, `/read/*`): network-first with a 3-second start timeout (`PATIENCE = 3000`, timing headers only), caching successful responses under `"/"` and falling back to cached `"/"`.
2. **Pre-cached shell assets** (`SHELL`): cache-first.
3. **Kept audio** (`/copies/*?kept`): assembled from 8 MiB cached pieces to answer `Range` requests with HTTP `206` (falling back to the network only if piece 0 is missing). `packages/web/src/Listening.ts` appends `?kept` when `room.isKeptHere` is true.
4. **Other copy files** (`/copies/*` excluding `/audio/`): network-first, falling back to `caches.match`. Wait for the network to answer or fail for `contents.json` and text sections. The 3-second timeout on other assets would risk pairing a previous edition with the current narration if applied to text.

`packages/web/vite.config.ts` builds `Worker.ts` separately into `worker.js` with the built `assets/*` list injected as `SHELL`.

Private files, including [generated speech](0066-generated-speech-belongs-to-the-reader.md), use only the active reader's caches. Status and timeline requests fall back to a completed version only on network failure. A refusal from the host reaches the reader. A `?kept` request for speech names an immutable version and uses that reader's matching audio pieces when complete.

## Why

- Network-first with a 3-second start timeout means online readers get fresh deploys, while a slow or dead connection (such as a phone that still thinks it is online) falls back quickly to cached files. Timing only response start avoids aborting slow downloads once bytes begin arriving.
- Giving kept audio its own `?kept` URL prevents a browser `<audio>` element from mixing byte ranges fetched from the network with byte ranges served from the Cache API under the same URL, which causes media playback errors.
- Injecting the hashed `SHELL` list into `worker.js` changes `worker.js`'s bytes on every build, triggering the browser's service worker update lifecycle automatically.

## What breaks if you change this

- Removing `?kept` and intercepting normal `/copies/.../audio/...` URLs mixes network and cache ranges in the same media element, breaking seeking and playback when toggling online/offline.
- Building `worker.js` without injecting `SHELL` leaves browsers stuck on an old service worker after deploys unless `Worker.ts` itself changed.
- Raising `PATIENCE` significantly makes offline opens feel hung when the device is on a dead network.
