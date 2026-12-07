# CLI reference

Detailed `mcpx` CLI usage. For an overview, see the [README](../README.md).

## Adding servers

### Add servers with CLI (recommended)

```bash
mcpx add vercel https://mcp.vercel.com/mcp
mcpx add next-devtools npx next-devtools-mcp@latest
```

`mcpx add` and `mcpx remove` auto-sync by default. Run `mcpx sync` when you want a manual re-sync or to target specific clients.

Sync defaults to detected harnesses and installations explicitly enrolled in mcpx.
Use `mcpx sync <client>` to configure a specific installation. Observe-only
installations are left untouched, including when explicitly targeted.
CLI, desktop, plugin operations, and OAuth completion use the same locked sync
transaction. See [architecture](architecture.md) for ownership and credential boundaries.

### Client-native compatibility shims

```bash
# Claude Code
mcpx claude mcp add vercel https://mcp.vercel.com/mcp

# Codex
mcpx codex mcp add next-devtools --env FOO=bar -- npx next-devtools-mcp@latest

# VS Code
mcpx code --add-mcp '{"name":"vercel","url":"https://mcp.vercel.com/mcp"}'
```

### Add servers manually in JSON config

Edit `~/.config/mcpx/config.json` and add entries under `servers`:

```json
{
  "servers": {
    "vercel": {
      "transport": "http",
      "url": "https://mcp.vercel.com/mcp",
      "headers": {
        "Authorization": "secret://vercel_auth_header"
      }
    },
    "next-devtools": {
      "transport": "stdio",
      "command": "npx",
      "args": ["next-devtools-mcp@latest"],
      "env": { "FOO": "bar" },
      "cwd": "/path/to/project"
    }
  }
}
```

After manual edits, run `mcpx sync` to propagate changes.

## Privacy and diagnostics

mcpx keeps analytics dormant until its first-run disclosure is acknowledged.
Usage analytics and crash diagnostics are independently controllable, and both
are anonymous by design. Review or change them with:

```bash
mcpx telemetry status
mcpx telemetry enable usage|errors|all
mcpx telemetry disable usage|errors|all
mcpx telemetry reset-id
```

See [PRIVACY.md](../PRIVACY.md) for the exact event catalog, prohibited data, and
native minidump warning. Maintainers can follow the [observability runbook](observability.md)
to configure provider projects, alerts, and release source maps.

## Auth and secrets

```bash
mcpx secret set vercel_auth_header --value "Bearer <token>"
mcpx secret ls
mcpx secret rm vercel_auth_header
mcpx secret backend                 # show file (default) or keychain
mcpx secret backend keychain        # move secrets into the OS keychain
mcpx secret backend file            # move secrets back to the encrypted file

mcpx auth set vercel --header Authorization --value "Bearer <token>"
mcpx auth set next-devtools --env NEXT_DEVTOOLS_TOKEN --value "<token>"
mcpx auth show
mcpx auth rm vercel --header Authorization --delete-secret
mcpx auth rotate-local-token

# OAuth
mcpx auth login vercel     # browser sign-in for an HTTP upstream that supports OAuth
mcpx auth status           # sign-in state, token expiry, secret-binding status, and the active secret backend (offline)
mcpx auth logout vercel    # clear stored OAuth credentials and the Authorization binding
```

## Daemon lifecycle

```bash
mcpx daemon start
mcpx daemon status
mcpx daemon restart
mcpx daemon logs
mcpx daemon stop
```

The gateway listens on `http://127.0.0.1:<port>/mcp`. The configured port defaults to `37373`. If that port is busy, startup tries the next 20 ports, saves the one it binds, and re-syncs clients that already have a sync record. `mcpx daemon logs` prints the last 200 lines (`--lines` changes that). The log file is `daemon.log` in the state directory and rotates at 10 MB, keeping `daemon.log.1` and `daemon.log.2`.

## Targeted sync

```bash
mcpx sync
mcpx sync claude
mcpx sync --client claude --client codex
```

## Local gateway control

The desktop Control Center and management CLI share the local control service.
See the [gateway architecture guide](local-gateway.md) for its control
endpoint, adoption and recovery behavior.

```bash
mcpx tui
mcpx harnesses --json
mcpx adopt --dry-run
mcpx adopt --yes
mcpx harness-mode pi automatic
mcpx activity
mcpx package list
mcpx undo <operation-id>
```

## Open AI development standards

