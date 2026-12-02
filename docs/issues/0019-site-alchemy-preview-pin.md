# The public site pins Alchemy to preview tarballs

**Where:** `packages/site/package.json`, and `blockExoticSubdeps` and `overrides` in `pnpm-workspace.yaml`

## What is wrong

`packages/site` installs `alchemy`, `@alchemy.run/cloudflare` and `@alchemy.run/frontend-frameworks` from immutable `pkg.alchemy.run` preview tarballs of Alchemy `main` instead of the `2.0.0-beta.87` catalog version used by the host stack.

The shared Cloudflare state store (`alchemy-state-store`) runs schema v9, which Alchemy `2.0.0-beta.87` (v8) refuses to open. Moving the whole workspace to the same preview tarballs is not a drop-in bump because `@alchemy.run/domain` and `@alchemy.run/effect-cluster` on `main` carry breaking API changes.

Two workspace-level settings keep those tarballs installing cleanly:

- **`blockExoticSubdeps: false`** in `pnpm-workspace.yaml`, because the preview tarballs resolve internal `@alchemy.run/*` subdependencies via `pkg.alchemy.run` URLs.
- **`overrides`** for `@effect/platform-bun`, `@effect/platform-node` and `@effect/sql-pg` at `4.2.0` alongside `effect`, so preview tarballs that depend on `4.1.x` do not pull a second copy into the workspace.

## What it costs

`packages/site` runs on a different Alchemy build than the host stack, installs depend on `pkg.alchemy.run` being reachable, and pnpm's exotic-subdependency guard is off for the workspace.

## How to fix

When Alchemy publishes a release that supports Cloudflare state store v9 (and once the host stack is migrated to its `@alchemy.run/domain` and `@alchemy.run/effect-cluster` changes), restore `@alchemy.run/cloudflare` and `@alchemy.run/frontend-frameworks` to the `pnpm-workspace.yaml` catalog, point `packages/site/package.json` back at `"catalog:"`, remove `blockExoticSubdeps: false`, and drop any `@effect/*` overrides that are no longer needed.
