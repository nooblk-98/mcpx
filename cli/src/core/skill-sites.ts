import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import https from "node:https";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import net from "node:net";
import path from "node:path";

/**
 * Skill sources beyond git repositories:
 *
 * - skills.sh, the public Agent Skills directory: leaderboards (all time,
 *   trending, hot) and search. Listings point at a GitHub `owner/repo` or at a
 *   website domain.
 * - Websites that publish skills under `/.well-known/agent-skills/index.json`
 *   (or `/.well-known/skills/index.json`), as skills.sh "site" listings do.
 */

const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
const MAX_INDEX_BYTES = 5 * 1024 * 1024;
const MAX_SKILL_BYTES = 50 * 1024 * 1024;
const MAX_SKILL_FILES = 4096;
const SKILLS_SH = "https://skills.sh";

export type SkillsShBoard = "all-time" | "trending" | "hot";

export interface SkillsShListing {
  /** `source/skillId`, unique per listing. */
  id: string;
  /** GitHub `owner/repo`, or a website domain such as `open.feishu.cn`. */
  source: string;
  skillId: string;
  name: string;
  installs: number;
  /** "github" installs through git; "site" through the site's well-known index. */
  kind: "github" | "site";
}

export interface SkillSiteSource {
  /** `https://host/` */
  origin: string;
}

export type DnsLookup = (hostname: string, options: { all: true; verbatim: boolean }) => Promise<Array<{ address: string; family: number }>>;
const defaultLookup: DnsLookup = dns.lookup as unknown as DnsLookup;

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast + reserved
  if (a === 192 && (b === 0 || b === 88)) return true; // 192.0.0.0/24, 192.88.99.0/24
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true; // benchmarking + test net
  if (a === 203 && b === 0) return true; // documentation
  return false;
}

function isPrivateIPv6(raw: string): boolean {
  const ip = raw.toLowerCase().split("%")[0] ?? raw.toLowerCase();
  if (ip === "::" || ip === "::1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped?.[1]) return isPrivateIPv4(mapped[1]);
  if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true; // fc00::/7 unique local
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true; // fe80::/10 link local
  if (ip.startsWith("ff")) return true; // multicast
  return false;
}

/** True for loopback, private, link-local, CGNAT, multicast and reserved addresses. */
export function isPrivateAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) return isPrivateIPv4(address);
  if (version === 6) return isPrivateIPv6(address);
  return true; // Hostnames and malformed values are never treated as public.
}

export interface SafeFetchTarget {
  url: URL;
  /** Every address the resolver returned for this hop; all are public. */
  addresses: Array<{ address: string; family: number }>;
}

/**
 * Enforces the download policy: HTTPS only, no credentials, and no host that
 * resolves to a non-public address. Returns the validated addresses so the
 * caller can pin them to the actual connection. `lookup` is injectable so
 * tests never touch the network.
 */
