import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getSkillsDir, getSkillPackagesRoot, getSkillStatePath, ensureDir } from "./paths.js";
import type { Skill } from "../types.js";
import { validateSkillId } from "./identifiers.js";
import { parseSource } from "./plugin-source.js";
import { PluginCache } from "./plugin-cache.js";
import { z } from "zod";
import YAML from "yaml";
import { parseAgentSkill, agentSkillNameSchema, validateAgentSkillDirectory } from "./agent-skills.js";
import { downloadSiteSkill, parseSkillSiteSource } from "./skill-sites.js";
import { sparseCheckoutGithubSkill } from "./skill-git.js";
import { removeTree, writeJsonAtomic } from "../util/fs.js";

const skillStateSchema = z.record(z.string(), z.object({ source: z.string(), skillName: z.string().optional(), pinned: z.boolean().default(false), previousPath: z.string().optional() }));
type SkillState = z.infer<typeof skillStateSchema>;

function readSkillState(): SkillState {
  const statePath = getSkillStatePath();
  if (!fs.existsSync(statePath)) return {};
  try { return skillStateSchema.parse(JSON.parse(fs.readFileSync(statePath, "utf8"))); } catch { return {}; }
}

function writeSkillState(state: SkillState): void {
  // Atomic write: a partial write must never replace the last good state.
  writeJsonAtomic(getSkillStatePath(), state);
}

export function validateSkillPackage(root: string): void {
  const skillPath = path.join(root, "SKILL.md");
  if (!fs.existsSync(skillPath)) throw new Error(`Agent Skill is missing SKILL.md: ${root}`);
  validateAgentSkillDirectory(root);
}

function installedSkills(): Skill[] {
  const root = getSkillPackagesRoot();
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const packageRoot = path.join(root, entry.name);
    const skillFile = path.join(packageRoot, "SKILL.md");
    if (!fs.existsSync(skillFile)) return [];
    try {
      const content = fs.readFileSync(skillFile, "utf8");
      parseAgentSkill(content, entry.name);
      return [{ id: entry.name, content, root: packageRoot, source: "installed" as const, readOnly: true }];
    } catch { return []; }
  });
}

export function listSkills(): Skill[] {
  const skillsDir = getSkillsDir();
  const skills: Skill[] = [];
  const files = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir, { withFileTypes: true }) : [];
  for (const file of files) {
    const id = file.isDirectory() ? file.name : null;
    if (id) {
      try {
        const root = file.isDirectory() ? path.join(skillsDir, id) : skillsDir;
        const filePath = file.isDirectory() ? path.join(root, "SKILL.md") : path.join(skillsDir, file.name);
        if (!fs.existsSync(filePath)) continue;
        const content = fs.readFileSync(filePath, "utf-8");
        parseAgentSkill(content, id);
        skills.push({ id, content, root: file.isDirectory() ? root : undefined, source: "authored" });
      } catch {
        console.error(`[mcpx] Warning: could not read skill ${file.name}`);
      }
    }
  }

  const authoredIds = new Set(skills.map((skill) => skill.id));
  return [...skills, ...installedSkills().filter((skill) => !authoredIds.has(skill.id))];
}

export function getSkill(id: string): Skill | null {
  validateSkillId(id);
  const skillsDir = getSkillsDir();
  const directory = path.join(skillsDir, id);
  const packagePath = path.join(directory, "SKILL.md");
  const filePath = packagePath;
  if (!fs.existsSync(filePath)) {
    const installedPath = path.join(getSkillPackagesRoot(), id, "SKILL.md");
    if (!fs.existsSync(installedPath)) return listSkills().find(skill => skill.id === id) ?? null;
    const installedRoot = path.dirname(installedPath);
    return { id, content: fs.readFileSync(installedPath, "utf8"), root: installedRoot, source: "installed", readOnly: true };
  }

  const content = fs.readFileSync(filePath, "utf-8");
  return { id, content, root: fs.existsSync(packagePath) ? directory : undefined, source: "authored" };
}

export function saveSkill(id: string, content: string): void {
  validateSkillId(id);
  parseAgentSkill(content, id);
  const skillsDir = getSkillsDir();
  ensureDir(skillsDir);

  const directory = path.join(skillsDir, id);
  const filePath = path.join(directory, "SKILL.md");
  ensureDir(directory);
  fs.writeFileSync(filePath, content, "utf-8");

  // Migrate the old flat representation only after verifying the new file.
  const legacyPath = path.join(skillsDir, `${id}.md`);
  if (fs.existsSync(legacyPath)) {
    if (fs.readFileSync(filePath, "utf-8") === fs.readFileSync(legacyPath, "utf-8")) fs.unlinkSync(legacyPath);
    else console.error(`[mcpx] Warning: preserving conflicting legacy skill file: ${legacyPath}`);
  }
}

