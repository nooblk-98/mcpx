import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { APP_VERSION } from "../version.js";
import { getUpdatesDir, getStagedVersionPath, ensureDir } from "./paths.js";

export interface UpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  error?: string;
  /** Self-update is intentionally off unless a fork-owned package is configured. */
  disabled?: boolean;
  /** Human-readable explanation for `disabled`. */
  notice?: string;
}

/** This fork's repository. CLI/daemon self-update must never read another publisher. */
export const UPDATE_REPO = "nooblk-98/mcpx";
export const RELEASES_URL = `https://github.com/${UPDATE_REPO}/releases`;
export const UPDATE_PACKAGE_ENV = "MCPX_UPDATE_NPM_PACKAGE";

/**
 * npm package this fork may self-update from.
 *
 * The fork publishes desktop/CLI releases on GitHub, not npm, so staging is
 * disabled by default. An operator can opt in with MCPX_UPDATE_NPM_PACKAGE,
 * but only a fork-owned scope is accepted; the upstream package must never be
 * downloaded or executed by this fork.
 */
export function getUpdatePackageName(): string | null {
  const configured = process.env[UPDATE_PACKAGE_ENV]?.trim();
  if (!configured) return null;
  if (!configured.startsWith("@nooblk-98/") && !configured.startsWith("@nooblk98/")) return null;
  return configured;
}

export interface StagedUpdateInfo {
  version: string;
  cliPath: string;
  stagedAt: string;
}

export function compareVersions(a: string, b: string): number {
  const partsA = a.split(".").map(Number);
  const partsB = b.split(".").map(Number);

  for (let i = 0; i < 3; i += 1) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }

  return 0;
}

export async function checkForUpdates(): Promise<UpdateStatus> {
  const packageName = getUpdatePackageName();
  if (!packageName) {
    return {
      currentVersion: APP_VERSION,
      latestVersion: null,
      updateAvailable: false,
      disabled: true,
      notice: `CLI self-update is disabled in this fork so it never installs another publisher's package. Download releases from ${RELEASES_URL}.`
    };
  }

  try {
    const output = execFileSync("npm", ["view", packageName, "version"], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"]
    }).trim();

    const latestVersion = output;
    const updateAvailable = compareVersions(latestVersion, APP_VERSION) > 0;

    return {
      currentVersion: APP_VERSION,
      latestVersion,
      updateAvailable
    };
  } catch (error) {
    return {
      currentVersion: APP_VERSION,
      latestVersion: null,
      updateAvailable: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

export function getStagedUpdate(): StagedUpdateInfo | null {
  const stagedPath = getStagedVersionPath();
  if (!fs.existsSync(stagedPath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(stagedPath, "utf8");
    const info = JSON.parse(raw) as StagedUpdateInfo;

    if (!info.version || !info.cliPath) {
      return null;
    }

    const absoluteCliPath = path.isAbsolute(info.cliPath)
      ? info.cliPath
      : path.join(getUpdatesDir(), info.cliPath);

    if (!fs.existsSync(absoluteCliPath)) {
      return null;
    }

    return {
      ...info,
      cliPath: absoluteCliPath
    };
  } catch {
    return null;
  }
}

export function stageUpdate(version: string, cliPath: string): void {
  const updatesDir = getUpdatesDir();
  ensureDir(updatesDir);

  const stagedInfo: StagedUpdateInfo = {
    version,
    cliPath: path.isAbsolute(cliPath) ? path.relative(updatesDir, cliPath) : cliPath,
    stagedAt: new Date().toISOString()
  };

  fs.writeFileSync(getStagedVersionPath(), JSON.stringify(stagedInfo, null, 2), "utf8");
}

export function shouldUseStagedCli(stagedVersion: string, currentVersion: string): boolean {
  return compareVersions(stagedVersion, currentVersion) > 0;
}

export function clearStagedUpdate(): void {
  const stagedPath = getStagedVersionPath();
  if (fs.existsSync(stagedPath)) {
    fs.unlinkSync(stagedPath);
  }
}

export function getStagedCliPath(): string | null {
  const staged = getStagedUpdate();
  return staged?.cliPath ?? null;
}

export function removeOldVersions(keepCount = 2): void {
  const updatesDir = getUpdatesDir();
  if (!fs.existsSync(updatesDir)) {
    return;
  }

  const entries = fs.readdirSync(updatesDir, { withFileTypes: true });
  const versionDirs = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("v"))
    .map((entry) => entry.name)
    .sort((a, b) => compareVersions(b.slice(1), a.slice(1)));

  if (versionDirs.length <= keepCount) {
    return;
  }

  for (const oldVersion of versionDirs.slice(keepCount)) {
    const oldPath = path.join(updatesDir, oldVersion);
    try {
      fs.rmSync(oldPath, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failures
    }
  }
}
