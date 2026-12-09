import fs from "node:fs";
import path from "node:path";
import { parse, stringify } from "@iarna/toml";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { getAdapter } from "../src/adapters/index.js";
import { defaultConfig, saveConfig } from "../src/core/config.js";
import { planAdoption, applyAdoption } from "../src/core/adoption.js";
import { loadManagedIndex, saveManagedIndex } from "../src/core/managed-index.js";
import { getManagedIndexPath } from "../src/core/paths.js";
import { buildStatusReport } from "../src/core/status.js";
import { syncAllClients } from "../src/core/sync.js";
import { planSynchronization } from "../src/core/sync-plan.js";
import { SecretsManager } from "../src/core/secrets.js";
import type { DaemonStatus } from "../src/core/daemon.js";
import { sha256 } from "../src/util/fs.js";
import { isolatedHost, setupTempEnv } from "./helpers.js";

let env: ReturnType<typeof setupTempEnv>;
beforeEach(() => { env = setupTempEnv("mcpx-codex-names-"); });
afterEach(() => { env.restore(); });

const codexPath = () => path.join(env.root, ".codex", "config.toml");
const SAFE_NAME = /^[A-Za-z0-9_-]+$/;

function writeCodex(doc: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(codexPath()), { recursive: true });
  fs.writeFileSync(codexPath(), stringify(doc as never));
}

function codexServers(): Record<string, { url?: string; http_headers?: Record<string, string> }> {
  return (parse(fs.readFileSync(codexPath(), "utf8")) as { mcp_servers?: Record<string, { url?: string; http_headers?: Record<string, string> }> }).mcp_servers ?? {};
}

function daemonStatus(): DaemonStatus {
  return { running: false, pidFile: "/tmp/mcpx.pid", logFile: "/tmp/mcpx.log", port: 37373 };
}

it("writes only Codex-safe managed names to the global config", () => {
  const config = defaultConfig();
  config.servers.vercel = { transport: "http", url: "https://mcp.vercel.com" };
  config.servers["next.devtools"] = { transport: "stdio", command: "node" };
  config.harnesses = { codex: { mode: "selected" } };
  saveConfig(config);

  const summary = syncAllClients(config, new SecretsManager(), { targetClients: ["codex"], host: isolatedHost(env.root) });

  expect(summary.hasErrors).toBe(false);
  const servers = codexServers();
  expect(Object.keys(servers).sort()).toEqual(["next_devtools__mcpx", "vercel__mcpx"]);
  for (const name of Object.keys(servers)) expect(name).toMatch(SAFE_NAME);
  expect(servers.vercel__mcpx.url).toContain("upstream=vercel");
});

it("writes only Codex-safe managed names to a project config", () => {
  const projectPath = path.join(env.root, "project");
  fs.mkdirSync(projectPath, { recursive: true });
  const adapterId = `codex@${path.resolve(projectPath)}`;

  const config = defaultConfig();
  config.projects![projectPath] = { name: "project", path: projectPath, disabledServers: [] };
  config.harnesses = { [adapterId]: { mode: "selected" } };
  config.servers["project.server"] = { transport: "http", url: "https://example.com/mcp", scope: projectPath };
  saveConfig(config);

  const summary = syncAllClients(config, new SecretsManager(), { targetClients: [adapterId], host: isolatedHost(env.root) });

  expect(summary.hasErrors).toBe(false);
  const doc = parse(fs.readFileSync(path.join(projectPath, ".codex", "config.toml"), "utf8")) as {
    mcp_servers?: Record<string, { url?: string }>;
  };
  expect(Object.keys(doc.mcp_servers ?? {})).toEqual(["project_server__mcpx"]);
  for (const name of Object.keys(doc.mcp_servers ?? {})) expect(name).toMatch(SAFE_NAME);
  expect(doc.mcp_servers?.project_server__mcpx.url).toContain("upstream=project.server");
});

it("prunes a tracked legacy Codex name when syncing", () => {
  const legacyEntry = { url: "http://127.0.0.1:37373/mcp?upstream=vercel", http_headers: { Authorization: "Bearer old" } };
  writeCodex({ mcp_servers: { "vercel (mcpx)": legacyEntry } });
  saveManagedIndex({
    schemaVersion: 1,
    managed: {
      codex: {
        configPath: codexPath(),
        entries: {
          "vercel (mcpx)": { fingerprint: sha256(JSON.stringify(legacyEntry)), lastSyncedAt: "2026-12-01T00:00:00.000Z" }
        }
      }
    }
  });

  const config = defaultConfig();
  config.servers.vercel = { transport: "http", url: "https://mcp.vercel.com" };
  config.harnesses = { codex: { mode: "selected" } };
  saveConfig(config);

  const summary = syncAllClients(config, new SecretsManager(), { targetClients: ["codex"], host: isolatedHost(env.root) });

  expect(summary.hasErrors).toBe(false);
  const servers = codexServers();
  expect(servers["vercel (mcpx)"]).toBeUndefined();
  expect(servers.vercel__mcpx?.url).toContain("upstream=vercel");
  expect(Object.keys(loadManagedIndex(getManagedIndexPath()).managed.codex?.entries ?? {})).toEqual(["vercel__mcpx"]);
});

it("recognizes __mcpx entries during import scan when the managed index is missing", () => {
  writeCodex({
    mcp_servers: {
      vercel__mcpx: { url: "http://127.0.0.1:37373/mcp?upstream=vercel" },
      custom: { url: "https://custom.example/mcp" }
    }
  });

  const scan = getAdapter("codex")!.scanForImports(defaultConfig(), { schemaVersion: 1, managed: {} });

  expect(scan.candidates.map((candidate) => candidate.sourceEntryName)).toEqual(["custom"]);
});

it("plans and reports the safe Codex name", async () => {
  const config = defaultConfig();
  config.servers.vercel = { transport: "http", url: "https://mcp.vercel.com" };
  config.harnesses = { codex: { mode: "selected" } };
  saveConfig(config);

  const plan = planSynchronization(["codex"]);
  expect(plan.harnesses.find((harness) => harness.id === "codex")?.changes).toContainEqual({ name: "vercel__mcpx", action: "create" });

  saveManagedIndex({
    schemaVersion: 1,
    managed: {
      codex: {
        configPath: codexPath(),
        entries: { vercel__mcpx: { fingerprint: "sha", lastSyncedAt: "2026-12-01T00:00:00.000Z" } }
      }
    }
  });
  const report = await buildStatusReport(config, loadManagedIndex(getManagedIndexPath()), daemonStatus());
  expect(report.servers.find((server) => server.name === "vercel")?.clients.find((client) => client.clientId === "codex")?.managed).toBe(true);
});

it("adopts a native Codex server into a safe managed name", async () => {
  writeCodex({ mcp_servers: { docs: { url: "https://example.com/mcp" } } });
  const config = defaultConfig();
  saveConfig(config);

  const plan = planAdoption(["codex"]);
  expect(plan.items).toHaveLength(1);
  await applyAdoption(plan, undefined, async () => {});

  const servers = codexServers();
  expect(servers.docs).toBeUndefined();
  expect(servers.docs__mcpx?.url).toContain("upstream=docs");
  expect(Object.keys(servers)).toEqual(["docs__mcpx"]);
});
