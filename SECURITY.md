# Security Policy

mcpx is a local MCP gateway that holds credentials and writes client
configuration. Security reports are welcome, especially for the gateway,
secret storage, skill and plugin installation, updates, and the desktop IPC
boundary.

## Supported versions

Only the latest published release of this fork is supported. The package
manifests on `main` currently declare `0.1.3`; security fixes are not
backported to older releases unless the maintainer says so in a release note.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Include the affected version or commit, platform, a minimal reproduction,
   and the impact you observed.

Do not open a public issue, discussion or pull request for an unfixed
vulnerability. If private reporting is unavailable, open a minimal public issue
asking the maintainer for a private channel, without exploit details, secrets or
personal data.

Never include live credentials, tokens, keychain contents or private server
responses in a report. Redact them; a placeholder is enough.

There is no bug bounty. The maintainer will acknowledge the report, confirm
whether it is in scope, and coordinate disclosure after a fix is available.

## Scope

In scope:

- The local gateway: authentication, request routing, upstream HTTP/stdio
  handling, and the control API.
- Client sync and the managed entries written into client configuration files.
- Secret storage: the AES-256-GCM file store, macOS Keychain, and Linux
  libsecret.
- Skill, plugin and marketplace downloads, validation and installation.
- The desktop app: Electron main/preload/renderer boundaries, IPC handlers, and
  the updater.
- CI and release workflows, including artifact and npm publishing.

Out of scope:

- Vulnerabilities in upstream MCP servers, AI clients, or third-party plugin
  content. Report those to their maintainers; tell us if mcpx makes exploitation
  easier.
- An attacker who already runs code as the same OS user. The default file
  backend keeps its encryption key beside the ciphertext, and the OS keychain
  and local client configs are readable by that user.
- Denial of service through a deliberately broken local config, an unavailable
  upstream, or a local port conflict.
- Social engineering, and issues that require the user to disable protections
  or run untrusted code they were warned about.

## Security model and fork hardening

- **Skill site downloads** require HTTPS, reject URLs containing credentials,
  resolve DNS before fetching, and reject loopback, private, link-local, CGNAT,
  multicast and reserved addresses. Redirects are followed manually, at most
  five hops, and every hop is re-validated.
- **Skill installs** copy into a staging sibling, validate `SKILL.md`, swap the
  tree atomically, persist state, and restore the previous tree if the copy or
  state write fails.
- **Secrets** use the encrypted file backend by default (AES-256-GCM, key beside
  the ciphertext, documented tradeoff) or the OS keychain when opted in. The
  fork's keychain service is `com.nooblk98.mcpx`; reads fall back to the
  pre-fork `com.kwonye.mcpx` item once so upgrades keep secrets. Values are
  passed on standard input, never in process arguments.
- **CLI self-update** is disabled by default and never stages the upstream
  `@kwonye/mcpx` package. It is enabled only when `MCPX_UPDATE_NPM_PACKAGE`
  names a fork-owned `@nooblk-98/...` or `@nooblk98/...` package. Desktop
  updates come from this repository's GitHub Releases.
- **Service migration:** installing the gateway service removes the pre-fork
  LaunchAgent (`io.github.kwonye.mcpx.gateway`) so two gateways cannot run at
  once.
- **CI and releases** use read-only default permissions, grant write or OIDC
  only to the jobs that need them, disable checkout credential persistence in
  build jobs, and pin third-party actions to commit SHAs.
- **Telemetry** is opt-in and documented in [PRIVACY.md](PRIVACY.md). Events use
  a closed catalog and exclude names, arguments, prompts, URLs, paths, secrets
  and raw error text.

## Handling secrets in a report

Use placeholders such as `<token>` or `secret://name`. If a real secret was
exposed, rotate it with the provider first, then tell the maintainer that a
rotation happened without sending the value.
