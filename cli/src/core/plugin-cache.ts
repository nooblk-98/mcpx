import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getPluginCacheRoot, ensureDir } from "./paths.js";
import { removeTree } from "../util/fs.js";
import type { PluginSource } from "../types.js";

const TMP_PREFIX = "mcpx-acquire-";
const execFileAsync = promisify(execFile);

export interface CachedPlugin {
  source: string;
  name: string;
  sha: string;
  root: string;
}

export class PluginCache {
  private cacheRoot: string;

  constructor() {
    this.cacheRoot = getPluginCacheRoot();
    ensureDir(this.cacheRoot);
  }

  private sourceDir(source: PluginSource): string {
    // Local keys are a path hash. Embedding the absolute path made marketplace
    // installs longer than Windows MAX_PATH, and libuv then fails spawn with ENOENT.
    const key = source.type === "github"
      ? `github_${source.original.split("@")[0].replace(/[^a-zA-Z0-9_/-]/g, "_")}`
      : source.type === "npm"
      ? `npm_${(source.packageName ?? source.original.replace(/^npm:/, "").split("@")[0]).replace(/[^a-zA-Z0-9_/-]/g, "_")}`
      : source.type === "local"
      ? `local_${crypto.createHash("sha256").update(path.resolve(source.original)).digest("hex").slice(0, 32)}`
      : source.type === "git-subdir"
      ? `git_subdir_${`${source.original}/${source.path ?? ""}`.replace(/[^a-zA-Z0-9_./@-]/g, "_")}`
      : `git_${source.original.replace(/[^a-zA-Z0-9_./@-]/g, "_")}`;
    return path.join(this.cacheRoot, key);
  }

  private refPath(srcDir: string): string {
    return path.join(srcDir, "ref.json");
  }

  private shaDir(srcDir: string, sha: string): string {
    const key = sha.startsWith("npm-") ? `npm-${crypto.createHash("sha256").update(sha).digest("hex")}` : sha;
    return path.join(srcDir, key);
  }

