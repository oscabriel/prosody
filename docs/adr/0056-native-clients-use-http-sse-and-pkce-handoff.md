# Serve native clients with HTTP, SSE and a PKCE sign-in handoff

## Decision

Native clients speak to the same `Api` without re-implementing Effect RPC's WebSocket framing or registering custom redirect URIs with the OpenID Connect provider:

- **Plain HTTP, SSE and OpenAPI (`packages/server/src/Http.ts`):** `ReaderHttp` (`DomainHttp.toHttpApi`) publishes `POST /<Command>`, `GET /<View>/{key}`, Server-Sent Events `GET /<View>/{key}/watch` (for `Shelf`, `Nightstand`, `Place` and `Wanted`), and `/openapi.json`. Every call passes through `Session` middleware with `Authorization: Bearer <token>`.
- **Server-mediated OIDC bearer handoff (`packages/server/src/AuthRoutes.ts`, `packages/server/src/AuthStore.ts`):** A native client opens an in-app authentication session at `GET /auth/oidc/start?mode=bearer&challenge=<S256>&deviceName=<optional>`. Prosody sends the provider the same `/auth/oidc/callback` redirect URI used by browsers. On return, `GET /auth/oidc/callback` stores a 2-minute, single-use hashed code in `prosody_oidc_codes` and redirects to `prosody://auth/callback?code=<code>` (or `?error=sso` on provider error or cancellation). The client trades `{ code, verifier, deviceName? }` at `POST /auth/oidc/exchange` for the same `{ user, session, token }` payload returned by local bearer sign-in.
- **Conditional reading copy serving (`packages/server/src/Copies.ts`):** `/copies/<work>/...` answers both `GET` and `HEAD`, carries explicit MIME types, weak `ETag` (`W/"<size>-<mtimeMs>"`) and `Last-Modified` headers, and returns `304 Not Modified` when `If-None-Match` matches.
- **Explicit body asset manifest (`packages/domain/src/Reading/Copy.ts`, `packages/aligner/src/MarkedSections.ts`, `packages/press/src/ReadingCopies.ts`):** `contents.json` includes a sorted, deduplicated `assets` list of referenced files under `text/` (defaulting to `[]` for older copies, [ADR 0007](0007-stored-state-read-with-defaults.md)) so offline downloaders do not have to parse every chapter XHTML file to discover embedded images.

## Why

- Reusing `DomainHttp.toHttpApi` keeps the web app and native clients on one typed contract with zero duplicated authorization rules.
- Mediating native OIDC through the server's existing `/auth/oidc/callback` keeps the identity provider configured with one web callback URL while protecting the `prosody://` redirect against custom-scheme hijacking via PKCE (`challenge`/`verifier`) and single-use hashed codes.
- `HEAD`, `ETag` and `If-None-Match` let native media players and background downloaders probe file sizes, resume range transfers and detect remade reading copies without re-downloading unchanged audio.
- Listing referenced EPUB body assets in `contents.json` removes HTML parsing from native background downloads while keeping older copies working via the web client's fallback scan (`packages/web/src/DeviceCopies.ts`).

## What breaks if you change this

- Removing `.watch` entries from `ReaderHttp` breaks live updates for HTTP/SSE clients.
- Letting `POST /auth/oidc/exchange` redirect to `/login?error=sso` on failure, or checking `code` before consuming `prosody_oidc_states` in `GET /auth/oidc/callback`, strands native authentication sheets on the web login page instead of returning control to `prosody://auth/callback?error=sso`.
- Removing the post-`file` `setHeaders` pass in `Copies.ts` lets `BunHttpPlatform` replace the weak `ETag` on `GET` with its own hex tag, breaking `If-None-Match` revalidation between `GET`, `HEAD` and `304`.
- Dropping the `Schema.withDecodingDefaultKey` default on `Contents.assets` breaks decoding for reading copies written before this field existed.
