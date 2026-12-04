#!/usr/bin/env node
// Downloads brand icons from thesvg.org (MIT) for every catalog server that
// names an `icon`, plus `extraIcons` used to match servers users add by hand.
// Icons are committed and bundled into the desktop app; it never loads them
// from the network at runtime.
//
//   node mcp-catalog/scripts/fetch-icons.mjs [--force]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = JSON.parse(fs.readFileSync(path.join(root, "catalog.json"), "utf8"));
const outDir = path.join(root, "icons");
const force = process.argv.includes("--force");
const MAX_BYTES = 64 * 1024;

const slugs = new Set([
  ...catalog.servers.map((server) => server.icon).filter(Boolean),
  ...(catalog.extraIcons ?? [])
]);

fs.mkdirSync(outDir, { recursive: true });
let fetched = 0;
const missing = [];
for (const slug of [...slugs].sort()) {
  if (!/^[a-z0-9-]+$/.test(slug)) {
    missing.push(`${slug} (invalid slug)`);
    continue;
  }
  const file = path.join(outDir, `${slug}.svg`);
  if (!force && fs.existsSync(file)) continue;
  const response = await fetch(`https://thesvg.org/icons/${slug}/default.svg`);
  const body = response.ok ? await response.text() : "";
  if (!response.ok || !body.includes("<svg") || body.length > MAX_BYTES) {
    missing.push(`${slug} (${response.status}${body.length > MAX_BYTES ? ", too large" : ""})`);
    continue;
  }
  fs.writeFileSync(file, body);
  fetched += 1;
}

console.log(`Fetched ${fetched} icon(s) into ${path.relative(process.cwd(), outDir)}`);
if (missing.length > 0) console.log(`Not available: ${missing.join(", ")}`);
