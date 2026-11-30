# Effect UI is installed from a pre-release snapshot

**Where:** the `catalog`, `overrides` and `peerDependencyRules` sections of `pnpm-workspace.yaml`, and `allowedExperimentalApis` in `tsconfig.base.json`

## What is wrong

`@effect/ui`, `@effect/ui-kit` and `@effect/ui-devtools` are not published to npm. The catalog installs each one from a `pkg.pr.new` URL pinned to commit `0d152f5` of the Effect UI repository ([ADR 0055](../adr/0055-the-interface-runs-on-effect-ui.md)). Three workarounds keep that install working:

- **`overrides`** pins `@effect/ui` and `@effect/ui-kit` to the same URLs. Their dependants declare them as `^0.0.0` peers, which would otherwise resolve to npm: `@effect/ui-devtools`'s peer on `@effect/ui-kit` fails to install, and a second copy of `@effect/ui` makes `effecttsgo/duplicate-package` fail lint. `overrides` also pins `effect` to `4.1.4`.
- **`peerDependencyRules.allowAny`** silences the warnings for those `^0.0.0` peers, which a URL install never satisfies.
- **`peerDependencyRules.allowedVersions`** accepts `effect` `4.1.4` for ui-kit's `effect ^4.1.6` peer. Both apps were checked against `4.1.4`, not `4.1.6`.

Every Effect UI export is marked experimental, so all three packages are listed in `allowedExperimentalApis`; without that, lint warnings fail `pnpm check`.

No package in the workspace depends on `foldkit` any more. It remains only in `pnpm-lock.yaml`, as an optional peer of `@alchemy.run/domain`, together with the `@effect/platform-browser` it needs; neither is in the catalog.

## What it costs

Effect UI can change without notice between commits, and upgrading means moving the commit in all five URLs at once and checking both apps again. Peer warnings for these packages are hidden, so a real mismatch would also go unreported. ui-kit runs on an older `effect` than it asks for.

## How to fix

When Effect UI is published to npm, replace the URLs in the catalog with a version, then remove the two Effect UI `overrides` and `allowAny`. Raise `effect` to a version ui-kit accepts and remove `allowedVersions`. Keep `allowedExperimentalApis` for as long as the exports are marked experimental.
