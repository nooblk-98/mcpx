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

const WHITE = /^(#fff|#ffff|#ffffff|#ffffffff|#fffffe|white|none|transparent|url\(.*\))$/i;

/** True when some part of the SVG paints a non-white colour on a white tile. */
function visibleOnWhite(svg) {
  const colours = [...svg.matchAll(/(?:fill|stroke|stop-color)\s*[=:]\s*"?([^";>\s]+)/gi)].map((m) => m[1]);
  if (colours.some((colour) => !WHITE.test(colour))) return true;
  // No explicit colour at all, or a shape without fill and no white root fill: paints black.
  const rootFill = /<svg[^>]*\sfill="([^"]+)"/i.exec(svg)?.[1];
  const unfilledShape = /<(path|rect|circle|polygon|ellipse)\b(?![^>]*\bfill=)[^>]*>/i.test(svg);
  return unfilledShape && (!rootFill || !WHITE.test(rootFill) || rootFill === "none") && !/<g[^>]*fill="(#fff|#ffffff|white)"/i.test(svg);
}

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
  // The app shows logos on a white tile, and thesvg's variant names are not
  // consistent (Vercel's default is white, Miro's "light" is white). Take the
  // first variant that is actually visible on white.
  let body = "";
  let status = 404;
  for (const variant of ["default", "light", "mono"]) {
    const response = await fetch(`https://thesvg.org/icons/${slug}/${variant}.svg`);
    status = response.status;
    const text = response.ok ? await response.text() : "";
    if (text.includes("<svg") && text.length <= MAX_BYTES && visibleOnWhite(text)) {
      body = text;
      break;
    }
  }
  if (!body) {
    missing.push(`${slug} (${status === 200 ? "no variant visible on white" : status})`);
    continue;
  }
  fs.writeFileSync(file, body);
  fetched += 1;
}

console.log(`Fetched ${fetched} icon(s) into ${path.relative(process.cwd(), outDir)}`);
if (missing.length > 0) console.log(`Not available: ${missing.join(", ")}`);
