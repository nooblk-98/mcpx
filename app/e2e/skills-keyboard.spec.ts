import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { goTo, withDashboard } from "./helpers";

test("navigates Skills by keyboard and guards a draft against tab and sidebar changes", async () => {
  test.setTimeout(60_000);
  await withDashboard(async ({ window, sandbox }) => {
    const originalMarkdown = "---\nname: fixture\ndescription: A test skill.\n---\nOriginal.\n";
    const skillDir = join(sandbox.env.MCPX_CONFIG_HOME!, "mcpx", "skills", "fixture");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), originalMarkdown);

    await goTo(window, "Skills");
    const skills = window.getByRole("tab", { name: /^Skills/ });
    const browse = window.getByRole("tab", { name: "Skill browser" });
    await expect(skills).toHaveAttribute("aria-selected", "true");
    await skills.focus();
    await window.keyboard.press("ArrowRight");
    await expect(browse).toBeFocused();
    await expect(skills).toHaveAttribute("aria-selected", "true");
    await window.keyboard.press("Tab");
    await expect(window.getByRole("tabpanel", { name: "Skills" })).toBeFocused();
    await window.keyboard.press("Shift+Tab");
    await expect(skills).toBeFocused();

    await window.keyboard.press("ArrowRight");
    await expect(browse).toBeFocused();
    await window.keyboard.press("Enter");
    await expect(browse).toHaveAttribute("aria-selected", "true");
    await expect(window.getByRole("tabpanel", { name: "Skill browser" })).toBeVisible();
    await expect(window.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toHaveCount(0);

    await skills.focus();
    await window.keyboard.press("ArrowLeft");
    await expect(browse).toBeFocused();
    await window.keyboard.press("ArrowLeft");
    await expect(skills).toBeFocused();
    await window.keyboard.press("Enter");
    await expect(skills).toHaveAttribute("aria-selected", "true");

    const editor = window.getByRole("textbox", { name: "Contents of fixture" });
    await expect(editor).toHaveValue(originalMarkdown);
    await editor.fill("Draft content.");
    await skills.focus();
    await window.keyboard.press("ArrowRight");
    await window.keyboard.press("Space");
    const confirmation = window.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    await expect(confirmation).toBeVisible();
    await expect(confirmation.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await window.keyboard.press("Enter");
    await expect(confirmation).toHaveCount(0);
    await expect(editor).toHaveValue("Draft content.");

    const nav = window.getByRole("navigation", { name: "Main" });
    await nav.getByRole("button", { name: "Add-ons" }).click();
    await expect(confirmation).toBeVisible();
    await expect(window.getByRole("heading", { name: "Skills", level: 1 })).toBeVisible();
    await confirmation.getByRole("button", { name: "Keep editing" }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(editor).toHaveValue("Draft content.");

    await nav.getByRole("button", { name: "Add-ons" }).click();
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", { name: "Discard" }).click();
    await expect(window.getByRole("heading", { name: "Add-ons", level: 1 })).toBeVisible();

    await goTo(window, "Skills");
    await expect(window.getByRole("textbox", { name: "Contents of fixture" })).toHaveValue(originalMarkdown);
  }, { config: { gateway: { autoStart: false } } });
});
