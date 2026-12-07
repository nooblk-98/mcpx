import { afterEach, describe, it, expect } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { compareVersions, shouldUseStagedCli, getUpdatePackageName, checkForUpdates, UPDATE_PACKAGE_ENV } from "../src/core/update.js";

describe("compareVersions", () => {
  it("returns 0 for equal versions", () => {
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.1.3", "0.1.3")).toBe(0);
  });

  it("returns 1 when first version is greater", () => {
    expect(compareVersions("2.0.0", "1.0.0")).toBe(1);
    expect(compareVersions("1.1.0", "1.0.0")).toBe(1);
    expect(compareVersions("1.0.1", "1.0.0")).toBe(1);
  });

  it("returns -1 when first version is less", () => {
    expect(compareVersions("1.0.0", "2.0.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.1.0")).toBe(-1);
    expect(compareVersions("1.0.0", "1.0.1")).toBe(-1);
  });

  it("handles versions with different segment counts", () => {
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0", "1.0")).toBe(0);
  });

  it("handles major version differences", () => {
    expect(compareVersions("10.0.0", "9.9.9")).toBe(1);
    expect(compareVersions("0.9.9", "1.0.0")).toBe(-1);
  });
});

describe("shouldUseStagedCli", () => {
  it("returns true when staged version is newer", () => {
    expect(shouldUseStagedCli("1.0.0", "0.9.9")).toBe(true);
    expect(shouldUseStagedCli("2.0.0", "1.0.0")).toBe(true);
  });

  it("returns false when versions are equal", () => {
    expect(shouldUseStagedCli("1.0.0", "1.0.0")).toBe(false);
  });

  it("returns false when staged version is older", () => {
    expect(shouldUseStagedCli("0.9.9", "1.0.0")).toBe(false);
    expect(shouldUseStagedCli("1.0.0", "2.0.0")).toBe(false);
  });
});

describe("fork-owned update source", () => {
  const original = process.env[UPDATE_PACKAGE_ENV];
  afterEach(() => {
    if (original === undefined) delete process.env[UPDATE_PACKAGE_ENV];
    else process.env[UPDATE_PACKAGE_ENV] = original;
  });

  it("is disabled by default and points at this fork's releases", async () => {
    delete process.env[UPDATE_PACKAGE_ENV];
    const status = await checkForUpdates();
    expect(status.disabled).toBe(true);
    expect(status.updateAvailable).toBe(false);
    expect(status.latestVersion).toBeNull();
    expect(status.notice).toContain("https://github.com/nooblk-98/mcpx/releases");
  });

  it("never accepts the upstream package name", () => {
    process.env[UPDATE_PACKAGE_ENV] = "@kwonye/mcpx";
    expect(getUpdatePackageName()).toBeNull();
  });

  it("accepts a fork-owned package only when explicitly configured", () => {
    process.env[UPDATE_PACKAGE_ENV] = "@nooblk-98/mcpx";
    expect(getUpdatePackageName()).toBe("@nooblk-98/mcpx");
  });

  it("has no upstream npm package reference in the update code", () => {
    const here = process.cwd();
    const source = fs.readFileSync(path.join(here, "src/core/update.ts"), "utf8") +
      fs.readFileSync(path.join(here, "src/core/update-manager.ts"), "utf8");
    expect(source).not.toContain("@kwonye/mcpx");
    expect(source).toContain(UPDATE_PACKAGE_ENV);
    expect(source).toContain("nooblk-98/mcpx");
  });
});
