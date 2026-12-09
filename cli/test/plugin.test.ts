import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { PluginCache, formatNpmIdentity, parseNpmIdentity } from "../src/core/plugin-cache.js";
import { getPluginCacheRoot } from "../src/core/paths.js";
import { PluginDataManager } from "../src/core/plugin-data.js";
import { PluginLifecycle } from "../src/core/plugin-lifecycle.js";
import { PluginManager, resetPluginProjectOverride, setPluginProjectOverride } from "../src/core/plugin-manager.js";
import { parseSource } from "../src/core/plugin-source.js";
import { readManifest, discoverComponents, hasManifest } from "../src/core/plugin-parse.js";
import { syncPluginsToClient, prunePluginProjections, pruneAllPluginProjections } from "../src/core/plugin-projections.js";
import { loadConfig, saveConfig } from "../src/core/config.js";
import { mutateConfig } from "../src/core/config-store.js";
import { registerProject } from "../src/core/registry.js";
import { inspectPlugin } from "../src/core/plugin-manager.js";

function setupTempEnv(prefix: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const oldHome = process.env.HOME;
  // Client config paths come from APPDATA/LOCALAPPDATA/XDG_CONFIG_HOME, not HOME: isolate them too.
  const oldHostEnv = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  const oldConfigHome = process.env.MCPX_CONFIG_HOME;
  const oldDataHome = process.env.MCPX_DATA_HOME;
  const oldStateHome = process.env.MCPX_STATE_HOME;
  
  process.env.HOME = root;
  process.env.APPDATA = path.join(root, "AppData", "Roaming");
  process.env.LOCALAPPDATA = path.join(root, "AppData", "Local");
  delete process.env.XDG_CONFIG_HOME;
  process.env.MCPX_CONFIG_HOME = path.join(root, ".config");
  process.env.MCPX_DATA_HOME = path.join(root, ".local", "share");
  process.env.MCPX_STATE_HOME = path.join(root, ".local", "state");

  return {
    root,
    restore: () => {
      process.env.HOME = oldHome;
      for (const [key, value] of Object.entries(oldHostEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      process.env.MCPX_CONFIG_HOME = oldConfigHome;
      process.env.MCPX_DATA_HOME = oldDataHome;
      process.env.MCPX_STATE_HOME = oldStateHome;
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

function standardCollection(root: string, name = "review"): void {
  const directory = path.join(root, "skills", name);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "SKILL.md"), `---\nname: ${name}\ndescription: Review code\n---\nBody`);
}

describe("plugin source parsing", () => {
  it("parses github sources", () => {
    const s1 = parseSource("obra/superpowers");
    expect(s1.type).toBe("github");
    expect(s1.ref).toBeUndefined();

    const s2 = parseSource("obra/superpowers@main");
    expect(s2.type).toBe("github");
    expect(s2.ref).toBe("main");

    const s3 = parseSource("github.com/obra/superpowers@v1.0");
    expect(s3.type).toBe("github");
    expect(s3.ref).toBe("v1.0");
  });

  it("parses local paths", () => {
    const s1 = parseSource("/Users/test/plugin");
    expect(s1.type).toBe("local");

    const s2 = parseSource("./my-plugin");
    expect(s2.type).toBe("local");

    const s3 = parseSource("../other");
    expect(s3.type).toBe("local");

    expect(parseSource("C:\\Users\\test\\plugin").type).toBe("local");
    expect(parseSource("C:/Users/test/plugin").type).toBe("local");
    expect(parseSource("\\\\server\\share\\plugin").type).toBe("local");
  });

  it("parses npm sources", () => {
    const s = parseSource("npm:@scope/pkg@1.0.0");
    expect(s.type).toBe("npm");
    expect(s.packageName).toBe("@scope/pkg");
    expect(s.ref).toBe("1.0.0");
  });
});

describe("standard collection discovery", () => {
  it("reads distribution metadata without loading hooks, commands, or subagents", () => {
    const env = setupTempEnv("standard-collection-");
    try {
      for (const file of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json", "plugin.json", ".mcp.json", "hooks/hooks.json", "commands/run.md", "agents/reviewer.md"]) {
        fs.mkdirSync(path.dirname(path.join(env.root, file)), { recursive: true });
        fs.writeFileSync(path.join(env.root, file), "{}");
      }
      expect(hasManifest(env.root)).toBe(true);
      expect(readManifest(env.root)).not.toBeNull();
      expect(discoverComponents(env.root)).toEqual({ skills: [], hooks: [], commands: [], agents: [], mcpServers: [] });
    } finally { env.restore(); }
  });
  it("discovers complete standard skills without a vendor manifest", () => {
    const env = setupTempEnv("standard-discovery-");
    try {
      standardCollection(env.root, "review");
      expect(discoverComponents(env.root).skills[0].id).toBe("review");
    } finally { env.restore(); }
  });
});

describe("plugin cache", () => {
  let env: ReturnType<typeof setupTempEnv>;

  beforeEach(() => {
    env = setupTempEnv("mcpx-plugin-cache-test-");
  });

  afterEach(() => {
    env.restore();
  });

  it("caches and retrieves local plugins", async () => {
    // Create a local plugin directory
    const pluginRoot = path.join(env.root, "src-plugin");
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "test-plugin", version: "1.0.0" })
    );
    fs.writeFileSync(path.join(pluginRoot, "test.md"), "# Test");

    const cache = new PluginCache();
    const source = parseSource(pluginRoot);
    const sha = await cache.resolveSha(source);
    source.resolvedSha = sha;
    const cached = await cache.fetch(source, "test-plugin");

    expect(cached.root).toBeTruthy();
    expect(fs.existsSync(cached.root)).toBe(true);

    // Verify cache hit is idempotent
    const cached2 = await cache.fetch(source, "test-plugin");
    expect(cached2.root).toBe(cached.root);
  });

  it("reuses an npm cache entry keyed by its resolved integrity without invoking npm", async () => {
    const cache = new PluginCache();
    const source = parseSource("npm:fake@1.0.0");
    // Real npm integrity values contain "/" and "+", so the cache key must be
    // derived rather than using the identity as a path segment.
    const identity = "npm-1.0.0-sha512-abc+/def==";
    source.resolvedSha = identity;
    const cacheKey = `npm-${crypto.createHash("sha256").update(identity).digest("hex")}`;
    const destDir = path.join(getPluginCacheRoot(), "npm_fake", cacheKey);
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, "SKILL.md"), "---\nname: fake\ndescription: Fake\n---\nBody");

    // Any npm invocation now fails: a cache-key mismatch would fall through to
    // `npm pack` instead of reusing this unpacked entry.
    const oldPath = process.env.PATH;
    const oldWinPath = process.env.Path;
    const emptyPath = path.join(env.root, "empty-path");
    fs.mkdirSync(emptyPath, { recursive: true });
    process.env.PATH = emptyPath;
    process.env.Path = emptyPath;
    try {
      const cached = await cache.fetch(source, "fake");
      expect(cached.root).toBe(destDir);
      expect(cached.sha).toBe(identity);
      expect(fs.readFileSync(path.join(cached.root, "SKILL.md"), "utf8")).toContain("name: fake");
    } finally {
      if (oldPath === undefined) delete process.env.PATH;
      else process.env.PATH = oldPath;
      if (oldWinPath === undefined) delete process.env.Path;
      else process.env.Path = oldWinPath;
    }
  });

  it.each([
    { version: "1.0.0-beta.1", integrity: "sha512-fixture+/=" },
    { version: "1.0.0", integrity: undefined }
  ])("fetches npm packages with version $version and integrity $integrity", async ({ version, integrity }) => {
    const packageRoot = path.join(env.root, "package");
    fs.mkdirSync(packageRoot, { recursive: true });
    fs.writeFileSync(path.join(packageRoot, "SKILL.md"), "fixture skill");
    const archive = path.join(env.root, "fixture.tgz");
    execFileSync("tar", ["-czf", archive, "-C", packageRoot, "."]);

    const bin = path.join(env.root, "bin");
    fs.mkdirSync(bin);
    const npm = path.join(bin, "npm");
    fs.writeFileSync(npm, `#!/bin/sh
if [ "$1" = "view" ]; then
  printf '%s\\n' '${JSON.stringify({ version, dist: integrity ? { integrity } : {} })}'
else
  dest=""
  while [ "$#" -gt 0 ]; do
    if [ "$1" = "--pack-destination" ]; then shift; dest="$1"; fi
    shift
  done
  cp "$FIXTURE_TGZ" "$dest/fake.tgz"
  printf '%s\\n' '${JSON.stringify([{ filename: "fake.tgz", version, integrity }])}'
fi
`);
    fs.chmodSync(npm, 0o755);
    const oldPath = process.env.PATH;
    const oldPathAlt = process.env.Path;
    const oldArchive = process.env.FIXTURE_TGZ;
    process.env.PATH = `${bin}${path.delimiter}${oldPath ?? ""}`;
    process.env.Path = process.env.PATH;
    process.env.FIXTURE_TGZ = archive;
    try {
      const source = parseSource("npm:fixture-package");
      const result = await new PluginCache().fetch(source, "fixture");
      expect(fs.readFileSync(path.join(result.root, "SKILL.md"), "utf8")).toBe("fixture skill");
    } finally {
      if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
      if (oldPathAlt === undefined) delete process.env.Path; else process.env.Path = oldPathAlt;
      if (oldArchive === undefined) delete process.env.FIXTURE_TGZ; else process.env.FIXTURE_TGZ = oldArchive;
    }
  });

  it("does not leave a partial local cache entry behind when a copy fails", async () => {
    const pluginRoot = path.join(env.root, "atomic-local");
    fs.mkdirSync(pluginRoot, { recursive: true });
    for (const name of ["one.txt", "two.txt", "three.txt"]) {
      fs.writeFileSync(path.join(pluginRoot, name), name);
    }

    const cache = new PluginCache();
    const source = parseSource(pluginRoot);
    source.resolvedSha = await cache.resolveSha(source);

    const originalCopy = fs.copyFileSync;
    let copies = 0;
    const copy = spyOn(fs, "copyFileSync").mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      copies += 1;
      if (copies === 2) throw new Error("simulated copy failure");
      return originalCopy(from, to);
    }) as typeof fs.copyFileSync);
    try {
      await expect(cache.fetch(source, "atomic")).rejects.toThrow("simulated copy failure");
    } finally {
      copy.mockRestore();
    }

    expect(fs.readdirSync(getPluginCacheRoot()).filter((name) => name.startsWith("mcpx-acquire-"))).toEqual([]);
    const retried = await cache.fetch(source, "atomic");
    expect(fs.readdirSync(retried.root).sort()).toEqual(["one.txt", "three.txt", "two.txt"]);
    expect(fs.readFileSync(path.join(retried.root, "two.txt"), "utf8")).toBe("two.txt");
  });

  it("does not leave a partial npm cache entry behind when extraction fails", async () => {
    const fixture = path.join(env.root, "fixture");
    fs.mkdirSync(fixture);
    fs.writeFileSync(path.join(fixture, "one.txt"), "one");
    fs.writeFileSync(path.join(fixture, "two.txt"), "two");

    const bin = path.join(env.root, "bin");
    fs.mkdirSync(bin);
    const npmScript = path.join(bin, "npm");
    fs.writeFileSync(npmScript, `#!/bin/sh
dest=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--pack-destination" ]; then shift; dest="$1"; fi
  shift
done
: > "$dest/fake.tgz"
printf '%s\\n' '[{"filename":"fake.tgz","version":"1.0.0","integrity":"unverified"}]'
`);
    const tarScript = path.join(bin, "tar");
    fs.writeFileSync(tarScript, `#!/bin/sh
target=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-C" ]; then shift; target="$1"; fi
  shift
done
if [ -f "$FIXTURE_MARKER" ]; then
  cp "$FIXTURE_DIR/one.txt" "$target/one.txt"
  cp "$FIXTURE_DIR/two.txt" "$target/two.txt"
  exit 0
fi
: > "$FIXTURE_MARKER"
printf partial > "$target/partial.txt"
exit 1
`);
    fs.chmodSync(npmScript, 0o755);
    fs.chmodSync(tarScript, 0o755);

    const originalPath = process.env.PATH;
    const originalPathAlt = process.env.Path;
    const originalFixture = process.env.FIXTURE_DIR;
    const originalMarker = process.env.FIXTURE_MARKER;
    process.env.PATH = `${bin}${path.delimiter}${originalPath ?? ""}`;
    process.env.Path = process.env.PATH;
    process.env.FIXTURE_DIR = fixture;
    process.env.FIXTURE_MARKER = path.join(env.root, "tar-ran");
    try {
      const cache = new PluginCache();
      const source = parseSource("npm:atomic-npm");
      source.resolvedSha = "npm-1.0.0-unverified";
      await expect(cache.fetch(source, "atomic-npm")).rejects.toThrow();

      expect(fs.readdirSync(getPluginCacheRoot()).filter((name) => name.startsWith("mcpx-acquire-"))).toEqual([]);
      const retried = await cache.fetch(source, "atomic-npm");
      expect(fs.readdirSync(retried.root).sort()).toEqual(["one.txt", "two.txt"]);
      expect(fs.readFileSync(path.join(retried.root, "two.txt"), "utf8")).toBe("two");
    } finally {
      if (originalPath === undefined) delete process.env.PATH; else process.env.PATH = originalPath;
      if (originalPathAlt === undefined) delete process.env.Path; else process.env.Path = originalPathAlt;
      if (originalFixture === undefined) delete process.env.FIXTURE_DIR; else process.env.FIXTURE_DIR = originalFixture;
      if (originalMarker === undefined) delete process.env.FIXTURE_MARKER; else process.env.FIXTURE_MARKER = originalMarker;
    }
  });

  it("round-trips npm identities without changing the stored format", () => {
    const cases = [
      { version: "1.0.0", integrity: "sha512-abc+/def==" },
      { version: "1.0.0-beta.1", integrity: "sha512-fixture+/=" },
      { version: "2.0.0-rc.1", integrity: "unverified" }
    ];
    for (const { version, integrity } of cases) {
      const identity = formatNpmIdentity(version, integrity);
      expect(identity).toBe(`npm-${version}-${integrity}`);
      expect(parseNpmIdentity(identity)).toEqual({ version, integrity });
    }
    expect(parseNpmIdentity("sha512-not-npm")).toBeNull();
    expect(parseNpmIdentity("npm-")).toBeNull();
  });

  it("keeps a local cache directory short when the source path is long", async () => {
    const pluginRoot = path.join(env.root, "nested", "a".repeat(180), "plugin");
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "deep-plugin", version: "1.0.0" })
    );

    const cache = new PluginCache();
    const source = parseSource(pluginRoot);
    source.resolvedSha = await cache.resolveSha(source);
    const cached = await cache.fetch(source, "deep-plugin");
    const sourceDirName = path.basename(path.dirname(cached.root));
    const expected = `local_${crypto.createHash("sha256").update(path.resolve(pluginRoot)).digest("hex").slice(0, 32)}`;

    expect(sourceDirName).toBe(expected);
    expect(sourceDirName.length).toBeLessThan(40);
    expect(sourceDirName.includes("a".repeat(20))).toBe(false);
  });

  it("lists cached plugins", async () => {
    const cache = new PluginCache();
    const plugins = cache.listCached();
    expect(Array.isArray(plugins)).toBe(true);
  });
});

