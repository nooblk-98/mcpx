import { describe, expect, it } from "vitest";
import catalog from "../../../mcp-catalog/catalog.json";
import { brandIconFor } from "../../src/renderer/lib/brand-icons";

describe("brandIconFor", () => {
  it("bundles an icon for every catalog server that names one", () => {
    for (const server of catalog.servers as Array<{ id: string; url: string; icon?: string }>) {
      if (server.icon) expect(brandIconFor(server.id, server.url), server.id).toBeTruthy();
    }
  });

  it("matches catalog servers by URL even when renamed", () => {
    expect(brandIconFor("work-tracker", "https://mcp.clickup.com/mcp")).toBe(brandIconFor("clickup"));
  });

  it("matches hand-added servers by name, numbered copies and host", () => {
    expect(brandIconFor("trilium", "http://127.0.0.1:37840/mcp")).toBeTruthy();
    expect(brandIconFor("cloudflare-2")).toBe(brandIconFor("cloudflare"));
    expect(brandIconFor("my-repo", "https://api.github.com/mcp")).toBe(brandIconFor("github"));
  });

  it("returns nothing for unknown servers", () => {
    expect(brandIconFor("my-local-tool", "http://127.0.0.1:9000/mcp")).toBeUndefined();
  });
});
