import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { SKILLS_KEY } from "../../src/renderer/hooks/useAddons";
import { invalidate } from "../../src/renderer/lib/query";
import { AddonsView } from "../../src/renderer/views/addons/AddonsView";
import { urlForHost } from "../../src/renderer/views/addons/LibraryTab";
import { installApi, renderWithProviders, type TestApi } from "./helpers";

let api: TestApi;

const clickup = { id: "clickup", name: "ClickUp", description: "Tasks", category: "Project management", url: "https://mcp.clickup.com/mcp", sources: ["mcpx"] };
const cloudflare = { id: "cloudflare", name: "Cloudflare", description: "Cloudflare API", category: "Cloud", url: "https://mcp.cloudflare.com/mcp", sources: ["mcpx"] };
const builtIn = { id: "mcpx", url: "https://example.test/catalog.json", name: "mcpx catalog", builtIn: true, enabled: true, serverCount: 2, origin: "live" };

describe("Add-ons: MCP library", () => {
  beforeEach(() => {
    api = installApi((mock) => mock.mcpLibrary.browse.mockResolvedValue({ entries: [clickup, cloudflare], sources: [builtIn] }));
  });

  it("opens on the library and drops the plugin tabs", async () => {
    renderWithProviders(<AddonsView />);
    expect(screen.getByRole("tab", { name: /Library/, selected: true })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Installed/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Discover/ })).not.toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "MCP library" });
    expect(within(list).getByText("ClickUp")).toBeInTheDocument();
    expect(within(list).getByText("Cloudflare")).toBeInTheDocument();
  });

  it("filters by search", async () => {
    renderWithProviders(<AddonsView />);
    await screen.findByRole("list", { name: "MCP library" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the library" }), { target: { value: "cloud" } });
    expect(screen.queryByText("ClickUp")).not.toBeInTheDocument();
    expect(screen.getByText("Cloudflare")).toBeInTheDocument();
  });

  it("installs a library server as a remote server", async () => {
    renderWithProviders(<AddonsView />);
    const list = await screen.findByRole("list", { name: "MCP library" });
    const row = within(list).getByText("ClickUp").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(api.servers.add).toHaveBeenCalledWith({ name: "clickup", spec: { transport: "http", url: "https://mcp.clickup.com/mcp" } }));
  });

  it("adds, toggles and lists library sources", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Sources/ }));
    const sources = await screen.findByRole("list", { name: "Library sources" });
    expect(within(sources).getByText("Built-in")).toBeInTheDocument();
    fireEvent.click(within(sources).getByRole("switch", { name: "Use mcpx catalog" }));
    await waitFor(() => expect(api.mcpLibrary.setSourceEnabled).toHaveBeenCalledWith("mcpx", false));
    fireEvent.change(screen.getByRole("textbox", { name: "Add a source" }), { target: { value: "https://team.test/catalog.json" } });
    fireEvent.click(screen.getByRole("button", { name: "Add source" }));
    await waitFor(() => expect(api.mcpLibrary.addSource).toHaveBeenCalledWith("https://team.test/catalog.json"));
  });
});