describe("plugin projections", () => {
  let env: ReturnType<typeof setupTempEnv>;

  beforeEach(() => {
    env = setupTempEnv("mcpx-plugin-projections-test-");
  });

  afterEach(() => {
    env.restore();
  });

  it("syncs plugins to Claude Code via @skills-dir", () => {
    // Create a plugin root with manifest and skills
    const pluginRoot = path.join(env.root, "test-plugin");
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "test-plugin", version: "1.0.0" })
    );
    fs.mkdirSync(path.join(pluginRoot, "skills", "my-skill"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, "skills", "my-skill", "SKILL.md"),
      "---\nname: my-skill\ndescription: A skill\n---\n# My Skill\n\nContent"
    );
    fs.writeFileSync(
      path.join(pluginRoot, ".mcp.json"),
      JSON.stringify({ mcpServers: { "srv": { command: "node" } } })
    );

    const result = syncPluginsToClient("claude", [{
      pluginId: "test-plugin@abc123",
      pluginName: "test-plugin",
      pluginRoot,
      components: { mcpServers: true, skills: true, hooks: false, agents: false, commands: false },
      approvals: { mcpServers: false },
      enabled: true,
      serverNames: ["test-plugin__srv"],
      skills: [{ id: "my-skill", type: "skills", path: path.join(pluginRoot, "skills", "my-skill", "SKILL.md") }],
      commands: [],
      agents: [],
      hooks: [],
    }]);

    expect(result.status).toBe("SYNCED");
    expect(result.projectedDirs.length).toBeGreaterThan(0);

    // Verify Claude skills dir was created
    const claudeSkillsDir = path.join(env.root, ".claude", "skills", "test-plugin", "my-skill");
    expect(fs.existsSync(claudeSkillsDir)).toBe(true);

    // .mcp.json should NOT be in the Claude projection (stripped)
    expect(fs.existsSync(path.join(claudeSkillsDir, ".mcp.json"))).toBe(false);

    // Ownership manifest should exist
    expect(fs.existsSync(path.join(env.root, ".claude", "skills", "mcpx-plugins.json"))).toBe(true);
  });

  it("reports unsupported components per client", () => {
    const result = syncPluginsToClient("claude-desktop", []);
    expect(result.unsupported).toContain("skills");

    const codexResult = syncPluginsToClient("codex", []);
    expect(codexResult.unsupported).toContain("hooks");

    const kiroResult = syncPluginsToClient("kiro", []);
    expect(kiroResult.unsupported).toContain("commands");
  });
});

