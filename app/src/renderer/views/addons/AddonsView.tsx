import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { Button, Tabs } from "../../components/ui";
import { PageBody, PageHeader } from "../../shell/PageHeader";
import { useMcpLibrary } from "../../hooks/useMcpLibrary";
import { LibraryTab } from "./LibraryTab";
import { McpSourcesTab } from "./McpSourcesTab";
import { ShareDialog } from "./ShareDialog";
import "./Addons.css";

type AddonTab = "library" | "sources";

export function AddonsView({ focusInstalled = false }: { focusInstalled?: boolean }) {
  const [tab, setTab] = useState<AddonTab>("library");
  const [sharing, setSharing] = useState(false);
  const library = useMcpLibrary();

  return (
    <>
      <PageHeader
        title="Add-ons"
        description="Browse MCP servers to install, and manage them for every AI app mcpx manages."
        actions={<Button icon={ArrowLeftRight} onClick={() => setSharing(true)}>Import / export environment</Button>}
      />
      <PageBody>
        <Tabs<AddonTab>
          label="Add-ons"
          value={tab}
          autoFocusTab={focusInstalled ? "library" : undefined}
          onChange={setTab}
          items={[
            { id: "library", label: "Library", count: library.data?.entries.length },
            { id: "sources", label: "Sources", count: library.data?.sources.length }
          ]}
        >
          {tab === "library" && <LibraryTab onManageSources={() => setTab("sources")} />}
          {tab === "sources" && <McpSourcesTab />}
        </Tabs>
      </PageBody>
      {sharing && <ShareDialog open onClose={() => setSharing(false)} />}
    </>
  );
}