export async function resolveSafeFetchUrl(raw: string | URL, lookup: DnsLookup = defaultLookup): Promise<SafeFetchTarget> {
  const url = raw instanceof URL ? new URL(raw.toString()) : new URL(raw);
  if (url.protocol !== "https:") throw new Error(`Refusing to fetch non-HTTPS URL: ${url.href}`);
  if (url.username || url.password) throw new Error(`Refusing to fetch a URL with credentials: ${url.href}`);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) throw new Error("Refusing to fetch a URL without a host");
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new Error(`Refusing to fetch ${url.hostname}: it is a loopback address.`);
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve ${url.hostname}`);
  }
  if (!Array.isArray(records) || records.length === 0) throw new Error(`Could not resolve ${url.hostname}`);
  for (const record of records) {
    if (isPrivateAddress(record.address)) {
      throw new Error(`Refusing to fetch ${url.hostname}: it resolves to a private or reserved address.`);
    }
  }
  return { url, addresses: records.map(({ address, family }) => ({ address, family })) };
}

/** Same policy check, returning only the URL (kept for callers and tests). */
export async function assertSafeFetchUrl(raw: string | URL, lookup: DnsLookup = defaultLookup): Promise<URL> {
  return (await resolveSafeFetchUrl(raw, lookup)).url;
}

type PinnedLookupCallback = (error: NodeJS.ErrnoException | null, address?: string | Array<{ address: string; family: number }>, family?: number) => void;

/**
 * A DNS lookup that never resolves: it returns the addresses already
 * validated for this hop, so a rebinding resolver cannot swap in a private
 * address between validation and connection. TLS still verifies the hostname
 * because the request sets `servername` separately.
 */
export function createPinnedLookup(addresses: Array<{ address: string; family: number }>): (hostname: string, options: { all?: boolean } | undefined, callback: PinnedLookupCallback) => void {
  const pinned = addresses.map(({ address, family }) => ({ address, family }));
  return (_hostname, options, callback) => {
    if (options?.all) {
      callback(null, pinned);
      return;
    }
    const first = pinned[0];
    if (!first) {
      callback(Object.assign(new Error("No validated address to connect to"), { code: "ENOTFOUND" }));
      return;
    }
    callback(null, first.address, first.family);
  };
}

interface FetchResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: AsyncIterable<Uint8Array>;
  destroy: () => void;
}

type FetchTransport = (target: SafeFetchTarget, headers: Record<string, string>, signal: AbortSignal) => Promise<FetchResponse>;

/** HTTPS request whose connection uses the pinned, pre-validated addresses. */
const httpsTransport: FetchTransport = (target, headers, signal) => {
  const { url, addresses } = target;
  return new Promise<FetchResponse>((resolve, reject) => {
    const request = https.request({
      protocol: "https:",
      hostname: url.hostname,
      port: url.port || 443,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers,
      // SNI/certificate hostname stays the URL host even though the socket
      // connects to a validated IP.
      servername: url.hostname.replace(/^\[|\]$/g, ""),
      lookup: createPinnedLookup(addresses) as unknown as import("node:https").RequestOptions["lookup"],
      signal
    }, (response: IncomingMessage) => {
      resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        body: response,
        destroy: () => response.destroy()
      });
    });
    request.on("error", reject);
    request.end();
  });
};

function headerValue(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

async function fetchLimited(rawUrl: string, limit: number, accept = "*/*", lookup: DnsLookup = defaultLookup, transport: FetchTransport = httpsTransport): Promise<{ status: number; body: Buffer }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = await resolveSafeFetchUrl(rawUrl, lookup);
    for (let redirects = 0; ; redirects += 1) {
      if (redirects > MAX_REDIRECTS) throw new Error(`Too many redirects loading ${rawUrl}`);
      // Each hop is resolved, validated and then pinned to its own connection;
      // a rebinding resolver cannot supply a different private address later.
      const response = await transport(current, { accept, "user-agent": "mcpx" }, controller.signal);
      if (response.status >= 300 && response.status < 400) {
        const location = headerValue(response.headers, "location");
        response.destroy();
        if (!location) throw new Error(`Redirect from ${current.url.href} had no location`);
        current = await resolveSafeFetchUrl(new URL(location, current.url), lookup);
        continue;
      }
      const declared = Number(headerValue(response.headers, "content-length") ?? "0");
      if (declared > limit) {
        response.destroy();
        throw new Error(`${current.url.href} is larger than ${Math.round(limit / 1024 / 1024)} MB`);
      }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of response.body) {
        total += chunk.byteLength;
        if (total > limit) {
          response.destroy();
          throw new Error(`${current.url.href} is larger than ${Math.round(limit / 1024 / 1024)} MB`);
        }
        chunks.push(Buffer.from(chunk));
      }
      return { status: response.status, body: Buffer.concat(chunks) };
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new Error(`Timed out loading ${rawUrl}`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Test seam: exercises the production fetch/redirect policy without DNS access. */
export function fetchLimitedForTests(url: string, limit: number, lookup: DnsLookup, transport?: FetchTransport): Promise<{ status: number; body: Buffer }> {
  return fetchLimited(url, limit, "*/*", lookup, transport);
}

function listingKind(source: string): SkillsShListing["kind"] {
  return /^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/i.test(source) ? "github" : "site";
}

function toListings(items: Array<{ source?: unknown; skillId?: unknown; skill_id?: unknown; name?: unknown; installs?: unknown }>): SkillsShListing[] {
  const seen = new Set<string>();
  const listings: SkillsShListing[] = [];
  for (const item of items) {
    const source = typeof item.source === "string" ? item.source : "";
    const skillId = typeof item.skillId === "string" ? item.skillId : typeof item.skill_id === "string" ? item.skill_id : "";
    if (!source || !skillId) continue;
    const id = `${source}/${skillId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    listings.push({
      id,
      source,
      skillId,
      name: typeof item.name === "string" && item.name ? item.name : skillId,
      installs: typeof item.installs === "number" ? item.installs : 0,
      kind: listingKind(source)
    });
  }
  return listings;
}

