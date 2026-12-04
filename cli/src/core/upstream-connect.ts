import { Client, SdkHttpError, SSEClientTransport, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { FetchLike } from "@modelcontextprotocol/client";

/**
 * How mcpx talks to upstream servers. The gateway itself only serves MCP v2,
 * but upstreams may still speak an older revision: probe for 2026-07-28 and
 * fall back to the legacy `initialize` handshake when it is not offered.
 */
export const UPSTREAM_CLIENT_OPTIONS = { versionNegotiation: { mode: "auto" as const } };

export type HttpUpstreamTransport = StreamableHTTPClientTransport | SSEClientTransport;

const V2_META_PREFIX = "io.modelcontextprotocol/";

/**
 * Requests reach the gateway as MCP v2, carrying the v2 envelope in `_meta`
 * (protocolVersion, clientInfo, ...) plus v2-only multi-round fields. The SDK
 * derives the `mcp-protocol-version` header from that envelope, so forwarding
 * it to a legacy upstream makes the upstream reject the call. Strip it there.
 */
export function paramsForUpstream(client: Pick<Client, "getProtocolEra">, params: Record<string, unknown>): Record<string, unknown> {
  if (client.getProtocolEra() !== "legacy") return params;
  const { inputResponses: _inputResponses, requestState: _requestState, _meta, ...rest } = params;
  if (!_meta || typeof _meta !== "object") return rest;
  const meta = Object.fromEntries(Object.entries(_meta as Record<string, unknown>).filter(([key]) => !key.startsWith(V2_META_PREFIX)));
  return Object.keys(meta).length > 0 ? { ...rest, _meta: meta } : rest;
}

/**
 * A 4xx other than 401/403 means the endpoint exists but rejects Streamable
 * HTTP, which is how legacy HTTP+SSE servers (protocol 2024-11-05) answer.
 * Auth failures, timeouts and network errors are never retried over SSE.
 */
export function isLegacySseCandidate(error: unknown): boolean {
  if (!(error instanceof SdkHttpError)) return false;
  const status = error.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 401 && status !== 403;
}

/**
 * Connects an HTTP upstream over Streamable HTTP, falling back to the legacy
 * HTTP+SSE transport for servers that predate it. `connect` performs the
 * handshake (and any timeout handling); on fallback failure the original
 * Streamable HTTP error is rethrown, since it is the more useful diagnosis.
 */
export async function connectHttpUpstream(
  url: URL,
  options: { requestInit?: RequestInit; fetch?: FetchLike },
  createClient: () => Client,
  connect: (client: Client, transport: HttpUpstreamTransport) => Promise<void>
): Promise<{ client: Client; transport: HttpUpstreamTransport }> {
  const client = createClient();
  const transport = new StreamableHTTPClientTransport(url, options);
  try {
    await connect(client, transport);
    return { client, transport };
  } catch (error) {
    await transport.close().catch(() => undefined);
    if (!isLegacySseCandidate(error)) throw error;

    const sseClient = createClient();
    const sseTransport = new SSEClientTransport(url, options);
    try {
      await connect(sseClient, sseTransport);
      return { client: sseClient, transport: sseTransport };
    } catch {
      await sseTransport.close().catch(() => undefined);
      throw error;
    }
  }
}