mcpx exclusively uses [Agent Skills](https://agentskills.io/specification),
[MCP revision 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28),
[AGENTS.md](https://agents.md/), and the official
[MCP Apps](https://apps.extensions.modelcontextprotocol.io/api/) and
[Skills over MCP](https://modelcontextprotocol.io/extensions/skills/overview) extensions.
Claude, Codex, Cursor, and custom marketplace catalogs distribute plugins containing
standard Agent Skills and MCP servers. Hooks, slash commands, subagent definitions,
and native package loaders remain unsupported; plugin inspection identifies those components.

```bash
mcpx skill install ./review
mcpx skill install owner/skills --skill review
mcpx project instructions ./cli/src --root .
```

Skills must contain valid YAML frontmatter with a name matching the skill directory.
All supporting files are preserved. AGENTS.md files are read from the project root
to the target directory; the nearest file takes precedence where instructions conflict.
See [standards and migration](standards.md) for compatibility details.

## Plugin marketplaces and management

In the desktop app, **Add-ons** opens to **Installed**. Use **Discover** to
browse marketplace plugins, **Skills** to manage shared skills, and **Sources**
to manage marketplace catalogs.
Claude official (`anthropics/claude-plugins-official`), Codex official (`openai/plugins`),
and Cursor official (`cursor/plugins`) are configured by default. Add custom catalogs
from a local directory or JSON file, Git repository, GitHub shorthand, or hosted JSON URL.

```bash
mcpx plugin marketplace list
mcpx plugin marketplace add team/plugins
mcpx plugin marketplace add ./team-catalog --manifest catalogs/team.json
mcpx plugin browse --marketplace team-tools
mcpx plugin details reviewer@team-tools
mcpx plugin install reviewer@team-tools --yes
mcpx plugin disable reviewer
mcpx plugin enable reviewer
mcpx plugin pin reviewer
mcpx plugin unpin reviewer
mcpx plugin marketplace update team-tools
mcpx plugin rollback reviewer
mcpx plugin uninstall reviewer --keep-data
mcpx plugin marketplace remove team-tools --yes
```

Inspect a plugin's supported and unsupported components before installation. Updates
can be requested individually or by refreshing its marketplace. Pinning holds the
installed revision; rollback restores the previous cached revision. Automatic updates
are opt-in for new marketplaces. Custom marketplace removal uninstalls its plugins
while retaining plugin data. Default marketplaces cannot be replaced or removed.

## Portable environments

Export a Git-friendly folder containing a manifest, lockfile, and package
content. Credentials are represented as recipient inputs or secret references;
they are never copied into the export by default.

```bash
mcpx share export ./shared-environment
mcpx share import ./shared-environment --dry-run --locked
mcpx share import ./shared-environment --locked --input server.docs.header.X-Team=team-a
```

## Updates

Desktop builds auto-update from this fork's GitHub Releases
(`nooblk-98/mcpx`). The CLI never stages another publisher's npm package:
self-update is disabled by default, and the release workflow reads versions only
from this repository's manifests and tags.

```bash
mcpx update check     # current version; prints the disabled notice by default
mcpx update status    # show a staged update, if any
mcpx update install   # stage an update when a fork-owned package is configured
mcpx update rollback  # clear a staged or broken update
```

To opt in, set `MCPX_UPDATE_NPM_PACKAGE` to a fork-owned package name
(`@nooblk-98/...` or `@nooblk98/...`). Any other value, including the upstream
`@kwonye/mcpx`, leaves update checks disabled. When enabled, `mcpx update
install` runs `npm pack` for that package and stages the result; the staged
version runs on the next invocation and the installed version is used again if
the staged copy fails. Without the variable, download CLI releases from the
repository's Actions artifacts or build from source.

## Config, data, and state

mcpx uses the same directory layout on every platform, under the user profile. On Windows that is `%USERPROFILE%`, not `%APPDATA%` (some synced clients, such as VS Code, still use their own native paths).

| | Default | Override |
| --- | --- | --- |
| Config | `~/.config/mcpx/config.json` | `MCPX_CONFIG_HOME`, else `XDG_CONFIG_HOME` |
| Data | `~/.local/share/mcpx/` (`secrets.json`, `secrets.key`, managed index) | `MCPX_DATA_HOME`, else `XDG_DATA_HOME` |
| State | `~/.local/state/mcpx/` (`runtime/daemon.pid`, `logs/daemon.log`) | `MCPX_STATE_HOME`, else `XDG_STATE_HOME` |

Each override replaces the root (`~/.config`, `~/.local/share`, or `~/.local/state`). `mcpx doctor` prints the config path and the active secrets store.

## Troubleshooting

```bash
mcpx doctor
mcpx status
mcpx status --no-interactive
mcpx clients list
mcpx daemon logs
mcpx sync --json
```

In a terminal, `mcpx status` opens the same control center as `mcpx tui`. `mcpx status --no-interactive` (or any non-TTY session) prints the gateway URL, daemon state, upstreams, and client sync states. `mcpx status --json` prints that report as JSON. `mcpx clients list` prints each supported client and the config path it detected.

On macOS, startup asks the login shell for `PATH` and continues after two seconds if that shell does not exit. The tray still appears, and the app keeps the `PATH` it already had. Packaged builds load tray icons from the unpacked app resources.