/**
 * skills.sh renders its leaderboards server-side; the listing objects are
 * embedded (JSON-escaped) in the page's React Server Component payload.
 */
export function parseSkillsShLeaderboard(html: string): SkillsShListing[] {
  const pattern = /\\?"source\\?"\s*:\s*\\?"([^"\\]+)\\?"\s*,\s*\\?"skillId\\?"\s*:\s*\\?"([^"\\]+)\\?"\s*,\s*\\?"name\\?"\s*:\s*\\?"([^"\\]*)\\?"\s*,\s*\\?"installs\\?"\s*:\s*(\d+)/g;
  return toListings([...html.matchAll(pattern)].map((match) => ({
    source: match[1],
    skillId: match[2],
    name: match[3],
    installs: Number(match[4])
  })));
}

export async function fetchSkillsShLeaderboard(board: SkillsShBoard = "all-time"): Promise<SkillsShListing[]> {
  const url = board === "all-time" ? `${SKILLS_SH}/` : `${SKILLS_SH}/${board}`;
  const { status, body } = await fetchLimited(url, 20 * 1024 * 1024, "text/html");
  if (status !== 200) throw new Error(`skills.sh returned HTTP ${status}`);
  return parseSkillsShLeaderboard(body.toString("utf8"));
}

export async function searchSkillsSh(query: string, limit = 50): Promise<SkillsShListing[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const url = `${SKILLS_SH}/api/search?q=${encodeURIComponent(trimmed)}&limit=${Math.min(Math.max(limit, 1), 100)}`;
  const { status, body } = await fetchLimited(url, MAX_INDEX_BYTES, "application/json");
  if (status !== 200) throw new Error(`skills.sh search returned HTTP ${status}`);
  const payload = JSON.parse(body.toString("utf8")) as unknown;
  const items = Array.isArray(payload) ? payload : (payload as { skills?: unknown }).skills;
  return Array.isArray(items) ? toListings(items as Array<Record<string, unknown>>) : [];
}

/**
 * Recognizes a website skill source: `https://example.com/`, a bare
 * `example.com`, or a skills.sh site link `https://skills.sh/site/example.com/<skill>`.
 * GitHub `owner/repo` sources and local paths return undefined.
 */
export function parseSkillSiteSource(source: string): SkillSiteSource | undefined {
  const trimmed = source.trim();
  const skillsShSite = /^https:\/\/(?:www\.)?skills\.sh\/site\/([a-z0-9.-]+\.[a-z]{2,})(?:\/|$)/i.exec(trimmed);
  if (skillsShSite) return { origin: `https://${skillsShSite[1].toLowerCase()}/` };
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(trimmed)) return { origin: `https://${trimmed.toLowerCase()}/` };
  const url = /^https:\/\/[^/]+\/?$/i.test(trimmed) ? new URL(trimmed) : undefined;
  if (url && url.hostname !== "github.com" && url.hostname.includes(".")) {
    return { origin: `${url.protocol}//${url.host}/` };
  }
  return undefined;
}

interface SiteIndexEntry {
  name?: unknown;
  files?: unknown;
  type?: unknown;
  url?: unknown;
  digest?: unknown;
}

