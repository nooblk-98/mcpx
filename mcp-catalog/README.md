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

`id`, `name` and `url` are required. `icon` is an optional
[thesvg.org](https://thesvg.org) slug (the name in
`https://thesvg.org/icons/<slug>/default.svg`). Only remote (Streamable HTTP or SSE)
servers are listed; servers that need sign-in prompt for it after install.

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
