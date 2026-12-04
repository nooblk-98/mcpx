import catalog from "../../../../mcp-catalog/catalog.json";

/**
 * Brand icons bundled from mcp-catalog/icons (fetched from thesvg.org by
 * mcp-catalog/scripts/fetch-icons.mjs). Never loaded from the network.
 */
const files = import.meta.glob("../../../../mcp-catalog/icons/*.svg", {
  eager: true,
  query: "?url",
  import: "default"
}) as Record<string, string>;

const iconBySlug = new Map<string, string>(
  Object.entries(files).map(([file, url]) => [file.slice(file.lastIndexOf("/") + 1, -".svg".length), url])
);

interface CatalogIconEntry { id: string; url: string; icon?: string }
const catalogEntries = (catalog as { servers: CatalogIconEntry[] }).servers;

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

const slugByCatalogUrl = new Map(catalogEntries.filter((e) => e.icon).map((e) => [normalizeUrl(e.url), e.icon!]));
const slugByCatalogId = new Map(catalogEntries.filter((e) => e.icon).map((e) => [e.id, e.icon!]));

/** Host labels that say nothing about the brand. */
const GENERIC_LABELS = new Set([
  "mcp", "api", "www", "app", "apps", "ai", "com", "io", "dev", "net", "org", "co", "so", "us", "eu",
  "global", "docs", "learn", "server", "servers", "localhost", "local", "cloud", "v1", "v2"
]);

function nameCandidates(name: string): string[] {
  const lower = name.trim().toLowerCase();
  const base = lower.replace(/-\d+$/, "");
  const dashed = base.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return [...new Set([lower, base, dashed, dashed.split("-")[0] ?? ""])].filter(Boolean);
}

function hostCandidates(target: string): string[] {
  try {
    const host = new URL(target).hostname.toLowerCase();
    return host.split(".").filter((label) => label.length > 1 && !GENERIC_LABELS.has(label));
  } catch {
    return [];
  }
}

/** Bundled icon URL for a server, matched by catalog URL, catalog id, name, then host. */
export function brandIconFor(name: string, target?: string): string | undefined {
  const slugs: Array<string | undefined> = [];
  if (target) slugs.push(slugByCatalogUrl.get(normalizeUrl(target)));
  for (const candidate of nameCandidates(name)) slugs.push(slugByCatalogId.get(candidate), candidate);
  if (target) slugs.push(...hostCandidates(target));
  for (const slug of slugs) {
    const url = slug ? iconBySlug.get(slug) : undefined;
    if (url) return url;
  }
  return undefined;
}
