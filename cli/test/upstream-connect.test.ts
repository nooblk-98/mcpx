import { afterEach, describe, expect, it } from "bun:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/client";
import { UPSTREAM_CLIENT_OPTIONS, connectHttpUpstream, paramsForUpstream } from "../src/core/upstream-connect.js";
import { mcpV2Meta } from "../src/core/mcp-v2.js";

type Rpc = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, unknown> };

const TOOLS = { tools: [{ name: "echo", description: "Echo", inputSchema: { type: "object", properties: {} } }] };

/** Answers a pre-v2 request the way a 2025-06-18 server does; rejects v2 like Trilium. */
function legacyAnswer(rpc: Rpc): { status: number; body?: unknown } {
  if (rpc.id === undefined) return { status: 202 };
  if (rpc.method === "initialize") {
    return { status: 200, body: { jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "legacy", version: "1" } } } };
  }
  if (rpc.method === "tools/list") return { status: 200, body: { jsonrpc: "2.0", id: rpc.id, result: TOOLS } };
  return { status: 400, body: { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Bad Request: Unsupported protocol version: 2026-07-28 (supported versions: 2025-06-18)" } } };
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise(resolve => {
    let data = "";
    req.on("data", chunk => { data += chunk; });
    req.on("end", () => resolve(data));
  });
}

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); })));
});

async function listen(handler: http.RequestListener): Promise<URL> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
}

const createClient = () => new Client({ name: "mcpx-test", version: "0" }, UPSTREAM_CLIENT_OPTIONS);
const connect = (client: Client, transport: Parameters<Client["connect"]>[0]) => client.connect(transport, { timeout: 5000 });

describe("paramsForUpstream", () => {
  it("leaves v2 upstream requests untouched", () => {
    const params = { name: "x", _meta: mcpV2Meta(), requestState: "s" };
    expect(paramsForUpstream({ getProtocolEra: () => "modern" }, params)).toBe(params);
  });

  it("strips the v2 envelope and multi-round fields for legacy upstreams", () => {
    const params = { name: "x", _meta: mcpV2Meta(), requestState: "s", inputResponses: {} };
    expect(paramsForUpstream({ getProtocolEra: () => "legacy" }, params)).toEqual({ name: "x" });
  });
});

describe("connectHttpUpstream", () => {
  it("falls back to the legacy initialize handshake for pre-v2 Streamable HTTP servers", async () => {
    const url = await listen(async (req, res) => {
      if (req.method !== "POST") { res.writeHead(405).end(); return; }
      const rpc = JSON.parse(await readBody(req)) as Rpc;
      // Like Trilium: any request carrying the v2 header is rejected outright.
      const answer = req.headers["mcp-protocol-version"] === "2026-07-28" ? legacyAnswer({ ...rpc, method: "server/discover" }) : legacyAnswer(rpc);
      res.writeHead(answer.status, answer.body ? { "content-type": "application/json" } : {});
      res.end(answer.body ? JSON.stringify(answer.body) : undefined);
    });

    const { client, transport } = await connectHttpUpstream(url, {}, createClient, connect);
    try {
      expect(transport.constructor.name).toBe("StreamableHTTPClientTransport");
      expect(client.getProtocolEra()).toBe("legacy");
      // Gateway calls carry the v2 envelope from the downstream client; it must not leak upstream.
      const params = paramsForUpstream(client, { _meta: { ...mcpV2Meta(), progressToken: 7 } });
      expect(params).toEqual({ _meta: { progressToken: 7 } });
      expect((await client.listTools(params as never)).tools.map(tool => tool.name)).toEqual(["echo"]);
    } finally {
      await client.close();
    }
  });

  it("falls back to the HTTP+SSE transport for servers that reject Streamable HTTP", async () => {
    let stream: http.ServerResponse | undefined;
    const url = await listen(async (req, res) => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (req.method === "GET" && path === "/mcp") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.write("event: endpoint\ndata: /messages?session=1\n\n");
        stream = res;
        return;
      }
      if (req.method === "POST" && path === "/messages") {
        const rpc = JSON.parse(await readBody(req)) as Rpc;
        const answer = legacyAnswer(rpc);
        res.writeHead(202).end();
        // Over SSE, a 2024-11-05 server answers unknown methods (the v2 probe) with a JSON-RPC error.
        const body = answer.status === 400 ? { jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "Method not found" } } : answer.body;
        if (body) stream?.write(`event: message\ndata: ${JSON.stringify(body)}\n\n`);
        return;
      }
      res.writeHead(405).end();
    });

    const { client, transport } = await connectHttpUpstream(url, {}, createClient, connect);
    try {
      expect(transport.constructor.name).toBe("SSEClientTransport");
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(["echo"]);
    } finally {
      await client.close();
    }
  });

  it("does not retry over SSE when the server rejects the credentials", async () => {
    let gets = 0;
    const url = await listen((req, res) => {
      if (req.method === "GET") gets += 1;
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
    });

    await expect(connectHttpUpstream(url, {}, createClient, connect)).rejects.toBeDefined();
    expect(gets).toBe(0);
  });
});
