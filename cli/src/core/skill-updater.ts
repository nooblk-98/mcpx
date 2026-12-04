import fs from "node:fs";
import { ensureParentDir, getSkillUpdateLockPath, getSkillUpdateStatePath } from "./paths.js";
import { updateChangedSkills, type SkillUpdateCheck } from "./skills.js";

/**
 * Keeps installed skills in step with their sources (GitHub repos, websites).
 * On by default; turn it off with setSkillAutoUpdate(false). Pinned skills and
 * skills installed from a local folder are never touched.
 */

export const SKILL_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const INITIAL_DELAY_MS = 60_000;
const LOCK_STALE_MS = 30 * 60 * 1000;

export interface SkillAutoUpdateStatus {
  enabled: boolean;
  lastRunAt?: string;
  lastResults?: SkillUpdateCheck[];
}

function readState(): SkillAutoUpdateStatus {
  try {
    const raw = JSON.parse(fs.readFileSync(getSkillUpdateStatePath(), "utf8")) as Partial<SkillAutoUpdateStatus>;
    return {
      enabled: raw.enabled !== false,
      lastRunAt: typeof raw.lastRunAt === "string" ? raw.lastRunAt : undefined,
      lastResults: Array.isArray(raw.lastResults) ? raw.lastResults : undefined
    };
  } catch {
    return { enabled: true };
  }
}

function writeState(state: SkillAutoUpdateStatus): void {
  const target = getSkillUpdateStatePath();
  ensureParentDir(target);
  fs.writeFileSync(target, JSON.stringify(state, null, 2), { mode: 0o600 });
}

export function getSkillAutoUpdateStatus(): SkillAutoUpdateStatus {
  return readState();
}

export function setSkillAutoUpdate(enabled: boolean): SkillAutoUpdateStatus {
  const state = { ...readState(), enabled };
  writeState(state);
  return state;
}

function due(state: SkillAutoUpdateStatus, now = Date.now()): boolean {
  const last = state.lastRunAt;
  return !last || !Number.isFinite(Date.parse(last)) || now - Date.parse(last) >= SKILL_UPDATE_INTERVAL_MS;
}

function acquireLock(): boolean {
  const target = getSkillUpdateLockPath();
  ensureParentDir(target);
  try {
    fs.writeFileSync(target, `${process.pid}\n`, { flag: "wx", mode: 0o600 });
    return true;
  } catch {
    try {
      if (Date.now() - fs.statSync(target).mtimeMs > LOCK_STALE_MS) {
        fs.unlinkSync(target);
        return acquireLock();
      }
    } catch {
      return acquireLock();
    }
    return false;
  }
}

function releaseLock(): void {
  try { fs.unlinkSync(getSkillUpdateLockPath()); } catch { /* best effort */ }
}

/**
 * Checks every installed skill and updates the ones whose source changed.
 * `force` runs now even if auto-update is off or a run happened recently
 * (the "Check for updates" button).
 */
export async function runSkillAutoUpdate(options?: { force?: boolean }): Promise<{ results: SkillUpdateCheck[]; skipped?: boolean }> {
  const state = readState();
  if (!options?.force && (process.env.MCPX_NO_UPDATE === "1" || !state.enabled || !due(state))) return { results: [], skipped: true };
  if (!acquireLock()) return { results: [], skipped: true };
  try {
    const results = await updateChangedSkills();
    writeState({ ...readState(), lastRunAt: new Date().toISOString(), lastResults: results });
    // Background runs push updated skills out to every AI app; the manual
    // check (force) leaves that to its caller, which syncs once.
    if (!options?.force && results.some((result) => result.status === "updated")) {
      const { synchronizeClients } = await import("./sync.js");
      await synchronizeClients({}).catch(() => undefined);
    }
    return { results };
  } finally {
    releaseLock();
  }
}

export function startSkillAutoUpdater(): () => void {
  if (process.env.MCPX_NO_UPDATE === "1") return () => {};
  let stopped = false;
  const run = () => { if (!stopped) void import("./control.js").then(({ coordinate }) => coordinate(() => runSkillAutoUpdate())).catch(() => undefined); };
  const initial = setTimeout(run, INITIAL_DELAY_MS);
  initial.unref?.();
  // Check hourly; runSkillAutoUpdate itself only works once per interval.
  const interval = setInterval(run, 60 * 60 * 1000);
  interval.unref?.();
  return () => {
    stopped = true;
    clearTimeout(initial);
    clearInterval(interval);
  };
}