describe("plugin data manager", () => {
  let env: ReturnType<typeof setupTempEnv>;

  beforeEach(() => {
    env = setupTempEnv("mcpx-plugin-data-test-");
  });

  afterEach(() => {
    env.restore();
  });

  it("saves and loads plugin data", async () => {
    const dataManager = new PluginDataManager();
    const pluginId = "test-plugin";

    await dataManager.saveData(pluginId, {
      id: pluginId,
      dependencies: { "node": "^18.0.0" },
      settings: { "enabled": true },
      logs: [],
      status: "healthy",
      installedAt: new Date().toISOString()
    });

    const data = await dataManager.loadData(pluginId);
    expect(data).not.toBeNull();
    expect(data?.id).toBe(pluginId);
    expect(data?.dependencies?.node).toBe("^18.0.0");
  });
});

describe("plugin manager basic", () => {
  let env: ReturnType<typeof setupTempEnv>;

  beforeEach(() => {
    env = setupTempEnv("mcpx-plugin-manager-test-");
  });

  afterEach(() => {
    env.restore();
  });

  it("lists plugins (empty)", async () => {
    const manager = new PluginManager();
    const plugins = await manager.listPlugins();
    expect(plugins).toEqual([]);
  });

  it("gets plugin status (not found)", async () => {
    const manager = new PluginManager();
    const plugin = await manager.getPluginStatus("non-existent-plugin");
    expect(plugin).toBeNull();
  });

  it("resets one project override to global settings without removing other overrides", async () => {
    const pluginRoot = path.join(env.root, "reset-plugin");
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "reset-plugin", version: "1.0.0" })
    );

    standardCollection(pluginRoot);
    const manager = new PluginManager();
    const plugin = await manager.installPlugin(pluginRoot);
    const firstProject = path.join(env.root, "first-project");
    const secondProject = path.join(env.root, "second-project");
    fs.mkdirSync(firstProject);
    fs.mkdirSync(secondProject);
    await mutateConfig((config) => {
      registerProject(config, firstProject, "first-project");
      registerProject(config, secondProject, "second-project");
    });
    await setPluginProjectOverride(plugin.id, firstProject, { enabled: false });
    await setPluginProjectOverride(plugin.id, secondProject, { enabled: false });

    await resetPluginProjectOverride(plugin.id, firstProject);

    let config = loadConfig(manager["configPath"]);
    expect(config.plugins?.[plugin.id]?.projectOverrides?.[firstProject]).toBeUndefined();
    expect(config.plugins?.[plugin.id]?.projectOverrides?.[secondProject]).toEqual({ enabled: false });

    await resetPluginProjectOverride(plugin.id, secondProject);

    config = loadConfig(manager["configPath"]);
    expect(config.plugins?.[plugin.id]?.projectOverrides).toBeUndefined();
  });

  it("rejects plugin install when server name collides with user-added server", async () => {
    // Create a local plugin with an MCP server
    const pluginRoot = path.join(env.root, "test-plugin");
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "demo", version: "1.0.0" })
    );
    fs.writeFileSync(
      path.join(pluginRoot, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          "tool": { command: "node", args: ["server.js"] }
        }
      })
    );

    // Pre-populate config with a user-added server that would collide with demo__tool
    const manager = new PluginManager();
    const config = loadConfig(manager["configPath"]);
    config.servers["demo__tool"] = {
      transport: "stdio",
      command: "some-user-command",
      args: ["arg1"]
    };
    saveConfig(config, manager["configPath"]);

    // Attempt to install the plugin
    let error: Error | null = null;
    try {
      await manager.installPlugin(pluginRoot);
    } catch (e) {
      error = e as Error;
    }

    expect(error).not.toBeNull();
    expect(error?.message).toContain(`Server name collision: "demo__tool" is already registered as a server`);

    // Verify config.servers still has the user's server and config.plugins does not have the plugin
    const finalConfig = loadConfig(manager["configPath"]);
    expect(finalConfig.servers["demo__tool"]).toBeDefined();
    expect(finalConfig.servers["demo__tool"]?.command).toBe("some-user-command");
    expect(Object.keys(finalConfig.plugins || {})).toHaveLength(0);
  });
});

