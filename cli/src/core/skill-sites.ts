import crypto from "node:crypto";
import fs from "node:fs";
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

async function fetchLimited(url: string, limit: number, accept = "*/*"): Promise<{ status: number; body: Buffer }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept, "user-agent": "mcpx" }, redirect: "follow" });
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > limit) throw new Error(`${url} is larger than ${Math.round(limit / 1024 / 1024)} MB`);
    const chunks: Buffer[] = [];
    let total = 0;
    if (response.body) {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        total += chunk.byteLength;
        if (total > limit) throw new Error(`${url} is larger than ${Math.round(limit / 1024 / 1024)} MB`);
        chunks.push(Buffer.from(chunk));
      }
    }
    return { status: response.status, body: Buffer.concat(chunks) };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new Error(`Timed out loading ${url}`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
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
  const skillsShSite = /^https?:\/\/(?:www\.)?skills\.sh\/site\/([a-z0-9.-]+\.[a-z]{2,})(?:\/|$)/i.exec(trimmed);
  if (skillsShSite) return { origin: `https://${skillsShSite[1].toLowerCase()}/` };
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(trimmed)) return { origin: `https://${trimmed.toLowerCase()}/` };
  const url = /^https?:\/\/[^/]+\/?$/i.test(trimmed) ? new URL(trimmed) : undefined;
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
