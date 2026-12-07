import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { goTo, readConfig, withDashboard } from "./helpers";

async function openTab(window: Page, name: string) {
  await window.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
}

test("installs and customizes a complete standard Agent Skill without vendor formats", async () => {
  test.setTimeout(90_000);
  const source = mkdtempSync(join(tmpdir(), "mcpx-standard-skill-e2e-"));
  const skillRoot = join(source, "review");
  mkdirSync(join(skillRoot, "references"), { recursive: true });
  writeFileSync(join(skillRoot, "SKILL.md"), '---\nname: "review"\ndescription: >\n  Review code\n  when requested.\n---\nRead references/checklist.md.');
  writeFileSync(join(skillRoot, "references/checklist.md"), "Check correctness and tests.");
  try {
    await withDashboard(async ({ window, sandbox }) => {
      await goTo(window, "Add-ons");
      await openTab(window, "Skills");
      await window.getByRole("button", { name: "Install…" }).first().click();
      const dialog = window.getByRole("dialog", { name: "Install a skill" });
      await dialog.getByRole("textbox", { name: "Source" }).fill(skillRoot);
      await dialog.getByRole("button", { name: "Install" }).click();
      await expect(window.getByRole("button", { name: "Make editable copy" })).toBeVisible({ timeout: 20_000 });
      await window.getByRole("button", { name: "Make editable copy" }).click();
      await expect(window.getByRole("button", { name: "Make editable copy" })).toHaveCount(0);
      const authored = join(sandbox.env.MCPX_CONFIG_HOME!, "mcpx/skills/review");
      await expect.poll(() => readFileSync(join(authored, "references/checklist.md"), "utf8")).toBe("Check correctness and tests.");
      await expect(window.getByRole("textbox", { name: "Contents of review" })).toHaveValue(/name: ["']?review/);
    });
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("rejects invalid skill names inline", async () => {
  test.setTimeout(60_000);
  await withDashboard(async ({ window }) => {
    await goTo(window, "Add-ons");
    await openTab(window, "Skills");
    await window.getByRole("button", { name: "New skill" }).first().click();
    const dialog = window.getByRole("dialog", { name: "New skill" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Bad_Name!");
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog.getByRole("alert")).toContainText("lowercase letters and numbers");
  });
});

async function startCatalogServer(): Promise<{ server: https.Server; base: string }> {
  const key = readFileSync(join(__dirname, "fixtures", "localhost-key.pem"));
  const cert = readFileSync(join(__dirname, "fixtures", "localhost-cert.pem"));
  let base = "";
  const server = https.createServer({ key, cert }, (request, response) => {
    if (request.method === "GET" && request.url === "/catalog.json") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        name: "team-tools",
        servers: [{
          id: "team-tools",
          name: "Team Tools",
          description: "A test MCP server.",
          category: "Testing",
          url: `${base}/mcp`
        }]
      }));
      return;
    }
    if (request.method === "POST" && request.url === "/mcp") {
      request.resume();
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Catalog server did not bind to a port");
  base = `https://127.0.0.1:${address.port}`;
  return { server, base };
}

test("manages a custom MCP library source and installs its server end to end", async () => {
  test.setTimeout(120_000);
  const { server, base } = await startCatalogServer();
  try {
    await withDashboard(async ({ window, sandbox }) => {
      await goTo(window, "Add-ons");
      await openTab(window, "Sources");
      const sources = window.getByRole("list", { name: "Library sources" });
      await expect(sources.getByRole("listitem").filter({ hasText: "mcpx catalog" })).toBeVisible();
      await window.getByRole("textbox", { name: "Add a source" }).fill(`${base}/catalog.json`);
      await window.getByRole("button", { name: "Add source" }).click();
      const teamRow = sources.getByRole("listitem").filter({ hasText: "team-tools" });
      await expect(teamRow).toBeVisible({ timeout: 20_000 });

      await openTab(window, "Library");
      const library = window.getByRole("list", { name: "MCP library" });
      const teamServer = library.getByRole("listitem").filter({ hasText: "Team Tools" });
      await expect(teamServer).toBeVisible();
      await teamServer.getByRole("button", { name: "Install", exact: true }).click();
      await expect(teamServer.getByRole("button", { name: "Added" })).toBeVisible({ timeout: 30_000 });
      expect(readConfig(sandbox).servers["team-tools"]?.url).toBe(`${base}/mcp`);

      await openTab(window, "Sources");
      const enabled = window.getByRole("switch", { name: "Use team-tools" });
      await enabled.click();
      await expect(enabled).toHaveAttribute("aria-checked", "false");
      await openTab(window, "Library");
      await expect(library.getByText("Team Tools")).toHaveCount(0);
      await openTab(window, "Sources");
      await enabled.click();
      await expect(enabled).toHaveAttribute("aria-checked", "true");
      await openTab(window, "Library");
      await expect(library.getByText("Team Tools")).toBeVisible();

      await openTab(window, "Sources");
      await teamRow.getByRole("button", { name: /^More actions for/ }).click();
      await window.getByRole("menuitem", { name: "Remove" }).click();
      const confirmation = window.getByRole("alertdialog", { name: "Remove team-tools?" });
      await confirmation.getByRole("button", { name: "Remove" }).click();
      await expect(teamRow).toHaveCount(0);
      expect(readConfig(sandbox).servers["team-tools"]).toBeDefined();
    // The catalog server is local and self-signed; only this sandboxed app process skips verification.
    }, { env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" } });
  } finally {
    server.close();
  }
});
