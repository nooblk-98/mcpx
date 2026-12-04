import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { removeTree } from "../src/util/fs.js";

describe("removeTree", () => {
  it("removes trees containing read-only files (git pack files on Windows)", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpx-remove-tree-"));
    const pack = path.join(root, ".git", "objects", "pack");
    fs.mkdirSync(pack, { recursive: true });
    const file = path.join(pack, "pack-abc.pack");
    fs.writeFileSync(file, "data");
    fs.chmodSync(file, 0o444);

    removeTree(root);

    expect(fs.existsSync(root)).toBe(false);
  });

  it("ignores missing paths", () => {
    expect(() => removeTree(path.join(os.tmpdir(), "mcpx-remove-tree-missing"))).not.toThrow();
  });
});