describe("Add-ons: skills", () => {
  const original = { id: "release-notes", content: "---\nname: release-notes\n---\nBody", source: "authored" };
  const installed = { id: "brainstorming", content: "Installed", source: "installed", readOnly: true };
  const copy = { ...original, id: "brainstorming-copy", content: "Editable copy" };

  beforeEach(() => {
    api = installApi((mock) => mock.skills.list.mockResolvedValue([original, installed]));
  });

  it("preserves a dirty draft on refresh and previews the latest stored version", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    expect(editor).toHaveValue(original.content);
    fireEvent.change(editor, { target: { value: "my draft" } });

    api.skills.list.mockResolvedValue([installed, { ...original, content: "updated elsewhere" }]);
    await act(() => invalidate(SKILLS_KEY));

    expect(editor).toHaveValue("my draft");
    expect(screen.getByText("Stored version changed")).toBeInTheDocument();
    fireEvent.click(screen.getByText("View stored version"));
    const stored = screen.getByRole("textbox", { name: "Stored contents of release-notes" });
    expect(stored).toHaveAttribute("readonly");
    expect(stored).toHaveValue("updated elsewhere");

    fireEvent.click(screen.getByRole("button", { name: "brainstorming" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(editor).toHaveValue("my draft");
    fireEvent.click(screen.getByRole("tab", { name: /Library/ }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    fireEvent.click(screen.getByRole("button", { name: "More actions for release-notes" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Discard changes" }));
    expect(editor).toHaveValue("updated elsewhere");
    expect(screen.queryByText("Stored version changed")).not.toBeInTheDocument();
    expect(api.skills.save).not.toHaveBeenCalled();
  });

  it("follows refreshed content when the editor is clean", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    expect(editor).toHaveValue(original.content);

    api.skills.list.mockResolvedValue([{ ...original, content: "updated elsewhere" }, installed]);
    await act(() => invalidate(SKILLS_KEY));

    expect(editor).toHaveValue("updated elsewhere");
    expect(screen.queryByText("Stored version changed")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(api.skills.save).not.toHaveBeenCalled();
  });

  it.each([
    { scenario: "new text", nextDraft: "draft B" },
    { scenario: "the original text", nextDraft: original.content }
  ])("keeps $scenario during Save A and marks it clean only when its own save is reflected", async ({ nextDraft }) => {
    const save = Promise.withResolvers<unknown>();
    api.skills.save.mockReturnValueOnce(save.promise);
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    fireEvent.change(editor, { target: { value: "draft A" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(api.skills.save).toHaveBeenCalledExactlyOnceWith("release-notes", "draft A");
    expect(editor).not.toHaveAttribute("readonly");
    fireEvent.change(editor, { target: { value: nextDraft } });
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    fireEvent.keyDown(editor, { key: "s", metaKey: true });
    expect(api.skills.save).toHaveBeenCalledTimes(1);

    api.skills.list.mockResolvedValue([{ ...original, content: "updated during save" }, installed]);
    await act(() => invalidate(SKILLS_KEY));
    expect(editor).toHaveValue(nextDraft);
    expect(screen.getByText("Stored version changed")).toBeInTheDocument();

    const refresh = Promise.withResolvers<unknown>();
    const reads = api.skills.list.mock.calls.length;
    const persistedA = { ...original, content: "draft A" };
    api.skills.list.mockResolvedValue([persistedA, installed]).mockReturnValueOnce(refresh.promise);
    await act(async () => { save.resolve(undefined); });
    expect(api.skills.list).toHaveBeenCalledTimes(reads + 1);
    fireEvent.keyDown(editor, { key: "s", metaKey: true });
    expect(api.skills.save).toHaveBeenCalledTimes(1);
    await act(async () => { refresh.resolve([persistedA, installed]); });

    expect(editor).toHaveValue(nextDraft);
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
    expect(screen.queryByText("Stored version changed")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    const readsBeforeSaveB = api.skills.list.mock.calls.length;
    await act(async () => { fireEvent.keyDown(editor, { key: "s", metaKey: true }); });
    expect(api.skills.save).toHaveBeenCalledTimes(2);
    expect(api.skills.save).toHaveBeenLastCalledWith("release-notes", nextDraft);
    expect(api.skills.list).toHaveBeenCalledTimes(readsBeforeSaveB + 1);
    expect(editor).toHaveValue(nextDraft);
    expect(screen.getByText("Unsaved")).toBeInTheDocument();

    api.skills.list.mockResolvedValue([{ ...original, content: nextDraft }, installed]);
    await act(() => invalidate(SKILLS_KEY));
    expect(editor).toHaveValue(nextDraft);
    expect(screen.queryByText("Unsaved")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(api.skills.save).toHaveBeenCalledTimes(2);
  });

  it("keeps the new selection's draft when a save for the previous skill finishes", async () => {
    const second = { ...original, id: "deploy-checklist", content: "---\nname: deploy-checklist\n---\nOther body" };
    const save = Promise.withResolvers<unknown>();
    api.skills.save.mockReturnValueOnce(save.promise);
    api.skills.list.mockResolvedValue([original, second]);
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    fireEvent.change(editor, { target: { value: "draft A" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    fireEvent.click(screen.getByRole("button", { name: second.id }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    const nextEditor = screen.getByRole("textbox", { name: `Contents of ${second.id}` });
    fireEvent.change(nextEditor, { target: { value: "draft B" } });
    api.skills.list.mockResolvedValue([{ ...original, content: "draft A" }, second]);
    await act(async () => { save.resolve(undefined); });

    expect(nextEditor).toHaveAccessibleName(`Contents of ${second.id}`);
    expect(nextEditor).toHaveValue("draft B");
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
    expect(screen.queryByText("Stored version changed")).not.toBeInTheDocument();
    expect(api.skills.save).toHaveBeenCalledExactlyOnceWith("release-notes", "draft A");
  });

  it("keeps a draft when the post-save refetch fails, then clears it when storage catches up", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    fireEvent.change(editor, { target: { value: "submitted" } });
    api.skills.list.mockRejectedValueOnce(new Error("Couldn't refresh"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved release-notes")).toBeInTheDocument();
    expect(editor).toHaveValue("submitted");
    expect(screen.getByText("Unsaved")).toBeInTheDocument();

    api.skills.list.mockResolvedValue([{ ...original, content: "submitted" }, installed]);
    await act(() => invalidate(SKILLS_KEY));
    expect(editor).toHaveValue("submitted");
    expect(screen.queryByText("Unsaved")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(api.skills.save).toHaveBeenCalledExactlyOnceWith("release-notes", "submitted");
  });

  it("retains a removed skill's draft without recreating it or attaching it to another skill", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    fireEvent.change(editor, { target: { value: "my draft" } });

    api.skills.list.mockResolvedValue([]);
    await act(() => invalidate(SKILLS_KEY));
    expect(editor).toHaveValue("my draft");
    expect(editor).toHaveAttribute("readonly");
    expect(screen.getByText("Skill removed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });

    api.skills.list.mockResolvedValue([installed]);
    await act(() => invalidate(SKILLS_KEY));
    fireEvent.click(screen.getByRole("button", { name: "brainstorming" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(editor).toHaveValue("my draft");
    fireEvent.click(screen.getByRole("button", { name: "brainstorming" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("textbox", { name: "Contents of brainstorming" })).toHaveValue(installed.content);
    expect(api.skills.save).not.toHaveBeenCalled();
    expect(api.skills.delete).not.toHaveBeenCalled();
  });

  it("validates new skill names instead of silently doing nothing", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    fireEvent.click(await screen.findByRole("button", { name: "New skill" }));
    const dialog = await screen.findByRole("dialog", { name: "New skill" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "release notes" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText('A skill named "release-notes" already exists.')).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "bad_name!" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText(/lowercase letters and numbers/)).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "Deploy Checklist" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.skills.save).toHaveBeenCalledWith("deploy-checklist", expect.stringContaining("name: deploy-checklist")));
  });

  it("edits and saves a skill", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(editor, { target: { value: "updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.skills.save).toHaveBeenCalledWith("release-notes", "updated"));
  });

  it("shows read-only skills without a Save button and offers an editable copy", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    fireEvent.click(await screen.findByRole("button", { name: "brainstorming" }));
    expect(await screen.findByRole("textbox", { name: "Contents of brainstorming" })).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    api.skills.customize.mockResolvedValueOnce(copy);
    api.skills.list.mockResolvedValue([original, installed, copy]);
    fireEvent.click(screen.getByRole("button", { name: "Make editable copy" }));
    expect(await screen.findByRole("textbox", { name: `Contents of ${copy.id}` })).toHaveValue(copy.content);
    expect(api.skills.customize).toHaveBeenCalledExactlyOnceWith(installed.id);
  });

  it("keeps a newer selection and its draft when an editable copy finishes", async () => {
    const customize = Promise.withResolvers<typeof copy>();
    api.skills.customize.mockReturnValueOnce(customize.promise);
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    fireEvent.click(await screen.findByRole("button", { name: installed.id }));
    fireEvent.click(screen.getByRole("button", { name: "Make editable copy" }));
    expect(api.skills.customize).toHaveBeenCalledExactlyOnceWith(installed.id);

    fireEvent.click(screen.getByRole("button", { name: original.id }));
    const editor = screen.getByRole("textbox", { name: `Contents of ${original.id}` });
    fireEvent.change(editor, { target: { value: "my draft" } });
    api.skills.list.mockResolvedValue([original, installed, copy]);
    await act(async () => { customize.resolve(copy); });

    expect(screen.getByRole("textbox", { name: `Contents of ${original.id}` })).toHaveValue("my draft");
    expect(screen.getByRole("button", { name: copy.id })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.skills.save).not.toHaveBeenCalled();
  });

  it.each([
    ["Create", "Keep editing"],
    ["Create", "Discard"],
    ["Install", "Keep editing"],
    ["Install", "Discard"]
  ])("asks before switching after %s succeeds, then honors %s", async (operation, decision) => {
    const added = { ...original, id: "deploy-checklist", content: "New skill content" };
    api.skills.install.mockResolvedValueOnce(added);
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: `Contents of ${original.id}` });
    fireEvent.change(editor, { target: { value: "my draft" } });

    const creating = operation === "Create";
    fireEvent.click(screen.getByRole("button", { name: creating ? "New skill" : "Install…" }));
    const dialog = screen.getByRole("dialog", { name: creating ? "New skill" : "Install a skill" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: creating ? "Name" : "Source" }), {
      target: { value: creating ? added.id : "fixture/skills" }
    });
    api.skills.list.mockResolvedValue([original, installed, added]);
    fireEvent.click(within(dialog).getByRole("button", { name: operation }));
    const confirm = await screen.findByRole("alertdialog", { name: "Discard unsaved changes?" });
    expect(editor).toHaveValue("my draft");
    expect(dialog).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(within(confirm).getByRole("button", { name: decision })); });

    if (decision === "Keep editing") {
      expect(screen.getByRole("textbox", { name: `Contents of ${original.id}` })).toHaveValue("my draft");
      expect(screen.getByRole("button", { name: added.id })).toBeInTheDocument();
    } else {
      expect(screen.getByRole("textbox", { name: `Contents of ${added.id}` })).toHaveValue(added.content);
      expect(screen.queryByText("Unsaved")).not.toBeInTheDocument();
    }
    if (creating) {
      expect(api.skills.save).toHaveBeenCalledExactlyOnceWith(added.id, expect.stringContaining(`name: ${added.id}`));
      expect(api.skills.install).not.toHaveBeenCalled();
    } else {
      expect(api.skills.install).toHaveBeenCalledExactlyOnceWith("fixture/skills", undefined);
      expect(api.skills.save).not.toHaveBeenCalled();
    }
  });

  it.each(["Save", "Make editable copy"])("shows a late %s failure only for the initiating skill", async (operation) => {
    const saving = operation === "Save";
    const request = Promise.withResolvers<never>();
    const mutate = saving ? api.skills.save : api.skills.customize;
    mutate.mockReturnValueOnce(request.promise);
    const initiatingSkill = saving ? original : installed;
    const nextSkill = saving ? installed : original;
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    fireEvent.click(await screen.findByRole("button", { name: initiatingSkill.id }));
    if (saving) {
      fireEvent.change(screen.getByRole("textbox", { name: `Contents of ${initiatingSkill.id}` }), { target: { value: "my draft" } });
    }
    fireEvent.click(screen.getByRole("button", { name: operation }));
    fireEvent.click(screen.getByRole("button", { name: nextSkill.id }));
    if (saving) fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    const message = `${operation} failed for ${initiatingSkill.id}`;
    await act(async () => { request.reject(new Error(message)); });
    expect(screen.getByRole("textbox", { name: `Contents of ${nextSkill.id}` })).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: initiatingSkill.id }));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("asks before discarding unsaved edits", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Contents of release-notes" }), { target: { value: "draft" } });
    fireEvent.click(screen.getByRole("tab", { name: /Library/ }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("textbox", { name: "Contents of release-notes" })).toHaveValue("draft");
  });
});

describe("Add-ons: import / export", () => {
  it("previews an import and asks for missing values", async () => {
    api = installApi((mock) => {
      mock.share.import.mockImplementation(async (_dir: string, options?: { dryRun?: boolean }) => options?.dryRun
        ? { importedSkills: ["a"], importedPlugins: [], importedServers: ["linear"], missingInputs: ["LINEAR_API_KEY"] }
        : { importedSkills: ["a"], importedPlugins: [], importedServers: ["linear"], missingInputs: [] });
    });
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("button", { name: "Import / export environment" }));
    fireEvent.click(await screen.findByRole("button", { name: /Import from a folder/ }));
    const review = await screen.findByRole("dialog", { name: "Review import" });
    expect(within(review).getByText(/1 server, 1 skill/)).toBeInTheDocument();
    fireEvent.click(within(review).getByRole("button", { name: "Import" }));
    expect(await within(review).findByText("Required")).toBeInTheDocument();
    fireEvent.change(within(review).getByLabelText("LINEAR_API_KEY"), { target: { value: "lin_1" } });
    fireEvent.click(within(review).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(api.share.import).toHaveBeenLastCalledWith("/Users/ana/src/api", { locked: true, inputs: { LINEAR_API_KEY: "lin_1" } }));
    expect(await screen.findByText("Imported 1 server, 1 skill.")).toBeInTheDocument();
  });

  it("clears a failed preview when the dialog is closed and reopened", async () => {
    api = installApi((mock) => {
      mock.share.import.mockRejectedValueOnce(new Error("No environment file in this folder"));
    });
    renderWithProviders(<AddonsView />);
    const trigger = screen.getByRole("button", { name: "Import / export environment" });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /Import from a folder/ }));
    const failed = await screen.findByRole("dialog", { name: "Import or export your environment" });
    expect(await within(failed).findByText("No environment file in this folder")).toBeInTheDocument();
    expect(within(failed).getByRole("button", { name: /Import from a folder/ })).toBeEnabled();

    fireEvent.click(within(failed).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    const reopened = await screen.findByRole("dialog", { name: "Import or export your environment" });
    expect(within(reopened).getByRole("button", { name: /Export to a folder/ })).toBeEnabled();
    expect(within(reopened).queryByText("No environment file in this folder")).not.toBeInTheDocument();

    api.app.selectDirectory.mockResolvedValueOnce(null);
    fireEvent.click(within(reopened).getByRole("button", { name: /Import from a folder/ }));
    await waitFor(() => expect(api.app.selectDirectory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(reopened).getByRole("button", { name: /Import from a folder/ })).toBeEnabled());
    expect(screen.getByRole("dialog", { name: "Import or export your environment" })).toBeInTheDocument();
    expect(within(reopened).queryByText("No environment file in this folder")).not.toBeInTheDocument();
    expect(api.share.import).toHaveBeenCalledTimes(1);
    expect(api.share.import).toHaveBeenCalledWith("/Users/ana/src/api", { locked: true, dryRun: true });
    expect(api.share.export).not.toHaveBeenCalled();
  });
});

describe("Add-ons: skill browser and auto-update", () => {
  const pdf = { id: "anthropics/skills/pdf", source: "anthropics/skills", skillId: "pdf", name: "pdf", installs: 12_345, kind: "github" as const };
  const feishu = { id: "open.feishu.cn/lark-doc", source: "open.feishu.cn", skillId: "lark-doc", name: "lark-doc", installs: 900, kind: "site" as const };

  beforeEach(() => {
    api = installApi((mock) => {
      mock.skills.browse.mockResolvedValue([pdf, feishu]);
      mock.skills.list.mockResolvedValue([{ id: "lark-doc", content: "x", source: "installed", readOnly: true }]);
    });
  });

  it("lists skills.sh skills and installs one only when asked", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skill browser/ }));
    const list = await screen.findByRole("list", { name: "Skills on skills.sh" });
    expect(api.skills.browse).toHaveBeenCalledWith("all-time", undefined);
    expect(api.skills.install).not.toHaveBeenCalled();
    expect(within(list).getByText("12K installs")).toBeInTheDocument();
    const installedRow = within(list).getByText("lark-doc").closest("li") as HTMLElement;
    expect(within(installedRow).getByRole("button", { name: "Installed" })).toBeInTheDocument();
    const row = within(list).getByText("pdf").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(api.skills.install).toHaveBeenCalledWith("anthropics/skills", "pdf"));
  });

  it("searches skills.sh", async () => {
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skill browser/ }));
    await screen.findByRole("list", { name: "Skills on skills.sh" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search skills" }), { target: { value: "react" } });
    await waitFor(() => expect(api.skills.browse).toHaveBeenCalledWith("all-time", "react"));
  });

  it("turns auto-update off and checks for updates", async () => {
    api.skills.checkUpdates.mockResolvedValue({ results: [{ id: "lark-doc", status: "updated" }] });
    renderWithProviders(<AddonsView />);
    fireEvent.click(screen.getByRole("tab", { name: /^Skills/ }));
    const toggle = await screen.findByRole("switch", { name: "Auto-update installed skills" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    await waitFor(() => expect(api.skills.setAutoUpdate).toHaveBeenCalledWith(false));
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() => expect(api.skills.checkUpdates).toHaveBeenCalled());
    expect(await screen.findByText("Updated lark-doc")).toBeInTheDocument();
  });
});

describe("Add-ons: self-hosted library servers", () => {
  const n8n = { id: "n8n", name: "n8n", description: "Workflows", category: "Automation", url: "https://your-n8n.example.com/mcp-server/http", hostPrompt: "Your n8n address", sources: ["mcpx"] };

  it("builds the server URL from the person's address", () => {
    expect(urlForHost(n8n.url, "n8n.acme.com")).toBe("https://n8n.acme.com/mcp-server/http");
    expect(urlForHost(n8n.url, "http://192.168.1.5:5678/")).toBe("http://192.168.1.5:5678/mcp-server/http");
    expect(urlForHost(n8n.url, "https://acme.com/n8n/")).toBe("https://acme.com/n8n/mcp-server/http");
    expect(() => urlForHost(n8n.url, "  ")).toThrow();
  });

  it("asks for the address before installing", async () => {
    api = installApi((mock) => mock.mcpLibrary.browse.mockResolvedValue({ entries: [n8n], sources: [builtIn] }));
    renderWithProviders(<AddonsView />);
    const list = await screen.findByRole("list", { name: "MCP library" });
    fireEvent.click(within(list).getByRole("button", { name: "Install…" }));
    fireEvent.change(within(list).getByRole("textbox", { name: "Your n8n address" }), { target: { value: "n8n.acme.com" } });
    fireEvent.click(within(list).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.servers.add).toHaveBeenCalledWith({ name: "n8n", spec: { transport: "http", url: "https://n8n.acme.com/mcp-server/http" } }));
  });
});

describe("Add-ons: local command library servers", () => {
  const openmausbot = { id: "openmausbot", name: "OpenMausBot", description: "Bots", category: "Automation", command: "openmausbot", args: ["mcp"], sources: ["mcpx"] };

  it("installs the entry as a stdio server", async () => {
    api = installApi((mock) => mock.mcpLibrary.browse.mockResolvedValue({ entries: [openmausbot], sources: [builtIn] }));
    renderWithProviders(<AddonsView />);
    const list = await screen.findByRole("list", { name: "MCP library" });
    expect(within(list).getByText("Bots · openmausbot mcp")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(api.servers.add).toHaveBeenCalledWith({ name: "openmausbot", spec: { transport: "stdio", command: "openmausbot", args: ["mcp"] } }));
  });
});
