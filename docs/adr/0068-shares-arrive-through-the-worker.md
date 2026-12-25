# Take shares through the service worker

## Decision

An installed Prosody offers itself in the share menu of browsers that support a web app's [`share_target`](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/share_target). The manifest sends a share as a `POST` to `/add`. The service worker answers it on the device: it reads the title, text and address, and redirects to `/add` with them in the address fragment ([`SharePath.ts`](../../packages/web/src/SharePath.ts)). The browser never sends a fragment to the host.

At startup the app moves the fragment into session storage and replaces the address with `/` ([`Share.ts`](../../packages/web/src/Share.ts)). The shelf takes it once the reader is signed in and opens **Add to Prosody** already filled in. A waiting share stops the installed app from reopening the last book.

One link with up to 300 characters beside it opens as a link, and those words stay ready under **Text or file**. Text with no link, with several links or with more words than that opens as text. Nothing is fetched until the reader presses **Preview**, and nothing is saved until they press **Save to shelf**.

Opening `/add#url=<encoded address>` does the same without a worker, so an iPhone Shortcut can use it.

## Why

A share can carry a private address or passage. Sending it to the host in a query string would leave it in access logs before the reader had seen it. Handling the `POST` on the device also leaves the [refusal of other sites' requests](0015-other-sites-pages-refused.md) as it is.

Session storage lasts through a trip to a sign-in provider and back in the same tab, and ends with the tab.

## What breaks if you change this

- Fetching or saving as soon as a share arrives lets any page that links to `/add#url=…` make the host act for the signed-in reader.
- Changing `share_target` to `GET` puts shared text in the address the host receives whenever the worker is not running.
- Removing `/add` from `ROUTED` in [`Page.ts`](../../packages/server/src/Page.ts) or from the worker's app pages breaks the redirect, online or offline.