describe("plugin manager concurrency", () => {
  let env: ReturnType<typeof setupTempEnv>;

  beforeEach(() => {
    env = setupTempEnv("mcpx-plugin-concurrency-test-");
  });

  afterEach(() => {
    env.restore();
  });

  function makeLocalPlugin(name: string, serverId: string): string {
    const pluginRoot = path.join(env.root, name);
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name, version: "1.0.0" })
    );
    fs.writeFileSync(
      path.join(pluginRoot, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          [serverId]: { command: "node", args: ["server.js"] }
        }
      })
    );
    standardCollection(pluginRoot, name);
    return pluginRoot;
  }

  it("survives two concurrent installs of different plugins without losing either config entry", async () => {
    const rootA = makeLocalPlugin("plugin-a", "tool-a");
    const rootB = makeLocalPlugin("plugin-b", "tool-b");

    const manager = new PluginManager();

    // Fire both installs concurrently (not sequentially) so their config
    // read-check-write windows actually overlap, the way a real CLI
    // invocation racing the desktop app would.
    const [pluginA, pluginB] = await Promise.all([
      manager.installPlugin(rootA),
      manager.installPlugin(rootB),
    ]);

    const finalConfig = loadConfig(manager["configPath"]);
    expect(Object.keys(finalConfig.plugins || {})).toHaveLength(2);
    expect(finalConfig.plugins?.[pluginA.id]).toBeDefined();
    expect(finalConfig.plugins?.[pluginB.id]).toBeDefined();
    expect(finalConfig.servers["plugin-a__tool-a"]).toBeDefined();
    expect(finalConfig.servers["plugin-b__tool-b"]).toBeDefined();
  });

  it("survives an install racing a setPluginProjectOverride for a different plugin", async () => {
    const rootA = makeLocalPlugin("plugin-c", "tool-c");
    const manager = new PluginManager();

    // Pre-install a second plugin plus a registered project so the override
    // call has something valid to mutate while the install below is in flight.
    const rootExisting = makeLocalPlugin("plugin-existing", "tool-existing");
    const existing = await manager.installPlugin(rootExisting);

    const projectPath = path.join(env.root, "my-project");
    fs.mkdirSync(projectPath, { recursive: true });
    await mutateConfig((config) => {
      registerProject(config, projectPath, "my-project");
    });

    await Promise.all([
      manager.installPlugin(rootA),
      setPluginProjectOverride(existing.id, projectPath, { enabled: false }),
    ]);

    const finalConfig = loadConfig(manager["configPath"]);
    expect(Object.keys(finalConfig.plugins || {})).toHaveLength(2);
    expect(finalConfig.servers["plugin-c__tool-c"]).toBeDefined();
    expect(finalConfig.plugins?.[existing.id]?.projectOverrides?.[projectPath]).toEqual({ enabled: false });
  });

  it("survives concurrent enable and disable on different plugins", async () => {
    const rootA = makeLocalPlugin("plugin-enable-test", "tool-enable");
    const rootB = makeLocalPlugin("plugin-disable-test", "tool-disable");

    const manager = new PluginManager();

    // Pre-install both plugins
    const pluginA = await manager.installPlugin(rootA);
    const pluginB = await manager.installPlugin(rootB);

    // Verify initial state
    let config = loadConfig(manager["configPath"]);
    expect(config.plugins?.[pluginA.id]?.enabled).toBe(true);
    expect(config.plugins?.[pluginB.id]?.enabled).toBe(true);

    // Race an enable on A and disable on B (both should succeed)
    await Promise.all([
      manager.disablePlugin(pluginA.id),
      manager.enablePlugin(pluginB.id),
    ]);

    // Verify final states are correct
    config = loadConfig(manager["configPath"]);
    expect(config.plugins?.[pluginA.id]?.enabled).toBe(false);
    expect(config.plugins?.[pluginB.id]?.enabled).toBe(true);
  });
});

