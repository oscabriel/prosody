# Keep a private article snapshot

## Decision

A reader can use a public article link as the source of a [personal import](0063-personal-imports-stay-private.md). The host fetches the page when the reader asks for a preview. Saving uses the previewed content. Opening the saved article, listening to it or keeping a copy on a phone must work without contacting the publisher again.

The fetcher only accepts public web destinations. Check the destination again for each redirect and image, and connect to the checked address. Limit the work, elapsed time and bytes. The fetcher gets no browser cookies, host credentials or access to the library. Treat the response as untrusted input. Extract the article without running scripts and rebuild the supported content with local assets. If extraction fails, the reader can still paste the text.

Build the API services in the container scope. Each preview takes a permit for its reader from a scoped map. If registration closes that scope before the first request arrives, the map interrupts every signed-in preview and the server answers 503.

## Why

The publisher can change the words or take the page down. A stable snapshot keeps sentence identifiers, listening times and the reader's place meaningful. A second fetch at save time could also publish different content from what the reader approved.

## What breaks if you change this

Checking only the original URL lets redirects or embedded resources reach services on the host's network. Resolving a name a second time when connecting can reach a different address. Leaving remote images in the saved page discloses subsequent reading activity and makes the article dependent on the publisher.
