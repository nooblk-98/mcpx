# mcpx MCP catalog

`catalog.json` is the default MCP server collection the mcpx desktop app shows
in **Add-ons → Library**. The app fetches it from

    https://raw.githubusercontent.com/nooblk-98/mcpx/main/mcp-catalog/catalog.json

and falls back to the copy bundled at build time when offline. The built-in
source is enabled by default and can be turned off in **Add-ons → Sources**.

## Format

```json
{
  "name": "my-collection",
  "servers": [
    {
      "id": "clickup",
      "name": "ClickUp",
      "description": "Tasks, lists and docs in ClickUp.",
      "category": "Project management",
      "url": "https://mcp.clickup.com/mcp",
      "icon": "clickup"
    }
  ]
}
```

`id`, `name` and `url` are required (except for local commands, below). `icon` is an optional
[thesvg.org](https://thesvg.org) slug (the name in
`https://thesvg.org/icons/<slug>/default.svg`). Remote (Streamable HTTP or SSE)
servers that need sign-in prompt for it after install.

For self-hosted servers with no shared address (like n8n), set `url` to an
example URL with the right path and add `hostPrompt`, the label of the field
that asks for the person's own address:

```json
{ "id": "n8n", "name": "n8n", "url": "https://your-n8n.example.com/mcp-server/http", "hostPrompt": "Your n8n address" }
```

Install then uses their address with the example's path, for example
`n8n.acme.com` becomes `https://n8n.acme.com/mcp-server/http`. Older mcpx
versions ignore `hostPrompt`. An entry that isn't valid is skipped; the rest
of the catalog still loads.

A server that only runs locally has `command` and optional `args` instead of
`url`:

```json
{ "id": "openmausbot", "name": "OpenMausBot", "command": "openmausbot", "args": ["mcp"] }
```

Because installing one runs a program on the person's computer, the app reads
command entries **only from the catalog copy bundled at build time**. They are
ignored in the downloaded catalog and in added sources, so a new one reaches
people with the next app release.

To add your own collection, host a file in this format anywhere reachable over
HTTPS and add its URL under **Add-ons → Sources**.

## Icons

Brand icons are bundled with the app from `icons/`, never loaded from the
network at runtime. After adding a server with an `icon` (or a slug to
`extraIcons`, used to match servers people add by hand, like `trilium`), run:

    node mcp-catalog/scripts/fetch-icons.mjs

and commit the new SVGs. Icons come from [theSVG](https://github.com/glincker/thesvg)
(MIT); the logos are trademarks of their owners and are shown only to identify
each service. Servers without an icon show a generic globe.
