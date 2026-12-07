<div align="center">

<img src="design/icon-preview-512.png" width="112" height="112" alt="mcpx logo">

# mcpx

**One local gateway for all your MCP servers, skills, and AI clients.**

[![Release](https://img.shields.io/github/v/release/nooblk-98/mcpx?label=release)](https://github.com/nooblk-98/mcpx/releases/latest)
[![Release workflow](https://img.shields.io/github/actions/workflow/status/nooblk-98/mcpx/release.yml?label=build)](https://github.com/nooblk-98/mcpx/actions/workflows/release.yml)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-informational)
[![MCP](https://img.shields.io/badge/MCP-2026--07--28-blueviolet)](https://modelcontextprotocol.io/specification/2026-07-28)
[![License](https://img.shields.io/github/license/nooblk-98/mcpx)](LICENSE)

[Overview](#overview) • [Install](#install) • [Quick start](#quick-start) • [How it works](#how-it-works) • [Development](#development) • [Docs](#documentation)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="app/docs/screenshots/servers--mac-dark.png">
  <img src="app/docs/screenshots/servers--mac-light.png" alt="mcpx desktop dashboard showing configured servers">
</picture>

## Overview

Every AI coding tool wants its own MCP config, its own OAuth sign-in, and its own copy of your skills. **mcpx** fixes that: install an upstream MCP server once, authorize it once, and mcpx keeps Claude Code, Codex, Cursor, VS Code and the rest in sync through a single local gateway.

- **One gateway**: a local daemon at `http://127.0.0.1:37373/mcp` routes every client to every upstream, over HTTP or stdio.
- **Auth once**: upstream credentials and OAuth tokens live in one encrypted store (or your OS keychain), never in client config files.
- **Client sync**: Claude Code, Claude Desktop, Codex, Cursor, Cline, OpenCode, Kiro, VS Code, Qwen Code, OpenClaw, Hermes and Pi.
- **Plugins and skills**: browse Claude, Codex and Cursor plugin marketplaces (or your own), and share [Agent Skills](https://agentskills.io/specification) across every client.
- **Projects**: choose which servers and add-ons are active per project folder.
- **Desktop app + CLI**: a tray app for macOS, Windows and Linux, and a full CLI/TUI for terminals and CI. Both drive the same control service.

> [!NOTE]
> This repository is a fork of [kwonye/mcpx](https://github.com/kwonye/mcpx). Desktop releases and in-app auto-updates come from **this** repository's [Releases](https://github.com/nooblk-98/mcpx/releases).

## Install

### Desktop app

Download the latest build for your platform from [Releases](https://github.com/nooblk-98/mcpx/releases/latest):

| Platform | Package | Notes |
| --- | --- | --- |
| Windows | `mcpx Setup <version>.exe` | Recommended. Per-user install with auto-updates. A portable `.exe` is also published. |
| macOS | `.dmg` / `.zip` (universal) | Menu bar app. |
| Linux | `.AppImage` / `.deb` | Uses the system tray where a StatusNotifier host is available. |

> [!TIP]
> On Windows, prefer the installer over the portable build. The portable build re-extracts itself to a fixed temp folder on every launch, and can hang if a previous gateway daemon is still running from there.

### CLI

The CLI needs Node.js >= 20 or Bun >= 1.4.0. This fork's package is named
`@nooblk-98/mcpx`; it is not published to npm yet. Build it from source (see
[Development](#development)), then run `node cli/dist/cli.js` or install the
built package with `npm install -g ./cli`.

The upstream project publishes its own CLI as `@kwonye/mcpx`; installing that
gets upstream code, not this fork.

## Quick start

1. **Open mcpx** from the tray icon (or run `mcpx daemon start`).
2. **Add a server**: in **Servers**, choose **Add server** and paste a URL, a launch command, or an add command. Or use the CLI:

   ```bash
   mcpx add vercel https://mcp.vercel.com/mcp
   mcpx add next-devtools npx next-devtools-mcp@latest
   ```

3. **Sign in once** if the server uses OAuth:

   ```bash
   mcpx auth login vercel
   ```

4. **Done.** `add` and `remove` sync every detected client automatically. Run `mcpx sync` (or `mcpx sync claude`) to re-sync by hand.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="app/docs/screenshots/add-server--mac-dark.png">
  <img src="app/docs/screenshots/add-server--mac-light.png" alt="Add server dialog" width="720">
</picture>

### Plugins and skills

Open **Add-ons → Discover** to search the configured marketplaces. A plugin can include Agent Skills, MCP servers, or both. Manage catalogs in **Sources**. Claude, Codex and Cursor official catalogs are built in.

```bash
mcpx plugin marketplace add team/plugins
mcpx plugin install reviewer@team-tools --yes
mcpx skill install owner/skills --skill review
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="app/docs/screenshots/addons-discover--mac-dark.png">
  <img src="app/docs/screenshots/addons-discover--mac-light.png" alt="Plugin listings in Add-ons → Discover" width="720">
</picture>

### Useful commands

```bash
mcpx status           # interactive control center (same as `mcpx tui`)
mcpx doctor           # local health checks
mcpx clients list     # detected clients and their config paths
mcpx daemon logs      # last 200 lines of the gateway log
mcpx share export ./env   # Git-friendly, credential-free environment export
```

See the [CLI reference](docs/cli.md) for auth, secrets, daemon lifecycle, marketplaces, portable environments and troubleshooting.

## How it works

```mermaid
flowchart LR
    Clients["AI clients<br/>Claude Code · Codex · Cursor · VS Code …"] -->|MCP over HTTP / stdio proxy| Gateway
    subgraph mcpx["mcpx local service"]
        Gateway["Authenticated gateway<br/>127.0.0.1:37373/mcp"] --> Runtime["Upstream runtime"]
        Runtime --> Secrets["Encrypted credentials"]
        Control["Control API"] --> Sync["Client sync engine"]
    end
    App["Desktop app"] --> Control
    CLI["CLI / TUI"] --> Control
    Sync -.->|writes managed entries| Clients
    Runtime --> Local["Local MCP processes"]
    Runtime --> Remote["Remote MCP servers"]
```

- Each upstream appears in clients as its own entry (`/vercel`, `/next-devtools`, …), all routed through one daemon.
- Clients authenticate to the gateway with a local token. Upstream OAuth challenges are passed through to compatible clients.
- **Clients ↔ gateway** use MCP v2 (revision `2026-07-28`).
- **Gateway ↔ upstreams** work with any MCP server. mcpx tries MCP v2 first, then falls back to the older `initialize` handshake (`2025-11-25` back to `2024-11-05`). For servers that only support the original HTTP+SSE transport, it falls back to SSE.
- The CLI, the desktop app, plugin operations and OAuth completion all go through the same locked sync transaction, with an operation journal for `mcpx undo`.

> [!IMPORTANT]
> Secrets use an AES-256-GCM file by default. Its key sits beside the ciphertext, so any program running as your user can decrypt it. On macOS and Linux, `mcpx secret backend keychain` moves secrets into the OS keychain. See [Secrets](docs/secrets.md).

### Where things live

The layout is the same on every platform, under your user profile (`%USERPROFILE%` on Windows):

| | Path | Override |
| --- | --- | --- |
| Config | `~/.config/mcpx/config.json` | `MCPX_CONFIG_HOME` |
| Data | `~/.local/share/mcpx/` | `MCPX_DATA_HOME` |
| State and logs | `~/.local/state/mcpx/` | `MCPX_STATE_HOME` |

## Development

This monorepo contains two packages:

- **`cli/`**: the `mcpx` CLI and core library.
- **`app/`**: the Electron + React desktop app. It imports the CLI core through the `@mcpx/core` alias and bundles `cli/dist` as its gateway.

You'll need [Bun](https://bun.sh) >= 1.4.0 and Git.

```bash
git clone https://github.com/nooblk-98/mcpx.git
cd mcpx

# CLI: build and test
cd cli && bun install && bun run build && bun test

# Desktop: run in development
cd ../app && bun install && bun run dev
```

Package an installer. Build `cli/dist` first, because the app bundles it:

```bash
cd app
bun run build
bunx electron-builder build --win nsis    # or --mac / --linux
```

Output goes to `app/dist/`. On macOS, `bun run desktop-install` builds both packages and installs to `/Applications`.

### Releases

Pushing to `main` with changes under `cli/` or `app/` runs the [release workflow](.github/workflows/release.yml). It bumps the version, builds Windows, macOS and Linux installers, and publishes a GitHub Release. Installed apps then pick it up through auto-update. You can also start a release manually from the Actions tab.

> [!NOTE]
> npm publishing is off by default. Set the repository variable `PUBLISH_NPM=true` once you own an npm package name. macOS builds are unsigned unless the Apple signing secrets are configured.

## Documentation

- [CLI reference](docs/cli.md): every command, with examples.
- [CLI package README](cli/README.md): build, install, commands and update behavior.
- [Secrets](docs/secrets.md): storage backends, keychain behavior, the fork migration, and overrides.
- [Gateway architecture](docs/architecture.md) and [local gateway](docs/local-gateway.md): ownership, control API, adoption and recovery.
- [AI development standards](docs/standards.md): Agent Skills, AGENTS.md, MCP Apps, and compatibility.
- [Observability](docs/observability.md) and [Privacy](PRIVACY.md): anonymous analytics, crash diagnostics, and how to turn them off (`mcpx telemetry disable all`).
- [Contributing](CONTRIBUTING.md), [security policy](SECURITY.md), and [changelog](CHANGELOG.md).
