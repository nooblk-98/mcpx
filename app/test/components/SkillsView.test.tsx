import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { SKILLS_KEY } from "../../src/renderer/hooks/useAddons";
import { invalidate } from "../../src/renderer/lib/query";
import { useNavigation } from "../../src/renderer/shell/navigation";
import { Sidebar } from "../../src/renderer/shell/Sidebar";
import { SkillsView } from "../../src/renderer/views/addons/SkillsView";
import { installApi, renderWithProviders, type TestApi } from "./helpers";

let api: TestApi;

/** The real Dashboard only mounts SkillsView while the route is skills. */
function SkillsRoute() {
  const { route } = useNavigation();
  return (
    <>
      <Sidebar platform="darwin" />
      {route === "skills" ? <SkillsView /> : <h1>{route}</h1>}
    </>
  );
}

describe("Skills page: editor", () => {
  const original = { id: "release-notes", content: "---\nname: release-notes\n---\nBody", source: "authored" };
  const installed = { id: "brainstorming", content: "Installed", source: "installed", readOnly: true };
  const copy = { ...original, id: "brainstorming-copy", content: "Editable copy" };

  beforeEach(() => {
    api = installApi((mock) => mock.skills.list.mockResolvedValue([original, installed]));
  });

  it("preserves a dirty draft on refresh and previews the latest stored version", async () => {
    renderWithProviders(<SkillsView />);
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
    fireEvent.click(screen.getByRole("tab", { name: /Skill browser/ }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    fireEvent.click(screen.getByRole("button", { name: "More actions for release-notes" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Discard changes" }));
    expect(editor).toHaveValue("updated elsewhere");
    expect(screen.queryByText("Stored version changed")).not.toBeInTheDocument();
    expect(api.skills.save).not.toHaveBeenCalled();
  });

  it("follows refreshed content when the editor is clean", async () => {
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(editor, { target: { value: "updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.skills.save).toHaveBeenCalledWith("release-notes", "updated"));
  });

  it("shows read-only skills without a Save button and offers an editable copy", async () => {
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skills/ }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Contents of release-notes" }), { target: { value: "draft" } });
    fireEvent.click(screen.getByRole("tab", { name: /Skill browser/ }));
    expect(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("textbox", { name: "Contents of release-notes" })).toHaveValue("draft");
  });
});

describe("Skills page: skill browser and auto-update", () => {
  const pdf = { id: "anthropics/skills/pdf", source: "anthropics/skills", skillId: "pdf", name: "pdf", installs: 12_345, kind: "github" as const };
  const feishu = { id: "open.feishu.cn/lark-doc", source: "open.feishu.cn", skillId: "lark-doc", name: "lark-doc", installs: 900, kind: "site" as const };

  beforeEach(() => {
    api = installApi((mock) => {
      mock.skills.browse.mockResolvedValue([pdf, feishu]);
      mock.skills.list.mockResolvedValue([{ id: "lark-doc", content: "x", source: "installed", readOnly: true }]);
    });
  });

  it("lists skills.sh skills and installs one only when asked", async () => {
    renderWithProviders(<SkillsView />);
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
    renderWithProviders(<SkillsView />);
    fireEvent.click(screen.getByRole("tab", { name: /Skill browser/ }));
    await screen.findByRole("list", { name: "Skills on skills.sh" });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search skills" }), { target: { value: "react" } });
    await waitFor(() => expect(api.skills.browse).toHaveBeenCalledWith("all-time", "react"));
  });

  it("turns auto-update off and checks for updates", async () => {
    api.skills.checkUpdates.mockResolvedValue({ results: [{ id: "lark-doc", status: "updated" }] });
    renderWithProviders(<SkillsView />);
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


describe("Skills page: unsaved route guard", () => {
  const original = { id: "release-notes", content: "---\nname: release-notes\n---\nBody", source: "authored" };

  beforeEach(() => {
    api = installApi((mock) => mock.skills.list.mockResolvedValue([original]));
  });

  it("warns before a sidebar route change discards a draft, then honours Keep editing and Discard", async () => {
    renderWithProviders(<SkillsRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Skills" }));
    const editor = await screen.findByRole("textbox", { name: "Contents of release-notes" });
    fireEvent.change(editor, { target: { value: "my draft" } });

    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    const confirmation = screen.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    expect(screen.getByRole("heading", { name: "Skills", level: 1 })).toBeVisible();
    expect(editor).toHaveValue("my draft");
    fireEvent.click(within(confirmation).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(editor).toHaveValue("my draft");

    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Discard unsaved changes?" })).getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("heading", { name: "projects", level: 1 })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Contents of release-notes" })).not.toBeInTheDocument();
    expect(api.settings.update).toHaveBeenLastCalledWith({ activeTab: "projects" });
  });

  it("does not warn when leaving a clean page", async () => {
    renderWithProviders(<SkillsRoute />);
    fireEvent.click(screen.getByRole("button", { name: "Skills" }));
    await screen.findByRole("textbox", { name: "Contents of release-notes" });
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "projects", level: 1 })).toBeVisible();
  });

  it("restores the Skills route from the last saved tab", async () => {
    const defaults = await api.settings.get();
    api.settings.get.mockResolvedValue({ ...defaults, activeTab: "skills" });
    renderWithProviders(<SkillsRoute />);
    expect(await screen.findByRole("heading", { name: "Skills", level: 1 })).toBeVisible();
    expect(screen.getByRole("button", { name: "Skills" })).toHaveAttribute("aria-current", "page");
  });
});
