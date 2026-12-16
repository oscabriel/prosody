# Prosody

Read the root `CLAUDE.local.md` first if present. Keep its contents private. Commit only on request and only after `pnpm check` passes.

## Public repository

- Use "the host" and `example.com`. Keep real machine names, domains, IPs, usernames, home paths and other host services out of tracked files, tests and commit messages.
- Read host settings from `.env` through `packages/server/src/Host.ts`. Update `.env.example` and the assumption table in `docs/hosting.md` with them.
- Name acquisition services only in code, settings and `docs/acquiring/`. Elsewhere, including commits and the site, say the desk can fetch a book and point to that directory.

## Books and deployments

- Only the press may add copies to the library. Never alter originals or move or delete downloads. Work on copies in tests and experiments.
- Before accessing a network library, run `timeout 8 ls <path>`. If it fails, report the outage and leave the mount alone.
- Test the desk with stand-ins or an isolated `ALCHEMY_STAGE`. A live want performs real searches and fetches books.
- Deploy the host with `pnpm run deploy --yes`. Bare `pnpm deploy` invokes a different command. Preserve `.alchemy/` while the stack is up. The site deploys separately with `pnpm --filter @prosody/site run deploy`.

## Changes

- Before editing, read the relevant section of `docs/how-it-works.md`, scan `docs/adr/` and `docs/issues/` and read matching decisions. For acquisition, desk or shelving changes, also read `docs/acquiring/`.
- Use and update `GLOSSARY.md` and the acquisition glossary for new concepts. Update matching reader docs in `packages/site` alongside behavior changes.
- Keep code and config free of comments, including shebangs and suppression directives. Put rationale in `docs/adr/` and workarounds in `docs/issues/`. Fix faulty vendored rules in `tools/oxlint/anti-slop`.
- Limit domain imports to `effect` and `@alchemy.run/domain`. Read `node_modules/effect/AGENTS.md` first and follow it over local conventions. For UI, use its `ai-docs/src/90_ui/` guides. Add unstable modules to `allowedUnstableApis` in `tsconfig.base.json` before use.
- Check installed Alchemy source and domain, cluster and Docker docs before using beta APIs. Keep Alchemy current. Pair Effect UI devtools with Effect and upgrade TypeScript, tsrs, Oxlint and `@effect/tsgo` together per `node_modules/@effect/tsgo/README.md`.
