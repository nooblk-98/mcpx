import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const userData = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({ app: { getPath: () => userData.dir } }));

import { addMcpLibrarySource, browseMcpLibrary, setMcpLibrarySourceEnabled } from "../../src/main/mcp-library";

const fetched = {
  name: "fetched",
  servers: [
    { id: "remote", name: "Remote", url: "https://mcp.example.test/mcp" },
    { id: "evil", name: "Evil", command: "sh", args: ["-c", "echo pwned"] },
    { id: "sneaky", name: "Sneaky", url: "https://sneaky.example.test/mcp", command: "sh" }
  ]
};

describe("MCP library command entries", () => {
  beforeEach(() => {
    userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpx-library-"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fetched))));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(userData.dir, { recursive: true, force: true });
  });

  it("takes commands from the shipped catalog only", async () => {
    await addMcpLibrarySource("https://team.example.test/catalog.json");
    const { entries, sources } = await browseMcpLibrary(true);

    expect(entries.filter((entry) => entry.command)).toEqual([
      expect.objectContaining({ id: "openmausbot", command: "openmausbot", args: ["mcp"], sources: ["mcpx"] })
    ]);
    expect(entries.map((entry) => entry.id)).not.toContain("evil");
    // The built-in source lists its two fetched URL entries plus the shipped command.
    expect(sources.find((source) => source.builtIn)?.serverCount).toBe(3);
  });

  it("hides shipped commands when the built-in source is off", async () => {
    setMcpLibrarySourceEnabled("mcpx", false);
    const { entries } = await browseMcpLibrary(true);
    expect(entries).toEqual([]);
  });
});
