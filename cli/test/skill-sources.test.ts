import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { setupTempEnv } from "./helpers.js";
import { parseSkillsShLeaderboard, parseSkillSiteSource, isPrivateAddress, assertSafeFetchUrl, resolveSafeFetchUrl, createPinnedLookup, fetchLimitedForTests } from "../src/core/skill-sites.js";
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
    for (const ip of [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "192.0.2.1",
      "198.18.0.1",
      "224.0.0.1",
      "::1",
      "::",
      "fd00::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:c0a8:101",
      "::ffff:a00:1",
      "::ffff:ac10:1",
      "::ffff:169.254.169.254",
      "64:ff9b::127.0.0.1",
      "64:ff9b::7f00:1",
      "64:ff9b::c0a8:101",
      "2002:7f00:1::",
      "2002:c0a8:101::",
      "2002:a9fe:a9fe::",
      "::127.0.0.1",
      "::7f00:1",
      "::c0a8:101",
      "::169.254.169.254"
    ]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    expect(isPrivateAddress("2606:4700:4700::1111")).toBe(false);
    expect(isPrivateAddress("2001:4860:4860::8888")).toBe(false);
    expect(isPrivateAddress("::ffff:8.8.8.8")).toBe(false);
    expect(isPrivateAddress("::ffff:808:808")).toBe(false);
    expect(isPrivateAddress("64:ff9b::8.8.8.8")).toBe(false);
    expect(isPrivateAddress("64:ff9b::808:808")).toBe(false);
    expect(isPrivateAddress("2002:808:808::")).toBe(false);
    expect(isPrivateAddress("::8.8.8.8")).toBe(false);
    expect(isPrivateAddress("::808:808")).toBe(false);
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

  it("returns the validated addresses for connection pinning", async () => {
    const target = await resolveSafeFetchUrl("https://example.com/index.json", publicLookup);
    expect(target.addresses).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("re-validates every redirect target instead of following it blindly", async () => {
    const requested: string[] = [];
    const transport = async (target: { url: URL; addresses: Array<{ address: string; family: number }> }) => {
      requested.push(target.url.href);
      return {
        status: 302,
        headers: { location: "https://internal.example/secret" },
        body: (async function* () { /* no body */ })(),
        destroy: () => undefined
      };
    };
    const lookup = async (host: string) => host === "internal.example"
      ? [{ address: "127.0.0.1", family: 4 }]
      : [{ address: "93.184.216.34", family: 4 }];
    await expect(fetchLimitedForTests("https://example.com/index.json", 1024, lookup, transport)).rejects.toThrow(/private or reserved/);
    expect(requested).toEqual(["https://example.com/index.json"]);
  });

  it("pins the validated public address so a rebinding resolver cannot redirect the connection", async () => {
    let resolutionCalls = 0;
    const rebindingLookup = async () => {
      resolutionCalls += 1;
      // Validation sees a public address; a second lookup would return loopback.
      return resolutionCalls === 1
        ? [{ address: "93.184.216.34", family: 4 }]
        : [{ address: "127.0.0.1", family: 4 }];
    };
    const connected: string[] = [];
    const transport = async (target: { url: URL; addresses: Array<{ address: string; family: number }> }) => {
      // Mirror httpsTransport: the connection resolves through the pinned
      // addresses, never through DNS again.
      const pinned = createPinnedLookup(target.addresses);
      await new Promise<void>((resolve, reject) => {
        pinned(target.url.hostname, { all: true }, (error, addresses) => {
          if (error) {
            reject(error);
            return;
          }
          const list = Array.isArray(addresses) ? addresses : [];
          connected.push(...list.map((entry) => entry.address));
          resolve();
        });
      });
      return {
        status: 200,
        headers: {},
        body: (async function* () { yield Buffer.from("ok"); })(),
        destroy: () => undefined
      };
    };

    const result = await fetchLimitedForTests("https://evil.example/index.json", 1024, rebindingLookup, transport);
    expect(result.status).toBe(200);
    expect(result.body.toString()).toBe("ok");
    expect(connected).toEqual(["93.184.216.34"]);
    expect(resolutionCalls).toBe(1);
  });
});
