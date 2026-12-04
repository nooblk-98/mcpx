import type { McpLibraryReport } from "../../shared/mcp-library";
import { api } from "../lib/api";
import { invalidate, useQuery } from "../lib/query";

export const MCP_LIBRARY_KEY = "mcp-library";

export const useMcpLibrary = () => useQuery<McpLibraryReport>(MCP_LIBRARY_KEY, () => api().mcpLibrary.browse());

/** Re-fetch every enabled source, bypassing the local cache. */
export async function reloadMcpLibrary(): Promise<void> {
  await api().mcpLibrary.browse(true);
  await invalidate(MCP_LIBRARY_KEY);
}

export function refreshMcpLibrary(): Promise<unknown> {
  return invalidate(MCP_LIBRARY_KEY);
}
