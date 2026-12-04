import { afterEach, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { setupTempEnv } from "./helpers.js";
import { parseSkillsShLeaderboard, parseSkillSiteSource } from "../src/core/skill-sites.js";
import { installSkillFromSource, updateSkillIfChanged } from "../src/core/skills.js";
import { getSkillAutoUpdateStatus, runSkillAutoUpdate, setSkillAutoUpdate } from "../src/core/skill-updater.js";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

it("parses skills.sh leaderboard payloads, escaped or not, without duplicates", () => {
  const escaped = String.raw`[{\"source\":\"anthropics/skills\",\"skillId\":\"pdf\",\"name\":\"pdf\",\"installs\":1234},{\"source\":\"open.feishu.cn\",\"skillId\":\"lark-doc\",\"name\":\"lark-doc\",\"installs\":5}]`;
  const plain = `{"source":"anthropics/skills","skillId":"pdf","name":"pdf","installs":1234}`;
  expect(parseSkillsShLeaderboard(escaped + plain)).toEqual([
    { id: "anthropics/skills/pdf", source: "anthropics/skills", skillId: "pdf", name: "pdf", installs: 1234, kind: "github" },
    { id: "open.feishu.cn/lark-doc", source: "open.feishu.cn", skillId: "lark-doc", name: "lark-doc", installs: 5, kind: "site" }
  ]);
});

it("recognizes website skill sources and leaves GitHub and local sources alone", () => {
  expect(parseSkillSiteSource("open.feishu.cn")).toEqual({ origin: "https://open.feishu.cn/" });
  expect(parseSkillSiteSource("https://skills.sh/site/open.feishu.cn/lark-doc")).toEqual({ origin: "https://open.feishu.cn/" });
  expect(parseSkillSiteSource("https://example.com/")).toEqual({ origin: "https://example.com/" });
  expect(parseSkillSiteSource("anthropics/skills")).toBeUndefined();
  expect(parseSkillSiteSource("https://github.com/")).toBeUndefined();
  expect(parseSkillSiteSource("./skills/review")).toBeUndefined();
});

it("skips local and unknown skills when checking for updates", async () => {
  const env = setupTempEnv("mcpx-skill-update-"); cleanups.push(env.restore);
  const root = path.join(env.root, "review"); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "SKILL.md"), "---\nname: review\ndescription: Review code\n---\nBody");
  await installSkillFromSource(root);
  expect((await updateSkillIfChanged("review")).status).toBe("skipped");
  expect((await updateSkillIfChanged("missing")).status).not.toBe("updated");
});

it("stores the auto-update preference and honours it for background runs", async () => {
  const env = setupTempEnv("mcpx-skill-auto-"); cleanups.push(env.restore);
  expect(getSkillAutoUpdateStatus().enabled).toBe(true);
  expect(setSkillAutoUpdate(false).enabled).toBe(false);
  expect(getSkillAutoUpdateStatus().enabled).toBe(false);
  expect(await runSkillAutoUpdate()).toEqual({ results: [], skipped: true });
  const forced = await runSkillAutoUpdate({ force: true });
  expect(forced.skipped).toBeUndefined();
  expect(getSkillAutoUpdateStatus().lastRunAt).toBeString();
});
