# Drop release-age exceptions for Effect `4.2.0`

**Where:** `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`

## What is wrong

`pnpm-workspace.yaml` contains seven entries under `minimumReleaseAgeExclude` for `effect@4.2.0` and the six `@effect/*@4.2.0` packages installed with it (`@effect/platform-bun`, `@effect/platform-node`, `@effect/platform-node-shared`, `@effect/sql-pg`, `@effect/ui-devtools`, `@effect/vitest`). They were added as a temporary bypass when Effect `4.2.0` was less than a day old so pnpm's release-age guard would allow installing it.

## What it costs

Stale package-specific exceptions remain in `pnpm-workspace.yaml` once the release is past the minimum-release-age window.

## How to fix

Delete the `minimumReleaseAgeExclude` block from `pnpm-workspace.yaml` and run `pnpm install` to confirm it resolves cleanly.
