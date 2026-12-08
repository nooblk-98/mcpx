import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { app } from "electron";
import { z } from "zod";
import bundledCatalog from "../../../mcp-catalog/catalog.json";
import {
  BUILT_IN_LIBRARY_ID,
  BUILT_IN_LIBRARY_URL,
  type McpLibraryEntry,
  type McpLibraryReport,
  type McpLibrarySource
} from "../shared/mcp-library";

const FETCH_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const serverSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().optional(),
  category: z.string().optional(),
  url: z.string().url().refine((value) => /^https?:\/\//i.test(value), "Server URL must be http(s)"),
  hostPrompt: z.string().trim().min(1).optional()
}).passthrough();

// One malformed entry is skipped rather than failing the whole catalog, so a
// catalog can gain new kinds of entries without breaking older apps.
const catalogSchema = z.object({
  name: z.string().optional(),
  servers: z.array(z.unknown()).transform((servers) => servers.flatMap((server) => {
    const parsed = serverSchema.safeParse(server);
    return parsed.success ? [parsed.data] : [];
  }))
});
type Catalog = z.infer<typeof catalogSchema>;

// Command entries run a program on this computer, so they are read only from the
// copy shipped with the app. catalogSchema drops them from every other catalog.
const commandSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().optional(),
  category: z.string().optional(),
  command: z.string().trim().min(1),
  args: z.array(z.string()).optional()
});

interface StoredSource { id: string; url: string; name?: string; enabled: boolean }
interface Store { sources: StoredSource[] }
interface CacheEntry { fetchedAt: number; catalog: Catalog }

function dataDir(): string {
  return path.join(app.getPath("userData"), "mcp-library");
}

function storePath(): string {
  return path.join(dataDir(), "sources.json");
}

