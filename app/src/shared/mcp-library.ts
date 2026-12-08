/** Shared shapes for the MCP server library (Add-ons → Library / Sources). */
export interface McpLibraryEntry {
  id: string;
  name: string;
  description?: string;
  category?: string;
  /** Set for remote servers; local ones have `command` instead. */
  url?: string;
  /** A program run on this computer. Only the catalog shipped with the app can set it. */
  command?: string;
  args?: string[];
  /**
   * Set for self-hosted servers (like n8n): `url` is an example, and Install
   * asks for the person's own address, keeping the URL's path.
   */
  hostPrompt?: string;
  /** Source ids that list this server. */
  sources: string[];
}

export interface McpLibrarySource {
  id: string;
  url: string;
  name: string;
  builtIn: boolean;
  enabled: boolean;
  /** Entries from the last successful load. */
  serverCount?: number;
  /** Set when the last load failed; cached or bundled entries may still be shown. */
  error?: string;
  /** "live" fetched now, "cache" from the last good fetch, "bundled" the copy shipped with the app. */
  origin?: "live" | "cache" | "bundled";
}

export interface McpLibraryReport {
  entries: McpLibraryEntry[];
  sources: McpLibrarySource[];
}

export const BUILT_IN_LIBRARY_ID = "mcpx";
export const BUILT_IN_LIBRARY_URL = "https://raw.githubusercontent.com/nooblk-98/mcpx/main/mcp-catalog/catalog.json";