  async resolveSha(source: PluginSource): Promise<string> {
    const srcDir = this.sourceDir(source);

    if (source.type === "github") {
      const repo = source.original.replace(/^github\.com\//, "").split("@")[0];
      const ref = source.ref || "HEAD";
      const { stdout } = await execFileAsync("git", ["ls-remote", `https://github.com/${repo}.git`, ref], { timeout: 30000 });
      const sha = stdout.split("\t")[0]?.trim();
      if (!sha) throw new Error(`Could not resolve ref ${ref} for ${repo}`);
      return sha;
    }

    if (source.type === "git" || source.type === "git-subdir") {
      const ref = source.ref || "HEAD";
      const { stdout } = await execFileAsync("git", ["ls-remote", source.original, ref], { timeout: 30000 });
      const sha = stdout.split("\t")[0]?.trim();
      if (!sha) throw new Error(`Could not resolve ref ${ref} for ${source.original}`);
      return sha;
    }

    if (source.type === "local") {
      const resolved = path.resolve(source.original);
      if (!fs.existsSync(resolved)) {
        throw new Error(`Local path not found: ${resolved}`);
      }
      // Tree-hash the local directory
      return computeTreeHash(resolved);
    }

    if (source.type === "npm") {
      const pkg = source.packageName ?? source.original.replace(/^npm:/, "").replace(source.ref ? `@${source.ref}` : "", "");
      const spec = source.ref ? `${pkg}@${source.ref}` : pkg;
      const { stdout } = await execFileAsync("npm", ["view", spec, "version", "dist.integrity", "--json"], { timeout: 30000 });
      const metadata = JSON.parse(stdout) as { version?: string; dist?: { integrity?: string }; "dist.integrity"?: string };
      if (!metadata.version) throw new Error(`Could not resolve npm package ${spec}`);
      return formatNpmIdentity(metadata.version, metadata.dist?.integrity ?? metadata["dist.integrity"] ?? "unverified");
    }

    throw new Error(`Cannot resolve SHA for source type: ${source.type}`);
  }

  async fetch(source: PluginSource, pluginName: string): Promise<CachedPlugin> {
    const sha = source.resolvedSha || await this.resolveSha(source);
    const srcDir = this.sourceDir(source);
    const destDir = this.shaDir(srcDir, sha);

    // Already cached
    if (fs.existsSync(destDir)) {
      this.updateRef(srcDir, sha);
      return { source: source.original, name: pluginName, sha, root: destDir };
    }

    ensureDir(srcDir);

    if (source.type === "github" || source.type === "git" || source.type === "git-subdir") {
      return this.fetchGit(source, pluginName, sha, srcDir);
    }

    if (source.type === "local") {
      return this.fetchLocal(source, pluginName, sha, srcDir);
    }

    if (source.type === "npm") {
      return this.fetchNpm(source, pluginName, sha, srcDir);
    }

    throw new Error(`Cannot fetch source type: ${source.type}`);
  }

  private async fetchGit(
    source: PluginSource,
    pluginName: string,
    sha: string,
    srcDir: string
  ): Promise<CachedPlugin> {
    const remote = source.type === "github"
      ? `https://github.com/${source.original.replace(/^github\.com\//, "").split("@")[0]}.git`
      : source.original;
    const target = source.resolvedSha || source.ref || "HEAD";
    const tmpDir = fs.mkdtempSync(path.join(this.cacheRoot, TMP_PREFIX));
    try {
      await execFileAsync("git", ["init"], { cwd: tmpDir, timeout: 10000 });
      await execFileAsync("git", ["remote", "add", "origin", remote], { cwd: tmpDir, timeout: 10000 });
      await execFileAsync("git", ["fetch", "--depth", "1", "origin", target], {
        cwd: tmpDir,
        timeout: 60000,
      });
      await execFileAsync("git", ["checkout", "--detach", "FETCH_HEAD"], { cwd: tmpDir, timeout: 10000 });
      const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
        cwd: tmpDir,
        timeout: 10000,
      });
      const actualSha = stdout.trim();
      removeTree(path.join(tmpDir, ".git"));

      const finalDest = this.shaDir(srcDir, actualSha);
      if (fs.existsSync(finalDest)) {
        removeTree(tmpDir);
        this.updateRef(srcDir, actualSha);
        return { source: source.original, name: pluginName, sha: actualSha, root: finalDest };
      }

      if (source.type === "git-subdir") {
        if (!source.path) throw new Error("git-subdir source is missing a path");
        const subdir = path.resolve(tmpDir, source.path);
        if (!subdir.startsWith(path.resolve(tmpDir) + path.sep) || !fs.existsSync(subdir)) {
          throw new Error(`Plugin subdirectory not found: ${source.path}`);
        }
        try {
          fs.renameSync(subdir, finalDest);
        } catch (error) {
          if (!fs.existsSync(finalDest)) throw error;
        }
        removeTree(tmpDir);
      } else {
        try {
          fs.renameSync(tmpDir, finalDest);
        } catch (error) {
          if (!fs.existsSync(finalDest)) throw error;
          return { source: source.original, name: pluginName, sha: actualSha, root: finalDest };
        }
      }
      this.updateRef(srcDir, actualSha);
      return { source: source.original, name: pluginName, sha: actualSha, root: finalDest };
    } catch (e) {
      // Best-effort cleanup: a failed delete must not hide the real error.
      try { if (fs.existsSync(tmpDir)) removeTree(tmpDir); } catch { /* leave it for the OS */ }
      throw e;
    }
  }

  private async fetchLocal(
    source: PluginSource,
    pluginName: string,
    sha: string,
    srcDir: string
  ): Promise<CachedPlugin> {
    const resolved = path.resolve(source.original);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Local path not found: ${resolved}`);
    }
    const destDir = this.shaDir(srcDir, sha);
    // Copy into a temp directory first so a failed copy never looks like a
    // complete cache entry to the next fetch.
    const tmpDir = fs.mkdtempSync(path.join(this.cacheRoot, TMP_PREFIX));
    try {
      copyDirSync(resolved, tmpDir);
      try {
        fs.renameSync(tmpDir, destDir);
      } catch (error) {
        if (!fs.existsSync(destDir)) throw error;
        removeTree(tmpDir);
      }
      this.updateRef(srcDir, sha);
      return { source: source.original, name: pluginName, sha, root: destDir };
    } catch (e) {
      try { if (fs.existsSync(tmpDir)) removeTree(tmpDir); } catch { /* leave it for the OS */ }
      throw e;
    }
  }

  private async fetchNpm(
    source: PluginSource,
    pluginName: string,
    sha: string,
    srcDir: string
  ): Promise<CachedPlugin> {
    const pkg = source.packageName ?? source.original.replace(/^npm:/, "").replace(source.ref ? `@${source.ref}` : "", "");
    const resolved = sha.startsWith("npm-") ? parseNpmIdentity(sha) : null;
    if (sha.startsWith("npm-") && !resolved) throw new Error(`Invalid resolved npm package identity: ${sha}`);
    const spec = resolved ? `${pkg}@${resolved.version}` : source.ref ? `${pkg}@${source.ref}` : pkg;
    const tmpDir = fs.mkdtempSync(path.join(this.cacheRoot, TMP_PREFIX));
    try {
      const { stdout } = await execFileAsync("npm", ["pack", spec, "--ignore-scripts", "--json", "--pack-destination", tmpDir], { timeout: 120000 });
      const packed = JSON.parse(stdout) as Array<{ filename?: string; version?: string; integrity?: string }>;
      const filename = packed[0]?.filename;
      if (!filename) throw new Error(`npm did not produce an archive for ${spec}`);
      if (resolved && (packed[0]?.version !== resolved.version || (resolved.integrity !== "unverified" && packed[0]?.integrity !== resolved.integrity))) {
        throw new Error(`npm package ${spec} changed while it was being fetched`);
      }
      const archive = path.join(tmpDir, filename);
      const actualSha = sha;
      const finalDest = this.shaDir(srcDir, actualSha);
      if (!fs.existsSync(finalDest)) {
        // Extract into the pack temp directory, then move the finished tree
        // into place: a failed tar must not leave a partial cache hit.
        const extractDir = path.join(tmpDir, "extract");
        ensureDir(extractDir);
        await execFileAsync("tar", ["-xzf", archive, "--strip-components=1", "-C", extractDir], { timeout: 30000 });
        try {
          fs.renameSync(extractDir, finalDest);
        } catch (error) {
          if (!fs.existsSync(finalDest)) throw error;
        }
      }
      this.updateRef(srcDir, actualSha);
      return { source: source.original, name: pluginName, sha: actualSha, root: finalDest };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  private updateRef(srcDir: string, sha: string): void {
    const refs: Record<string, string> = {};
    if (fs.existsSync(this.refPath(srcDir))) {
      try {
        const existing = JSON.parse(fs.readFileSync(this.refPath(srcDir), "utf8"));
        Object.assign(refs, existing);
      } catch {
        // ignore
      }
    }
    refs.latest = sha;
    fs.writeFileSync(this.refPath(srcDir), JSON.stringify(refs, null, 2));
  }

  listCached(): CachedPlugin[] {
    const results: CachedPlugin[] = [];
    try {
      const sourceDirs = fs.readdirSync(this.cacheRoot);
      for (const dir of sourceDirs) {
        const srcDir = path.join(this.cacheRoot, dir);
        if (!fs.statSync(srcDir).isDirectory()) continue;
        const entries = fs.readdirSync(srcDir);
        for (const entry of entries) {
          if (entry === "ref.json") continue;
          const shaDir = path.join(srcDir, entry);
          if (!fs.statSync(shaDir).isDirectory()) continue;
          results.push({
            source: dir,
            name: entry,
            sha: entry,
            root: shaDir,
          });
        }
      }
    } catch {
      // ignore
    }
    return results;
  }

  remove(source: PluginSource, sha: string): void {
    const srcDir = this.sourceDir(source);
    const target = this.shaDir(srcDir, sha);
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  }

  removeAll(source: PluginSource): void {
    const srcDir = this.sourceDir(source);
    if (fs.existsSync(srcDir)) {
      fs.rmSync(srcDir, { recursive: true, force: true });
    }
  }
}

export function formatNpmIdentity(version: string, integrity: string): string {
  return `npm-${version}-${integrity}`;
}

export function parseNpmIdentity(identity: string): { version: string; integrity: string } | null {
  if (!identity.startsWith("npm-")) return null;
  const integrityStart = identity.lastIndexOf("-sha");
  const versionEnd = integrityStart > 4 ? integrityStart : identity.lastIndexOf("-unverified");
  const version = identity.slice(4, versionEnd);
  const integrity = integrityStart > 4 ? identity.slice(integrityStart + 1) : "unverified";
  if (!version || !integrity) return null;
  return { version, integrity };
}

function computeTreeHash(dir: string): string {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const hash = crypto.createHash("sha256");
  for (const entry of entries) {
    if (entry.name.startsWith(".git")) continue;
    if (entry.name === ".DS_Store") continue;
    if (entry.isDirectory()) {
      hash.update(entry.name);
      hash.update(computeTreeHash(path.join(dir, entry.name)));
    } else if (entry.isFile()) {
      hash.update(entry.name);
      hash.update(fs.readFileSync(path.join(dir, entry.name)));
    }
  }
  return hash.digest("hex");
}

function copyDirSync(src: string, dest: string): void {
  ensureDir(dest);
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".git")) continue;
    if (entry.name === ".DS_Store") continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}
