# Changelog

All notable changes to this fork are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases use
semantic versioning. Desktop and CLI share one version stream, computed at
release time.

Releases after `0.1.129` are described on the
[Releases page](https://github.com/nooblk-98/mcpx/releases), with notes generated
from merged pull requests.

## [0.1.129] - 2026-12-08

### Added

- A **Skills** page in the desktop sidebar. The skills list and skill browser
  moved there from Add-ons, and unsaved skill edits now ask before being
  discarded when you switch pages.

### Fixed

- Reuse cached npm plugins instead of missing the cache, and verify that the
  package fetched matches the version and integrity that were resolved.

## [0.1.128] - 2026-12-08

### Added

- OpenMausBot in the MCP library. The library can now install local command
  servers, taken only from the catalog bundled with the app.

## [0.1.127] - 2026-12-07

Changes after `0.1.3`, addressing the architecture and code/security audits.

### Security

- Block SSRF in skill site downloads: HTTPS only, no credentials in the URL,
  DNS resolution before fetching, rejection of loopback, private, link-local,
  CGNAT, multicast and reserved addresses, and manual redirect handling that
  re-validates every hop (maximum five).
- Make skill installs atomic: copy and validate in a staging sibling, swap into
  place, persist state, and restore the previous tree when the copy or state
  write fails. Pinned skills are still refused before any change.
- Stop CLI self-update from downloading the upstream package. Staging is
  disabled unless `MCPX_UPDATE_NPM_PACKAGE` names a fork-owned
  `@nooblk-98/...` or `@nooblk98/...` package, and the release coordinator no
  longer reads versions from the upstream npm registry.
- Rebrand the keychain service to `com.nooblk98.mcpx`, read the pre-fork
  `com.kwonye.mcpx` item once so existing secrets survive, and clear both
  services on rewrite or clear. Installing the gateway service removes the
  pre-fork LaunchAgent so only one gateway runs.
- Harden CI and releases: `contents: read` by default, write and OIDC scopes
  only on the publishing jobs, no persisted checkout credentials in build jobs,
  and commit-SHA pins for third-party actions.

### Changed

- Move fork identity to `nooblk-98`: app ID, macOS LaunchAgent label, keychain
  service, package name and URLs, privacy links and FUNDING.
- Align the app and CLI manifests at `0.1.3`, point the CLI `main` at
  `dist/cli.js`, and require HTTPS for custom catalog source URLs.
- Unify telemetry on one PostHog client, the EU host, and the telemetry
  installation ID. The legacy analytics path is now a facade over the typed
  telemetry module, so opt-out checks and IDs cannot diverge.
- Raise the desktop Vitest test and hook timeouts to 15 seconds for slower CI
  machines.

### Added

- Biome lint/format configuration and root workspace scripts (`lint`, `check`,
  `format`, `build`, `test`, `typecheck`).
- `bun run hooks:install` (also run by the root `prepare` script) to enable the
  shared Git hooks in `.githooks`.
- Tests for skill download policy, redirect re-validation, atomic install
  failure injection, update allowlisting and disabled updates, and legacy
  keychain reads.

### Removed

- Stale tracked `bin/mcpx-desktop` launcher.
- Unreferenced tracked screenshots; the remaining six images are the ones
  referenced by the README.

### Documentation

- Refresh `AGENTS.md` for Windows, macOS and Linux, the current renderer views,
  Biome, the workspace scripts and the hook installer. Remove the nonexistent
  `PluginsTab.tsx` reference.
- Add `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md` and `cli/README.md`.
- Document the fork-owned update source, the disabled-by-default CLI update
  behavior, and the keychain service migration in `docs/cli.md` and
  `docs/secrets.md`.
