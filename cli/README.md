# @nooblk-98/mcpx

The `mcpx` CLI and core library: an HTTP-first Model Context Protocol gateway
and cross-client installer for Claude Code, Codex, Cursor, VS Code and other
MCP clients. This package is the CLI half of the
[nooblk-98/mcpx](https://github.com/nooblk-98/mcpx) fork.

## Install

The fork's package is named `@nooblk-98/mcpx` and is not published to npm yet.
Build it from source:

```bash
git clone https://github.com/nooblk-98/mcpx.git
cd mcpx/cli
bun install
bun run build

node dist/cli.js --help
# or install the built package globally
npm install -g .
```

Once the maintainer enables npm publishing (`PUBLISH_NPM=true` in the release
workflow), the published form will be:

```bash
npm install -g @nooblk-98/mcpx
```

The upstream project publishes `@kwonye/mcpx`; that package is upstream code,
not this fork.

Requires Node.js >= 20. Bun >= 1.4.0 is used to build.

## Quick start

```bash
mcpx daemon start
mcpx add vercel https://mcp.vercel.com/mcp
mcpx add next-devtools npx next-devtools-mcp@latest
mcpx auth login vercel
mcpx sync
mcpx status
```

`add` and `remove` sync detected clients automatically. The gateway listens on
`http://127.0.0.1:37373/mcp` by default.

## Commands

| Area | Commands |
| --- | --- |
| Servers | `mcpx add`, `mcpx remove`, `mcpx list`, `mcpx sync` |
| Health | `mcpx status`, `mcpx doctor`, `mcpx clients list` |
| Daemon | `mcpx daemon start\|stop\|restart\|status\|logs` |
| Auth and secrets | `mcpx auth login\|logout\|status`, `mcpx secret …` |
| Skills | `mcpx skill install`, `mcpx skill ls`, `mcpx skill update` |
| Plugins | `mcpx plugin marketplace …`, `mcpx plugin install`, `mcpx plugin update` |
| Projects | `mcpx project …` |
| Sharing | `mcpx share export\|import` |
| Diagnostics | `mcpx telemetry status\|enable\|disable\|reset-id` |
| Updates | `mcpx update check\|install\|rollback\|status` |
| UI | `mcpx status`, `mcpx tui` |

The full command reference, flags and examples are in
[`docs/cli.md`](../docs/cli.md).

## Updates

Desktop builds auto-update from this fork's GitHub Releases. The CLI never
stages another publisher's npm package: self-update is disabled by default.

```bash
mcpx update check     # prints the disabled notice by default
mcpx update install   # stages only when a fork-owned package is configured
mcpx update rollback  # clears a staged or broken update
```

Set `MCPX_UPDATE_NPM_PACKAGE` to `@nooblk-98/mcpx` (or another package under
`@nooblk-98/` or `@nooblk98/`) to opt in. Any other value, including
`@kwonye/mcpx`, leaves checks disabled. Without the variable, build from source
or use the CLI artifacts attached to the repository's Actions runs.

## Configuration and data

| | Default | Override |
| --- | --- | --- |
| Config | `~/.config/mcpx/config.json` | `MCPX_CONFIG_HOME`, else `XDG_CONFIG_HOME` |
| Data | `~/.local/share/mcpx/` | `MCPX_DATA_HOME`, else `XDG_DATA_HOME` |
| State and logs | `~/.local/state/mcpx/` | `MCPX_STATE_HOME`, else `XDG_STATE_HOME` |

The layout is the same on Windows (under `%USERPROFILE%`), macOS and Linux.
Secrets use an AES-256-GCM file by default; `mcpx secret backend keychain` opts
into the OS keychain on macOS and Linux. See [`docs/secrets.md`](../docs/secrets.md).

## Development

```bash
bun install
bun run dev -- --help   # run from source
bun run build           # build to dist/
bun test                # bun:test suite
bun run sync-version    # sync version metadata
```

The package exports a core barrel at `src/core/index.ts` for the desktop app's
`@mcpx/core` alias. See the repository
[CONTRIBUTING.md](../CONTRIBUTING.md) for lint, typecheck and PR steps.

## Security

Report vulnerabilities through the repository's private advisory flow, not a
public issue. See [SECURITY.md](../SECURITY.md).

## License

[MIT](../LICENSE)
