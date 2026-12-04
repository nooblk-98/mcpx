import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { Button, ConfirmDialog, Tabs } from "../../components/ui";
import { PageBody, PageHeader } from "../../shell/PageHeader";
import { useSkills } from "../../hooks/useAddons";
import { useMcpLibrary } from "../../hooks/useMcpLibrary";
import { LibraryTab } from "./LibraryTab";
import { McpSourcesTab } from "./McpSourcesTab";
import { SkillsTab } from "./SkillsTab";
import { SkillBrowserTab } from "./SkillBrowserTab";
import { ShareDialog } from "./ShareDialog";
import "./Addons.css";

type AddonTab = "library" | "skills" | "browse" | "sources";

export function AddonsView({ focusInstalled = false }: { focusInstalled?: boolean }) {
  const [tab, setTab] = useState<AddonTab>("library");
  const [pendingTab, setPendingTab] = useState<AddonTab | null>(null);
  const [skillsDirty, setSkillsDirty] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [openSkillId, setOpenSkillId] = useState<string | null>(null);
  const library = useMcpLibrary();
  const skills = useSkills();

  function selectTab(next: AddonTab) {
    if (next === tab) return;
    if (tab === "skills" && skillsDirty) {
      setPendingTab(next);
      return;
    }
    setTab(next);
  }

  return (
    <>
      <PageHeader
        title="Add-ons"
        description="Browse MCP servers and skills to install, and manage them for every AI app mcpx manages."
        actions={<Button icon={ArrowLeftRight} onClick={() => setSharing(true)}>Import / export environment</Button>}
      />
      <PageBody>
        <Tabs<AddonTab>
          label="Add-ons"
          value={tab}
          autoFocusTab={focusInstalled ? "library" : undefined}
          onChange={selectTab}
          items={[
            { id: "library", label: "Library", count: library.data?.entries.length },
            { id: "skills", label: "Skills", count: skills.data?.length },
            { id: "browse", label: "Skill browser" },
            { id: "sources", label: "Sources", count: library.data?.sources.length }
          ]}
        >
          {tab === "library" && <LibraryTab onManageSources={() => setTab("sources")} />}
          {tab === "skills" && <SkillsTab onDirtyChange={setSkillsDirty} initialSkillId={openSkillId} />}
          {tab === "browse" && <SkillBrowserTab onOpenSkill={(id) => { setOpenSkillId(id); setTab("skills"); }} />}
          {tab === "sources" && <McpSourcesTab />}
        </Tabs>
      </PageBody>
      {sharing && <ShareDialog open onClose={() => setSharing(false)} />}
      <ConfirmDialog
        open={pendingTab !== null}
        title="Discard unsaved changes?"
        message="Your edits to this skill haven't been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => {
          setSkillsDirty(false);
          if (pendingTab) setTab(pendingTab);
          setPendingTab(null);
        }}
        onCancel={() => setPendingTab(null)}
      />
    </>
  );
}
