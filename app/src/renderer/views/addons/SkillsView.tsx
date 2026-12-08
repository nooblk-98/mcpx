import { useEffect, useState } from "react";
import { useSkills } from "../../hooks/useAddons";
import { PageBody, PageHeader } from "../../shell/PageHeader";
import { useNavigation } from "../../shell/navigation";
import { ConfirmDialog, Tabs } from "../../components/ui";
import { SkillsTab } from "./SkillsTab";
import { SkillBrowserTab } from "./SkillBrowserTab";
import "./Addons.css";

type Tab = "skills" | "browse";

export function SkillsView() {
  const [tab, setTab] = useState<Tab>("skills");
  const [pending, setPending] = useState<Tab | null>(null);
  const [dirty, setDirty] = useState(false);
  const [openSkillId, setOpenSkillId] = useState<string | null>(null);
  const skills = useSkills();
  const { pendingRoute, setRouteDirty, confirmRouteChange, cancelRouteChange } = useNavigation();

  useEffect(() => {
    setRouteDirty(dirty);
    return () => setRouteDirty(false);
  }, [dirty, setRouteDirty]);

  const select = (next: Tab) => {
    if (next === tab) return;
    if (tab === "skills" && dirty) {
      setPending(next);
      return;
    }
    setTab(next);
  };

  const discard = () => {
    if (pendingRoute) {
      confirmRouteChange();
    } else if (pending) {
      setDirty(false);
      setTab(pending);
    }
    setPending(null);
  };

  const keepEditing = () => {
    setPending(null);
    cancelRouteChange();
  };

  return (
    <>
      <PageHeader
        title="Skills"
        description="Manage skills shared with every AI app mcpx manages."
      />
      <PageBody>
        <Tabs<Tab>
          label="Skills"
          value={tab}
          onChange={select}
          items={[
            { id: "skills", label: "Skills", count: skills.data?.length },
            { id: "browse", label: "Skill browser" },
          ]}
        >
          {tab === "skills" && <SkillsTab onDirtyChange={setDirty} initialSkillId={openSkillId} />}
          {tab === "browse" && (
            <SkillBrowserTab
              onOpenSkill={(id) => {
                setOpenSkillId(id);
                setTab("skills");
              }}
            />
          )}
        </Tabs>
      </PageBody>
      <ConfirmDialog
        open={pending !== null || pendingRoute !== null}
        title="Discard unsaved changes?"
        message="Your edits to this skill haven't been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={discard}
        onCancel={keepEditing}
      />
    </>
  );
}