async function fetchSiteIndex(site: SkillSiteSource): Promise<{ url: URL; skills: SiteIndexEntry[] }> {
  for (const wellKnown of [".well-known/agent-skills", ".well-known/skills"]) {
    const url = new URL(`${wellKnown}/index.json`, site.origin);
    try {
      const { status, body } = await fetchLimited(url.toString(), MAX_INDEX_BYTES, "application/json");
      if (status !== 200) continue;
      // Some sites answer unknown paths with their HTML app shell and a 200,
      // so only a real index ends the search.
      const payload = JSON.parse(body.toString("utf8")) as { skills?: unknown };
      if (Array.isArray(payload.skills)) return { url, skills: payload.skills as SiteIndexEntry[] };
    } catch {
      // try the next location
    }
  }
  throw new Error(`No skills index found at ${site.origin}`);
}

/** A relative file path from an index, rejected if it could escape the skill folder. */
function safeRelativePath(file: string): string {
  const segments = file.split("/");
  const ok = file.length > 0 && file.length <= 512 && !file.startsWith("/") && !file.includes("\\") && segments.length <= 16 &&
    segments.every((segment) => segment.length > 0 && segment !== "." && segment !== ".." && !/[:*?"<>|\0]/.test(segment) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(segment));
  if (!ok) throw new Error(`Unsafe file path in skills index: ${file}`);
  return path.join(...segments);
}

function verifyDigest(bytes: Buffer, digest: string): void {
  const [algorithm, expected] = digest.includes(":") ? digest.split(":", 2) : ["sha256", digest];
  if (algorithm.toLowerCase() !== "sha256") throw new Error(`Unsupported digest algorithm: ${algorithm}`);
  const actual = crypto.createHash("sha256").update(bytes).digest("hex");
  if (actual.toLowerCase() !== expected.toLowerCase()) throw new Error("Downloaded skill does not match its published digest");
}

/** Downloads one skill from a site's well-known index into `destination` (created, must not exist). */
export async function downloadSiteSkill(site: SkillSiteSource, skillName: string, destination: string): Promise<void> {
  const index = await fetchSiteIndex(site);
  const entry = index.skills.find((candidate) => candidate.name === skillName);
  if (!entry) throw new Error(`Skill "${skillName}" is not published at ${site.origin}`);
  fs.mkdirSync(destination, { recursive: false });

  if (Array.isArray(entry.files)) {
    // v1: a list of files served next to the index under <skill>/.
    const files = entry.files.filter((file): file is string => typeof file === "string");
    if (files.length !== entry.files.length || files.length > MAX_SKILL_FILES) throw new Error("Skills index entry has an invalid file list");
    const relative = files.map(safeRelativePath);
    if (new Set(relative.map((file) => file.toLowerCase())).size !== relative.length) throw new Error("Skills index entry lists duplicate files");
    const base = new URL(`./${encodeURIComponent(skillName)}/`, index.url);
    let remaining = MAX_SKILL_BYTES;
    for (let i = 0; i < files.length; i++) {
      const url = new URL(files[i].split("/").map(encodeURIComponent).join("/"), base);
      if (url.origin !== base.origin) throw new Error(`Skill file outside the site: ${files[i]}`);
      const { status, body } = await fetchLimited(url.toString(), remaining);
      if (status !== 200) throw new Error(`HTTP ${status} downloading ${files[i]}`);
      remaining -= body.length;
      const target = path.join(destination, relative[i]);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, body, { flag: "wx" });
    }
  } else if (entry.type === "skill-md" && typeof entry.url === "string") {
    // v2: a single SKILL.md.
    const url = new URL(entry.url, index.url);
    const { status, body } = await fetchLimited(url.toString(), MAX_SKILL_BYTES);
    if (status !== 200) throw new Error(`HTTP ${status} downloading ${url}`);
    if (typeof entry.digest === "string") verifyDigest(body, entry.digest);
    fs.writeFileSync(path.join(destination, "SKILL.md"), body, { flag: "wx" });
  } else if (entry.type === "archive") {
    throw new Error(`"${skillName}" is published as an archive, which mcpx can't install yet. Install it from its git repository instead.`);
  } else {
    throw new Error(`Unsupported skills index entry for "${skillName}"`);
  }

  if (!fs.existsSync(path.join(destination, "SKILL.md"))) throw new Error(`"${skillName}" from ${site.origin} has no SKILL.md`);
}