function cachePath(id: string): string {
  return path.join(dataDir(), "cache", `${id}.json`);
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function loadStore(): Store {
  const raw = readJson(storePath()) as Partial<Store> | undefined;
  const sources = Array.isArray(raw?.sources)
    ? raw.sources.filter((s): s is StoredSource => !!s && typeof s.id === "string" && typeof s.url === "string")
      .map((s) => ({ ...s, enabled: s.enabled !== false }))
    : [];
  // The built-in collection is always present and on unless the user turned it off.
  if (!sources.some((s) => s.id === BUILT_IN_LIBRARY_ID)) {
    sources.unshift({ id: BUILT_IN_LIBRARY_ID, url: BUILT_IN_LIBRARY_URL, name: "mcpx catalog", enabled: true });
  }
  return { sources };
}

function saveStore(store: Store): void {
  writeJson(storePath(), store);
}

function normalizeUrl(value: string): string {
  const trimmed = value.trim();
  const url = new URL(trimmed);
  if (url.protocol !== "https:") {
    throw new Error("Library sources must be HTTPS URLs");
  }
  // GitHub blob links → raw content.
  const blob = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(url.toString());
  if (blob) {
    return `https://raw.githubusercontent.com/${blob[1]}/${blob[2]}/${blob[3]}`;
  }
  return url.toString();
}

function sourceIdFor(url: string): string {
  return `src-${createHash("sha256").update(url).digest("hex").slice(0, 10)}`;
}

async function fetchCatalog(url: string): Promise<Catalog> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${url}`);
    }
    const parsed = catalogSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error(`Not an MCP catalog: ${parsed.error.issues[0]?.message ?? "invalid format"}`);
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Timed out loading ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function readCache(id: string): CacheEntry | undefined {
  const raw = readJson(cachePath(id)) as Partial<CacheEntry> | undefined;
  if (!raw || typeof raw.fetchedAt !== "number") return undefined;
  const parsed = catalogSchema.safeParse(raw.catalog);
  return parsed.success ? { fetchedAt: raw.fetchedAt, catalog: parsed.data } : undefined;
}

function bundled(): Catalog {
  return catalogSchema.parse(bundledCatalog);
}

function bundledCommands(): McpLibraryEntry[] {
  return (bundledCatalog.servers as unknown[]).flatMap((server) => {
    const parsed = commandSchema.safeParse(server);
    return parsed.success ? [{ ...parsed.data, sources: [BUILT_IN_LIBRARY_ID] }] : [];
  });
}

async function loadSource(source: StoredSource, refresh: boolean): Promise<{ catalog?: Catalog; view: McpLibrarySource }> {
  const builtIn = source.id === BUILT_IN_LIBRARY_ID;
  const view: McpLibrarySource = {
    id: source.id,
    url: source.url,
    name: source.name ?? source.url,
    builtIn,
    enabled: source.enabled
  };
  if (!source.enabled) return { view };

  const cached = readCache(source.id);
  if (!refresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { catalog: cached.catalog, view: { ...view, name: source.name ?? cached.catalog.name ?? view.name, origin: "cache", serverCount: cached.catalog.servers.length } };
  }
  try {
    const catalog = await fetchCatalog(source.url);
    writeJson(cachePath(source.id), { fetchedAt: Date.now(), catalog });
    return { catalog, view: { ...view, name: source.name ?? catalog.name ?? view.name, origin: "live", serverCount: catalog.servers.length } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const fallback = cached?.catalog ?? (builtIn ? bundled() : undefined);
    return {
      catalog: fallback,
      view: {
        ...view,
        error: message,
        origin: fallback ? (cached ? "cache" : "bundled") : undefined,
        serverCount: fallback?.servers.length
      }
    };
  }
}

export async function browseMcpLibrary(refresh = false): Promise<McpLibraryReport> {
  const store = loadStore();
  const results = await Promise.all(store.sources.map((source) => loadSource(source, refresh)));
  const byUrl = new Map<string, McpLibraryEntry>();
  const commands: McpLibraryEntry[] = [];
  for (const { catalog, view } of results) {
    if (view.builtIn && view.enabled) {
      commands.push(...bundledCommands());
      view.serverCount = (view.serverCount ?? 0) + commands.length;
    }
    for (const server of catalog?.servers ?? []) {
      const key = server.url.replace(/\/+$/, "").toLowerCase();
      const existing = byUrl.get(key);
      if (existing) {
        existing.sources.push(view.id);
        continue;
      }
      byUrl.set(key, {
        id: server.id,
        name: server.name,
        description: server.description,
        category: server.category,
        url: server.url,
        hostPrompt: server.hostPrompt,
        sources: [view.id]
      });
    }
  }
  const entries = [...byUrl.values(), ...commands].sort((a, b) => a.name.localeCompare(b.name));
  return { entries, sources: results.map((r) => r.view) };
}

export async function addMcpLibrarySource(input: string): Promise<McpLibrarySource> {
  const url = normalizeUrl(input);
  const store = loadStore();
  if (store.sources.some((s) => s.url === url)) {
    throw new Error("That source is already added");
  }
  const catalog = await fetchCatalog(url);
  const source: StoredSource = { id: sourceIdFor(url), url, name: catalog.name, enabled: true };
  writeJson(cachePath(source.id), { fetchedAt: Date.now(), catalog });
  store.sources.push(source);
  saveStore(store);
  return { id: source.id, url, name: catalog.name ?? url, builtIn: false, enabled: true, serverCount: catalog.servers.length, origin: "live" };
}

export function removeMcpLibrarySource(id: string): void {
  if (id === BUILT_IN_LIBRARY_ID) {
    throw new Error("The built-in catalog can be turned off but not removed");
  }
  const store = loadStore();
  const next = store.sources.filter((s) => s.id !== id);
  if (next.length === store.sources.length) {
    throw new Error("Source not found");
  }
  saveStore({ sources: next });
  fs.rmSync(cachePath(id), { force: true });
}

export function setMcpLibrarySourceEnabled(id: string, enabled: boolean): McpLibrarySource {
  const store = loadStore();
  const source = store.sources.find((s) => s.id === id);
  if (!source) {
    throw new Error("Source not found");
  }
  source.enabled = enabled;
  saveStore(store);
  return { id, url: source.url, name: source.name ?? source.url, builtIn: id === BUILT_IN_LIBRARY_ID, enabled };
}