export function deleteSkill(id: string): void {
  validateSkillId(id);
  const skillsDir = getSkillsDir();
  const directory = path.join(skillsDir, id);
  const filePath = path.join(directory, "SKILL.md");
  const legacyPath = path.join(skillsDir, `${id}.md`);
  const hadAuthored = fs.existsSync(directory) || fs.existsSync(legacyPath);
  if (fs.existsSync(directory)) fs.rmSync(directory, { recursive: true, force: true });
  if (fs.existsSync(legacyPath)) fs.unlinkSync(legacyPath);
  if (!hadAuthored) {
    const installedPath = path.join(getSkillPackagesRoot(), id);
    if (fs.existsSync(installedPath)) fs.rmSync(installedPath, { recursive: true, force: true });
    const state = readSkillState();
    delete state[id];
    writeSkillState(state);
  }
}

export function customizeSkill(id: string, targetId = id): Skill {
  validateSkillId(id);
  validateSkillId(targetId);
  agentSkillNameSchema.parse(targetId);
  const existing = getSkill(id);
  if (!existing) throw new Error(`Skill "${id}" not found`);
  const frontmatter = parseAgentSkill(existing.content);
  const body = existing.content.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "");
  const content = `---\n${YAML.stringify({ ...frontmatter, name: targetId })}---\n${body}`;
  const destination = path.join(getSkillsDir(), targetId);
  if (targetId !== id && getSkill(targetId)) throw new Error(`Skill "${targetId}" already exists`);
  if (existing.root && path.resolve(existing.root) !== path.resolve(destination)) {
    validateAgentSkillDirectory(existing.root, frontmatter.name);
    ensureDir(path.dirname(destination));
    fs.cpSync(existing.root, destination, { recursive: true, dereference: true });
  }
  saveSkill(targetId, content);
  return getSkill(targetId)!;
}

/** Directories never searched for nested skills: VCS data, dependencies, build output. */
const SKILL_SEARCH_SKIP = new Set([".git", "node_modules", ".venv", "venv", "dist", "build", "target", "__pycache__"]);
const SKILL_SEARCH_MAX_DEPTH = 6;
const SKILL_SEARCH_MAX_DIRS = 5000;

/** Every directory under `root` (bounded) that contains a SKILL.md. */
function findNestedSkillRoots(root: string): string[] {
  const found: string[] = [];
  let visited = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > SKILL_SEARCH_MAX_DEPTH || visited >= SKILL_SEARCH_MAX_DIRS) return;
    visited += 1;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (dir !== root && entries.some((entry) => entry.isFile() && entry.name === "SKILL.md")) found.push(dir);
    for (const entry of entries) {
      if (entry.isDirectory() && !SKILL_SEARCH_SKIP.has(entry.name)) walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(root, 0);
  return found;
}

export async function installSkillFromSource(source: string, skillName?: string): Promise<Skill> {
  return withResolvedSkill(source, skillName, finishSkillInstall);
}

/**
 * Fetches the latest copy of a skill from its source (git, local path or
 * website) and hands its folder to `use`. Website downloads live in a temp
 * folder that is removed once `use` returns.
 */
