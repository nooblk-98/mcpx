import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { setupTempEnv } from "./helpers.js";
import { getSkillPackagesRoot, getSkillStatePath } from "../src/core/paths.js";
import { getSkill, installSkillFromSource, pinSkill, rollbackSkill, setSkillInstallFailureForTests } from "../src/core/skills.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  setSkillInstallFailureForTests(null);
  while (cleanups.length) cleanups.pop()!();
});

function writeSkill(dir: string, body: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: review\ndescription: Review code\n---\n${body}\n`);
}

describe("skill install transaction", () => {
  it("restores the previous tree when copying the new one fails", async () => {
    const env = setupTempEnv("mcpx-skill-atomic-copy-");
    cleanups.push(env.restore);
    const source = path.join(env.root, "review");
    writeSkill(source, "version one");
    await installSkillFromSource(source);
    expect(getSkill("review")?.content).toContain("version one");

    writeSkill(source, "version two");
    setSkillInstallFailureForTests("copy");
    await expect(installSkillFromSource(source)).rejects.toThrow("Injected skill copy failure");

    expect(getSkill("review")?.content).toContain("version one");
    expect(fs.existsSync(path.join(getSkillPackagesRoot(), "review", "SKILL.md"))).toBe(true);
    const leftovers = fs.readdirSync(getSkillPackagesRoot()).filter((name) => name.includes(".staging-"));
    expect(leftovers).toEqual([]);
  });

  it("restores the previous tree when state cannot be persisted", async () => {
    const env = setupTempEnv("mcpx-skill-atomic-state-");
    cleanups.push(env.restore);
    const source = path.join(env.root, "review");
    writeSkill(source, "version one");
    await installSkillFromSource(source);

    writeSkill(source, "version two");
    setSkillInstallFailureForTests("state");
    await expect(installSkillFromSource(source)).rejects.toThrow("Injected skill state write failure");

    expect(getSkill("review")?.content).toContain("version one");
    expect(fs.existsSync(path.join(getSkillPackagesRoot(), "review", "SKILL.md"))).toBe(true);
  });

  it("swaps a valid update in and keeps the previous revision for rollback", async () => {
    const env = setupTempEnv("mcpx-skill-atomic-swap-");
    cleanups.push(env.restore);
    const source = path.join(env.root, "review");
    writeSkill(source, "version one");
    await installSkillFromSource(source);

    writeSkill(source, "version two");
    await installSkillFromSource(source);
    expect(getSkill("review")?.content).toContain("version two");

    const rolled = rollbackSkill("review");
    expect(rolled.content).toContain("version one");
  });
});

it("keeps the previous state file parseable when an atomic write fails", async () => {
  const env = setupTempEnv("mcpx-skill-state-atomic-");
  cleanups.push(env.restore);
  const source = path.join(env.root, "review");
  writeSkill(source, "version one");
  await installSkillFromSource(source);

  const statePath = getSkillStatePath();
  const before = fs.readFileSync(statePath, "utf8");
  const originalRename = fs.renameSync;
  (fs as unknown as { renameSync: typeof originalRename }).renameSync = () => {
    throw new Error("injected state rename failure");
  };
  try {
    expect(() => pinSkill("review")).toThrow("injected state rename failure");
  } finally {
    (fs as unknown as { renameSync: typeof originalRename }).renameSync = originalRename;
  }

  expect(JSON.parse(fs.readFileSync(statePath, "utf8"))).toEqual(JSON.parse(before));
  const leftovers = fs.readdirSync(path.dirname(statePath)).filter((name) => name.includes(".tmp-"));
  expect(leftovers).toEqual([]);
});
