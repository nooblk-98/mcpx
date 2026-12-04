import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseAgentSkill } from "./agent-skills.js";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 120_000;
const MAX_NAME_PROBES = 60;

export interface SparseSkillCheckout {
  /** Folder holding the skill's SKILL.md. */
  root: string;
  /** Temp folder to remove when done. */
  temp: string;
}

async function git(cwd: string, args: string[], timeout = GIT_TIMEOUT_MS): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return stdout;
}

/**
 * Fetches just one skill's folder from a GitHub repo: a shallow, blob-less
 * fetch lists the tree, then a sparse checkout downloads only that folder.
 * Some skill repos are hundreds of MB (heygen-com/hyperframes is ~570 MB), so a
 * full clone is slow or times out. Returns undefined when the repo has no
 * folder for the skill; throws on git or network failures.
 */
export async function sparseCheckoutGithubSkill(repo: string, ref: string | undefined, skillName: string): Promise<SparseSkillCheckout | undefined> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mcpx-skill-git-"));
  try {
    await git(temp, ["init", "--quiet"]);
    await git(temp, ["remote", "add", "origin", `https://github.com/${repo}.git`]);
    await git(temp, ["fetch", "--quiet", "--depth", "1", "--filter=blob:none", "origin", ref ?? "HEAD"]);

    const skillFiles = (await git(temp, ["ls-tree", "-r", "--name-only", "FETCH_HEAD"]))
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line === "SKILL.md" || line.endsWith("/SKILL.md"))
      .filter((line) => !line.split("/").some((segment) => segment === "node_modules" || segment === ".git"));
    const dirOf = (file: string) => (file === "SKILL.md" ? "" : file.slice(0, -"/SKILL.md".length));

    // Prefer a folder named after the skill; otherwise read the declared names.
    let dir = skillFiles.map(dirOf).find((candidate) => path.posix.basename(candidate) === skillName);
    if (dir === undefined) {
      for (const file of skillFiles.slice(0, MAX_NAME_PROBES)) {
        try {
          const content = await git(temp, ["show", `FETCH_HEAD:${file}`]);
          if (parseAgentSkill(content).name === skillName) {
            dir = dirOf(file);
            break;
          }
        } catch {
          // unreadable or invalid SKILL.md
        }
      }
    }
    if (dir === undefined) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      return undefined;
    }

    await git(temp, ["sparse-checkout", "set", "--no-cone", dir ? `/${dir}/` : "/*"]);
    await git(temp, ["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
    // A skill at the repo root would otherwise carry the .git folder along.
    if (!dir) fs.rmSync(path.join(temp, ".git"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    const root = dir ? path.join(temp, ...dir.split("/")) : temp;
    if (!fs.existsSync(path.join(root, "SKILL.md"))) throw new Error(`Checkout of ${repo} did not produce ${dir}/SKILL.md`);
    return { root, temp };
  } catch (error) {
    try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ }
    throw error;
  }
}
