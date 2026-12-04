import { useState } from "react";
import { Library, Plus, Trash2 } from "lucide-react";
import type { McpLibrarySource } from "../../../shared/mcp-library";
import { Badge, Button, ConfirmDialog, EmptyState, InlineAlert, Input, List, ListRow, Menu, SkeletonList, StatusLabel, Switch, useToast } from "../../components/ui";
import type { Tone } from "../../components/ui/Badge";
import { api } from "../../lib/api";
import { errorMessage } from "../../lib/errors";
import { plural } from "../../lib/format";
import { useMutation } from "../../lib/query";
import { refreshMcpLibrary, useMcpLibrary } from "../../hooks/useMcpLibrary";

function sourceState(source: McpLibrarySource): { label: string; tone: Tone } {
  if (!source.enabled) return { label: "Off", tone: "neutral" };
  if (source.error) return { label: source.origin ? "Offline copy" : "Error", tone: source.origin ? "warning" : "danger" };
  return { label: "Ready", tone: "success" };
}

export function McpSourcesTab() {
  const library = useMcpLibrary();
  const toast = useToast();
  const [input, setInput] = useState("");
  const [removing, setRemoving] = useState<McpLibrarySource | null>(null);

  const add = useMutation(async () => {
    const source = await api().mcpLibrary.addSource(input.trim());
    setInput("");
    await refreshMcpLibrary();
    toast.success(`Added ${source.name}`, source.serverCount !== undefined ? `${plural(source.serverCount, "server")} in this catalog.` : undefined);
  });

  const sources = library.data?.sources ?? [];

  return (
    <div className="view-stack">
      <p className="text-muted">Sources are catalogs of MCP servers. Servers from every enabled source appear in the Library.</p>
      <form className="toolbar" onSubmit={(event) => { event.preventDefault(); if (input.trim()) void add.run(); }}>
        <Input
          label="Add a source"
          hideLabel
          placeholder="Catalog URL, like https://example.com/catalog.json"
          value={input}
          onChange={(event) => { setInput(event.target.value); add.reset(); }}
          leading={<Plus size={14} />}
          error={add.error}
        />
        <Button type="submit" loading={add.pending} disabled={!input.trim()}>Add source</Button>
      </form>

      {library.error && !library.data ? (
        <InlineAlert tone="danger" title="Couldn't load sources"
          action={<Button size="sm" loading={library.fetching} onClick={() => void library.refetch()}>Try again</Button>}>
          {errorMessage(library.error)}
        </InlineAlert>
      ) : library.loading ? (
        <SkeletonList rows={2} label="Loading sources" />
      ) : sources.length === 0 ? (
        <EmptyState icon={Library} title="No sources" description="Add a catalog URL above." />
      ) : (
        <List label="Library sources">
          {sources.map((source) => <SourceRow key={source.id} source={source} onRemove={() => setRemoving(source)} />)}
        </List>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? "source"}?`}
        message="Its servers disappear from the Library. Servers you already installed stay."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await api().mcpLibrary.removeSource(removing.id);
          toast.success(`Removed ${removing.name}`);
          setRemoving(null);
          await refreshMcpLibrary();
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

function SourceRow({ source, onRemove }: { source: McpLibrarySource; onRemove: () => void }) {
  const state = sourceState(source);
  const toggle = useMutation(async (enabled: boolean) => {
    await api().mcpLibrary.setSourceEnabled(source.id, enabled);
    await refreshMcpLibrary();
  });

  return (
    <ListRow
      leading={<span className="row-icon"><Library size={15} strokeWidth={1.75} /></span>}
      title={<>{source.name}{source.builtIn && <Badge>Built-in</Badge>}</>}
      subtitle={`${source.url}${source.enabled && source.serverCount !== undefined ? ` · ${plural(source.serverCount, "server")}` : ""}`}
      meta={<StatusLabel tone={state.tone}>{state.label}</StatusLabel>}
      trailing={
        <>
          <Switch checked={source.enabled} busy={toggle.pending} size="sm" label={`Use ${source.name}`} onCheckedChange={(enabled) => void toggle.run(enabled)} />
          {!source.builtIn && (
            <Menu label={`More actions for ${source.name}`} size="sm" items={[{ label: "Remove", icon: Trash2, danger: true, onSelect: onRemove }]} />
          )}
        </>
      }
    >
      {toggle.error && <InlineAlert tone="danger" onDismiss={toggle.reset}>{toggle.error}</InlineAlert>}
      {!toggle.error && source.enabled && source.error && <p className="row-note row-note--danger">{source.error}</p>}
    </ListRow>
  );
}