describe("plugin cache hash", () => {
  let env: ReturnType<typeof setupTempEnv>;

  beforeEach(() => {
    env = setupTempEnv("mcpx-plugin-hash-test-");
  });

  afterEach(() => {
    env.restore();
  });

  it("computes non-empty hash for plugin with only .claude-plugin/plugin.json and .mcp.json", async () => {
    // Create a local plugin with ONLY dotfile entries
    const pluginRoot = path.join(env.root, "dotfile-only-plugin");
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "dotfile-plugin", version: "1.0.0" })
    );
    fs.writeFileSync(
      path.join(pluginRoot, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          "my-server": { command: "node", args: ["server.js"] }
        }
      })
    );

    standardCollection(pluginRoot);
    const info = await inspectPlugin(pluginRoot);

    // The empty SHA256 hash - this was the bug (hash of empty input)
    const emptyHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    // Verify the hash is NOT empty
    expect(info.sha).not.toBe(emptyHash);
    expect(info.sha).toBeTruthy();
    expect(info.sha).toHaveLength(64); // SHA256 is 64 hex chars
  });

  it("detects changes to .mcp.json in local plugins", async () => {
    // Create a local plugin with only dotfiles
    const pluginRoot = path.join(env.root, "change-detection-plugin");
    fs.mkdirSync(path.join(pluginRoot, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "change-plugin", version: "1.0.0" })
    );
    fs.writeFileSync(
      path.join(pluginRoot, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          "my-server": { command: "node", args: ["server.js"] }
        }
      })
    );

    // Get initial hash
    standardCollection(pluginRoot);
    const info1 = await inspectPlugin(pluginRoot);
    const sha1 = info1.sha;

    // Edit .mcp.json - change a server argument
    fs.writeFileSync(
      path.join(pluginRoot, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          "my-server": { command: "node", args: ["server.js", "--flag"] }
        }
      })
    );

    // Re-inspect and verify hash changed
    const info2 = await inspectPlugin(pluginRoot);
    const sha2 = info2.sha;

    expect(sha2).not.toBe(sha1);
  });
});
