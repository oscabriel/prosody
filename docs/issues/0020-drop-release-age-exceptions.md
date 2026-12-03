# Drop release-age exceptions for Alchemy `2.0.0-beta.88`

**Where:** `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`

## What is wrong

`pnpm-workspace.yaml` contains eighteen entries under `minimumReleaseAgeExclude` for `alchemy@2.0.0-beta.88`, its `@alchemy.run/*@2.0.0-beta.88` packages and their `@distilled.cloud/*@1.0.0-rc.23` dependencies. They were added as a temporary bypass when `2.0.0-beta.88` was less than a day old so pnpm's release-age guard would allow installing it.

## What it costs

Stale package-specific exceptions remain in `pnpm-workspace.yaml` once the release is past the minimum-release-age window.

## How to fix

Delete the `minimumReleaseAgeExclude` block from `pnpm-workspace.yaml` and run `pnpm install` to confirm it resolves cleanly.