async function withResolvedSkill<T>(source: string, skillName: string | undefined, use: (selected: { id: string; root: string }, stateSource: string) => T): Promise<T> {
  const site = parseSkillSiteSource(source);
  if (site) {
    if (!skillName) throw new Error(`Choose which skill to install from ${site.origin}`);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mcpx-site-skill-"));
    try {
      const root = path.join(temp, "skill");
      await downloadSiteSkill(site, skillName, root);
      const metadata = parseAgentSkill(fs.readFileSync(path.join(root, "SKILL.md"), "utf8"));
      validateAgentSkillDirectory(root, metadata.name);
      return use({ id: metadata.name ?? skillName, root }, site.origin);
    } finally {
      removeTree(temp);
    }
  }
  const parsed = parseSource(source);
  if (parsed.type === "local" && fs.existsSync(path.join(source, "SKILL.md"))) validateSkillPackage(source);
  if (parsed.type === "github" && skillName) {
    // Fetch only the requested skill's folder; skill repos can be huge.
    let sparse: Awaited<ReturnType<typeof sparseCheckoutGithubSkill>> | null = null;
    let sparseFailed = false;
    try {
      sparse = await sparseCheckoutGithubSkill(source.replace(/^github\.com\//, "").split("@")[0], parsed.ref, skillName) ?? null;
    } catch {
      sparseFailed = true; // git without partial clone, etc.: fall back to a full fetch below
    }
    if (!sparseFailed && !sparse) throw new Error(`Skill "${skillName}" was not found in ${source}`);
    if (sparse) {
      try {
        const metadata = parseAgentSkill(fs.readFileSync(path.join(sparse.root, "SKILL.md"), "utf8"));
        validateAgentSkillDirectory(sparse.root, metadata.name);
        return use({ id: metadata.name, root: sparse.root }, source);
      } finally {
        removeTree(sparse.temp);
      }
    }
  }
  const cache = new PluginCache();
  const cached = await cache.fetch(parsed, skillName ?? "skill");
  const candidates: Array<{ id: string; root: string }> = [];
  const declaredName = (root: string): string | undefined => {
    try {
      const content = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
      return parseAgentSkill(content).name;
    } catch { return undefined; }
  };
  // A skill is installed under its declared name, so its source folder may be
  // named differently (vercel-labs/agent-skills: react-best-practices/ holds
  // "vercel-react-best-practices").
  const addCandidate = (root: string, id = path.basename(root)) => {
    if (fs.existsSync(path.join(root, "SKILL.md"))) {
      const metadata = parseAgentSkill(fs.readFileSync(path.join(root, "SKILL.md"), "utf8"));
      validateAgentSkillDirectory(root, metadata.name);
      candidates.push({ id: declaredName(root) ?? id, root });
    }
  };
  // When one skill is requested, a broken sibling must not block it.
  const tryCandidate = (root: string, id?: string) => {
    if (!skillName) return addCandidate(root, id);
    try { addCandidate(root, id); } catch { /* invalid sibling skill */ }
  };
  tryCandidate(cached.root);
  const skillsRoot = path.join(cached.root, "skills");
  if (fs.existsSync(skillsRoot)) {
    for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) tryCandidate(path.join(skillsRoot, entry.name), entry.name);
    }
  }
  // Many repos keep skills deeper (e.g. plugins/x/skills/y, .claude/skills/y).
  // Search further only when the requested skill isn't at the usual places.
  if (!(skillName ? candidates.some((candidate) => candidate.id === skillName) : candidates.length > 0)) {
    const known = new Set(candidates.map((candidate) => candidate.root));
    for (const root of findNestedSkillRoots(cached.root)) {
      if (known.has(root)) continue;
      const id = declaredName(root) ?? path.basename(root);
      if (skillName && id !== skillName && path.basename(root) !== skillName) continue;
      try { addCandidate(root, path.basename(root)); } catch { /* not a valid skill package */ }
      if (skillName && candidates.some((candidate) => candidate.id === skillName || path.basename(candidate.root) === skillName)) break;
    }
  }
  if (candidates.length === 0) throw new Error(`No Agent Skill package found in ${source}`);
  const selected = skillName
    ? candidates.find((candidate) => candidate.id === skillName) ?? candidates.find((candidate) => path.basename(candidate.root) === skillName)
    : candidates[0];
  if (!selected) throw new Error(`Skill "${skillName}" was not found in ${source}`);
  return use(selected, parsed.type === "local" ? path.resolve(source) : source);
}

/** Stable hash of a skill folder's files (paths and contents). */
function hashSkillTree(root: string): string {
  const hash = crypto.createHash("sha256");
  const walk = (dir: string, prefix: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === ".git") continue;
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) {
        hash.update(`${rel}\0`);
        hash.update(fs.readFileSync(full));
        hash.update("\0");
      }
    }
  };
  walk(root, "");
  return hash.digest("hex");
}

export interface SkillUpdateCheck {
  id: string;
  status: "updated" | "current" | "skipped" | "error";
  reason?: string;
}

/**
 * Updates one installed skill only if its upstream copy changed. Pinned
 * skills and skills installed from a local folder are skipped.
 */
export async function updateSkillIfChanged(id: string): Promise<SkillUpdateCheck> {
  const entry = readSkillState()[id];
  if (!entry) return { id, status: "skipped", reason: "not installed from a source" };
  if (entry.pinned) return { id, status: "skipped", reason: "pinned" };
  if (path.isAbsolute(entry.source) || entry.source.startsWith(".")) return { id, status: "skipped", reason: "local folder" };
  const installed = path.join(getSkillPackagesRoot(), id);
  try {
    const before = fs.existsSync(installed) ? hashSkillTree(installed) : "";
    const changed = await withResolvedSkill(entry.source, entry.skillName ?? id, (selected, stateSource) => {
      if (hashSkillTree(selected.root) === before) return false;
      finishSkillInstall(selected, stateSource);
      return true;
    });
    return { id, status: changed ? "updated" : "current" };
  } catch (error) {
    return { id, status: "error", reason: error instanceof Error ? error.message : String(error) };
  }
}

/** Checks every installed skill against its source; see updateSkillIfChanged. */
export async function updateChangedSkills(): Promise<SkillUpdateCheck[]> {
  const results: SkillUpdateCheck[] = [];
  for (const id of Object.keys(readSkillState()).sort()) results.push(await updateSkillIfChanged(id));
  return results;
}

