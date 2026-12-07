# Contributing

Thanks for contributing to mcpx. This repository is a fork of
[kwonye/mcpx](https://github.com/kwonye/mcpx); desktop releases and auto-updates
come from [nooblk-98/mcpx](https://github.com/nooblk-98/mcpx/releases).

Read [AGENTS.md](AGENTS.md) first. It defines the engineering rules for this
repo: think before coding, keep changes surgical, and verify with tests.

## Prerequisites

- [Bun](https://bun.sh) 1.4.0 (pinned by `packageManager`)
- Node.js >= 20, to run the built CLI
- Git

The desktop app builds on macOS, Windows and Linux. The `desktop-install*`
scripts and `/Applications` workflow are macOS-only.

## Set up a clone

```bash
git clone https://github.com/nooblk-98/mcpx.git
cd mcpx

# Root: Biome and the shared Git hooks
bun install
bun run hooks:install

# Packages are installed separately; this repo does not use Bun workspaces
cd cli && bun install
cd ../app && bun install
```

`bun install` at the root runs `prepare`, which also enables the hooks. Running
`bun run hooks:install` again is harmless.

## Common commands

From the repository root:

| Command | What it does |
| --- | --- |
| `bun run lint` | Biome lint, errors only |
| `bun run check` | Biome lint and format check |
| `bun run format` | Write Biome formatting changes |
| `bun run typecheck` | Desktop TypeScript typecheck |
| `bun run test` | CLI and desktop unit tests |
| `bun run test:cli` | CLI tests only |
| `bun run test:app` | Desktop unit/component tests only |
| `bun run build` | Build the CLI, then the desktop app |

Package commands:

```bash
# CLI
cd cli
bun run dev -- --help    # run from source
bun run build            # build dist/
bun test                 # bun:test suite

# Desktop
cd app
bun run dev              # Electron with HMR
bun run dev:inspect      # HMR with a DevTools port
bun run build            # bundled app
bun run test             # Vitest + React Testing Library
bun run e2e              # Playwright; install browsers with bunx playwright install
```

The desktop app bundles `cli/dist`, so build the CLI before packaging the app.
`bun run build` at the root does that in the right order.

## Before opening a pull request

1. `bun run lint`
2. `bun run typecheck`
3. `bun run test`
4. For desktop UI or workflow changes, `cd app && bun run e2e`
5. For packaging or bundling changes, `bun run build`
6. Update the docs for user-visible behavior: [README](README.md),
   [AGENTS.md](AGENTS.md), [CHANGELOG.md](CHANGELOG.md), `docs/`, or
   `cli/README.md` as appropriate.

Add tests with the change. New CLI core logic belongs in `cli/test/`; new UI
components belong in `app/test/components/`; significant user flows belong in
`app/e2e/`.

## Branches, commits and pull requests

- Branch from `main` and open a pull request. Do not push directly to `main`.
- Use the prefixes already in the history: `fix:`, `feat:`, `chore:`, `ci:`,
  `refactor:`, `test:` and `docs:`.
- Keep each commit focused. Do not mix documentation or formatting with a
  behavior change unless the change requires it.
- Never commit secrets, tokens, keychain dumps or real configuration files.

The pre-push hook at `.githooks/pre-push` runs the CLI and desktop builds,
tests and E2E when you push to `main` or `master`; it does not run for feature
branches. `git push --no-verify` skips it, but CI still validates the pull
request.

## Continuous integration

- Every pull request runs Biome lint, the desktop typecheck, and the Linux unit
  test lane.
- Pushes to `main` run the same lanes.
- The full three-OS test matrix is manual: **Actions → ci → Run workflow**.
- Pushing component changes to `main` starts the release workflow, which builds
  all platforms and creates the GitHub Release. npm publishing is an opt-in job
  controlled by the `PUBLISH_NPM` repository variable.

## Security

Do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contribution is licensed under the
repository's [MIT License](LICENSE).
