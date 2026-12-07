import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { setupTempEnv } from "./helpers.js";
import { parseSkillsShLeaderboard, parseSkillSiteSource, isPrivateAddress, assertSafeFetchUrl, fetchLimitedForTests } from "../src/core/skill-sites.js";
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

describe("skill site fetch policy (SSRF)", () => {
  const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const privateLookup = async () => [{ address: "10.1.2.3", family: 4 }];

  it("classifies loopback, private, link-local and reserved addresses", () => {
    for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "192.0.2.1", "198.18.0.1", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    expect(isPrivateAddress("2606:4700:4700::1111")).toBe(false);
  });

  it("requires HTTPS", async () => {
    await expect(assertSafeFetchUrl("http://example.com/", publicLookup)).rejects.toThrow(/HTTPS/);
  });

  it("rejects a host that resolves to a private address", async () => {
    await expect(assertSafeFetchUrl("https://internal.example/", privateLookup)).rejects.toThrow(/private or reserved/);
  });

  it("rejects loopback names before DNS", async () => {
    await expect(assertSafeFetchUrl("https://localhost/", publicLookup)).rejects.toThrow(/loopback/);
  });

  it("accepts a public HTTPS URL", async () => {
    await expect(assertSafeFetchUrl("https://example.com/index.json", publicLookup)).resolves.toBeInstanceOf(URL);
  });

  it("re-validates every redirect target instead of following it blindly", async () => {
    const originalFetch = globalThis.fetch;
    const requested: string[] = [];
    try {
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        requested.push(url);
        if (url === "https://example.com/index.json") {
          return new Response(null, { status: 302, headers: { location: "https://internal.example/secret" } });
        }
        return new Response("leak", { status: 200 });
      }) as typeof fetch;
      const lookup = async (host: string) => host === "internal.example"
        ? [{ address: "127.0.0.1", family: 4 }]
        : [{ address: "93.184.216.34", family: 4 }];
      await expect(fetchLimitedForTests("https://example.com/index.json", 1024, lookup)).rejects.toThrow(/private or reserved/);
      expect(requested).toEqual(["https://example.com/index.json"]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