let skillInstallFailureForTests: "copy" | "state" | null = null;

/** Test hook: force a failure inside the install transaction. Production leaves it null. */
export function setSkillInstallFailureForTests(kind: "copy" | "state" | null): void {
  skillInstallFailureForTests = kind;
}

/**
 * Installs beside the live tree, validates the copy, then swaps it in. The
 * previous tree is kept at `<id>.previous` until state is written, and any
 * failure restores it so an update can never leave the skill missing or split.
 */
function finishSkillInstall(selected: { id: string; root: string }, stateSource: string): Skill {
  validateSkillId(selected.id);
  const packagesRoot = getSkillPackagesRoot();
  ensureDir(packagesRoot);
  const destination = path.join(packagesRoot, selected.id);
  const state = readSkillState();
  const hadDestination = fs.existsSync(destination);
  if (hadDestination && state[selected.id]?.pinned) {
    throw new Error(`Skill "${selected.id}" is pinned; unpin it before updating`);
  }

  const stagingPath = `${destination}.staging-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  const previousPath = `${destination}.previous`;

  try {
    fs.cpSync(selected.root, stagingPath, { recursive: true, dereference: true });
    if (skillInstallFailureForTests === "copy") throw new Error("Injected skill copy failure");
    if (!fs.existsSync(path.join(stagingPath, "SKILL.md"))) {
      throw new Error(`Agent Skill is missing SKILL.md: ${selected.id}`);
    }
    // Validate under the final name: the staging folder name is only temporary.
    validateAgentSkillDirectory(stagingPath, selected.id);

    if (fs.existsSync(previousPath)) fs.rmSync(previousPath, { recursive: true, force: true });
    if (hadDestination) fs.renameSync(destination, previousPath);
    try {
      fs.renameSync(stagingPath, destination);
    } catch (swapError) {
      if (hadDestination && fs.existsSync(previousPath) && !fs.existsSync(destination)) fs.renameSync(previousPath, destination);
      throw swapError;
    }

    const nextState: SkillState = {
      ...state,
      [selected.id]: {
        ...state[selected.id],
        source: stateSource,
        skillName: selected.id,
        pinned: false,
        ...(hadDestination ? { previousPath } : {})
      }
    };
    try {
      if (skillInstallFailureForTests === "state") throw new Error("Injected skill state write failure");
      writeSkillState(nextState);
    } catch (stateError) {
      // Disk already holds the new tree; put the old one back so state matches.
      fs.rmSync(destination, { recursive: true, force: true });
      if (hadDestination && fs.existsSync(previousPath)) fs.renameSync(previousPath, destination);
      throw stateError;
    }

    return { id: selected.id, content: fs.readFileSync(path.join(destination, "SKILL.md"), "utf8"), root: destination, source: "installed", readOnly: true };
  } catch (error) {
    fs.rmSync(stagingPath, { recursive: true, force: true });
    if (hadDestination && !fs.existsSync(destination) && fs.existsSync(previousPath)) {
      fs.renameSync(previousPath, destination);
    }
    throw error;
  }
}

export function pinSkill(id: string): void {
  const state = readSkillState();
  if (!state[id]) throw new Error(`Skill "${id}" is not installed`);
  state[id].pinned = true;
  writeSkillState(state);
}

export function unpinSkill(id: string): void {
  const state = readSkillState();
  if (!state[id]) throw new Error(`Skill "${id}" is not installed`);
  state[id].pinned = false;
  writeSkillState(state);
}

export async function updateSkill(id: string): Promise<Skill> {
  const state = readSkillState();
  const entry = state[id];
  if (!entry) throw new Error(`Skill "${id}" is not installed`);
  if (entry.pinned) throw new Error(`Skill "${id}" is pinned; unpin it before updating`);
  return installSkillFromSource(entry.source, entry.skillName ?? id);
}

export function rollbackSkill(id: string): Skill {
  const state = readSkillState();
  const entry = state[id];
  if (!entry?.previousPath || !fs.existsSync(entry.previousPath)) throw new Error(`Skill "${id}" has no previous revision`);
  const destination = path.join(getSkillPackagesRoot(), id);
  const failedPath = `${destination}.failed`;
  if (fs.existsSync(failedPath)) fs.rmSync(failedPath, { recursive: true, force: true });
  fs.renameSync(destination, failedPath);
  fs.renameSync(entry.previousPath, destination);
  entry.previousPath = failedPath;
  writeSkillState(state);
  return { id, content: fs.readFileSync(path.join(destination, "SKILL.md"), "utf8"), root: destination, source: "installed", readOnly: true };
}
