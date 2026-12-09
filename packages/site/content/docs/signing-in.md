---
title: Configure Caddy and sign-in
summary: How to put Caddy in front of Prosody and configure reader accounts, OpenID Connect single sign-on and admin roles.
section: Set up
order: 5
---

Prosody supports multiple readers sharing one library. Every reader has their own reading places, currently reading list (nightstand) and signed-in devices. Admins can also use the desk (Prosody's want-list screen), realign books, remake reading copies and manage readers.

You can sign in with single sign-on via OpenID Connect (OIDC), with built-in local accounts, or with both side by side.

## Caddy configuration

Run Caddy directly on the host (or with host networking) so it can reach the relay locally on `127.0.0.1`:

```
prosody.example.com {
	reverse_proxy 127.0.0.1:3023
}
```

If you changed `PROSODY_RELAY` in `.env`, replace `127.0.0.1:3023` with your value. The relay trusts private-range proxy headers so `X-Forwarded-Proto` and `X-Forwarded-For` reach the API. Set `PROSODY_PUBLIC_URL=https://prosody.example.com` in `.env` to pin the canonical public origin for `Secure` cookies and OIDC callbacks.

Because Prosody handles its own accounts and sessions, it works over your LAN, over a tailnet or anywhere Caddy serves it over HTTPS. A DNS-01 challenge (proving domain ownership via DNS records) lets Caddy obtain a TLS certificate for a private hostname without opening ports to the public internet.

## Signing in with OpenID Connect

Any standard OIDC provider supporting Authorization Code + PKCE (such as Pocket ID, Authelia or Authentik) works with Prosody.

1. Register an OIDC client in your provider with this callback URL:

   ```text
   https://prosody.example.com/auth/oidc/callback
   ```

2. Add the client settings to `.env` and redeploy:

   ```sh
   PROSODY_PUBLIC_URL=https://prosody.example.com
   OIDC_ISSUER_URL=https://id.example.com
   OIDC_CLIENT_ID=<your-client-id>
   OIDC_CLIENT_SECRET=<your-client-secret>
   OIDC_DISPLAY_NAME=Pocket ID
   OIDC_ADMIN_GROUP=admins
   ```

   Leave `OIDC_CLIENT_SECRET` blank if you register a public PKCE client. You can also override `OIDC_SCOPES` (defaults to `openid profile email groups`). If your API container cannot reach `OIDC_ISSUER_URL` directly because of split-horizon DNS (when the hostname resolves differently inside Docker), set `OIDC_INTERNAL_URL` to the address reachable from inside Docker while keeping `OIDC_ISSUER_URL` as the public issuer.

3. Open Prosody and click **Sign in with Pocket ID** (or the label you set in `OIDC_DISPLAY_NAME`).

Anyone who authenticates with your OIDC provider gets a reader account automatically on first sign-in. Members of `OIDC_ADMIN_GROUP` (default `admins`) receive the `admin` role, and later OIDC sign-ins re-sync that role (without demoting the last remaining admin). The very first user on a fresh install is also made an admin so an OIDC-only host cannot lock itself out. Set `PROSODY_LOCAL_AUTH=false` if you want OIDC to be the only way in.

## Built-in local accounts and invites

When `PROSODY_LOCAL_AUTH` is enabled (the default), Prosody needs no external identity provider:

1. On a fresh install with no accounts yet, opening Prosody takes you to `/setup` to create the first admin account.
2. Once signed in, open your name in the top bar (or the **Account** tab on a phone) to rename your current device, review or sign out other devices, or sign out.
3. On the same **Account** screen, admins can create single-use 7-day invite links (`/invite/<token>`), copy or share them (**Share…** where supported), revoke pending invites, change reader roles and remove readers.
4. Passwords are hashed with `scrypt`, verified in constant time and protected by a per-username rate limit.

## Sessions and devices

Each browser or app sign-in creates a 90-day sliding session stored in Postgres (only the SHA-256 hash of the session token is kept). Browsers use an `HttpOnly; SameSite=Lax` cookie paired with cross-site request checks, and every endpoint also accepts `Authorization: Bearer` tokens for native clients.

Each session starts with a friendly device name parsed from the browser's `User-Agent` (such as `Safari on iPhone`), which you can rename on the **Account** screen. That name appears under **On the nightstand** and in reading-room notices when you have read further on another device.

## If sign-in fails

See [Troubleshooting sign-in](/docs/troubleshooting#signing-in) for `/login?error=sso`, `403`, and `401` errors and how to check the API logs.
