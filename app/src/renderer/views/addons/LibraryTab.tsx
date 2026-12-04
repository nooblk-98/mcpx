import { useMemo, useState } from "react";
import { Check, Globe, Plus, RotateCw, Search } from "lucide-react";
import type { McpLibraryEntry } from "../../../shared/mcp-library";
import { Badge, Button, EmptyState, InlineAlert, Input, List, ListRow, SkeletonList, useToast } from "../../components/ui";
import { api } from "../../lib/api";
import { errorMessage } from "../../lib/errors";
import { plural } from "../../lib/format";
import { useMutation } from "../../lib/query";
import { useNavigation } from "../../shell/navigation";
import { BrandIcon } from "../../components/BrandIcon";
import { refreshStatus, useServers } from "../../hooks/useServers";
import { reloadMcpLibrary, useMcpLibrary } from "../../hooks/useMcpLibrary";

function normalize(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

function uniqueName(base: string, existing: string[]): string {
  if (!existing.includes(base)) return base;
  let index = 2;
  while (existing.includes(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

export function LibraryTab({ onManageSources }: { onManageSources: () => void }) {
  const library = useMcpLibrary();
  const { servers } = useServers();
  const [query, setQuery] = useState("");
  const reload = useMutation(() => reloadMcpLibrary());

  const installed = useMemo(() => {
    const byUrl = new Map<string, string>();
    for (const server of servers) {
      if (server.spec?.transport === "http") byUrl.set(normalize(server.spec.url), server.name);
      else if (server.transport === "http") byUrl.set(normalize(server.target), server.name);
    }
    return byUrl;
  }, [servers]);
  const names = servers.map((server) => server.name);

  const entries = library.data?.entries ?? [];
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? entries.filter((entry) => [entry.name, entry.id, entry.description, entry.category, entry.url]
      .some((field) => field?.toLowerCase().includes(needle)))
    : entries;
  const failing = (library.data?.sources ?? []).filter((source) => source.enabled && source.error);

  return (
    <div className="view-stack">
      <p className="text-muted">
        Ready-to-use remote MCP servers from your library sources. Install one and every AI app mcpx manages can use it.
      </p>
      <div className="toolbar">
        <Input
          label="Search the library"
          hideLabel
          type="search"
          placeholder="Search servers, like ClickUp or Cloudflare"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          leading={<Search size={14} />}
        />
        <Button icon={RotateCw} loading={reload.pending || library.fetching} onClick={() => void reload.run()}>Refresh</Button>
        <Button onClick={onManageSources}>Manage sources</Button>
      </div>

      {failing.map((source) => (
        <InlineAlert key={source.id} tone="warning" title={`Couldn't refresh ${source.name}`}>
          {source.error}{source.origin === "bundled" ? " Showing the copy bundled with mcpx." : source.origin === "cache" ? " Showing the last loaded copy." : ""}
        </InlineAlert>
      ))}
      {reload.error && <InlineAlert tone="danger" onDismiss={reload.reset}>{reload.error}</InlineAlert>}

      {library.error && !library.data ? (
        <InlineAlert
          tone="danger"
          title="Couldn't load the library"
          action={<Button size="sm" loading={library.fetching} onClick={() => void library.refetch()}>Try again</Button>}
        >
          {errorMessage(library.error)}
        </InlineAlert>
      ) : library.loading ? (
        <SkeletonList rows={5} label="Loading the MCP library" />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={Globe}
          title="The library is empty"
          description="Turn on a source or add a catalog URL to see servers here."
          actions={<Button size="sm" onClick={onManageSources}>Manage sources</Button>}
        />
      ) : visible.length === 0 ? (
        <EmptyState size="sm" title="No matching servers" description="Try a different name or clear the search."
          actions={<Button size="sm" onClick={() => setQuery("")}>Clear search</Button>} />
      ) : (
        <>
          <p className="visually-hidden" role="status">{plural(visible.length, "server")}</p>
          <List label="MCP library">
            {visible.map((entry) => (
              <LibraryRow key={entry.url} entry={entry} installedAs={installed.get(normalize(entry.url))} names={names} />
            ))}
          </List>
        </>
      )}
    </div>
  );
}

function LibraryRow({ entry, installedAs, names }: { entry: McpLibraryEntry; installedAs?: string; names: string[] }) {
  const toast = useToast();
  const { openServer } = useNavigation();

  const install = useMutation(async () => {
    const name = uniqueName(entry.id, names);
    const result = await api().servers.add({ name, spec: { transport: "http", url: entry.url } });
    await refreshStatus();
    if (result.authRequired) {
      toast.success(`Added ${entry.name}`, "Sign in to finish connecting it.");
      openServer(name);
    } else {
      toast.success(`Added ${entry.name}`, "It's now available to your AI apps.");
    }
  });

  return (
    <ListRow
      leading={<BrandIcon name={entry.id} target={entry.url} fallback={Globe} />}
      title={<>{entry.name}{entry.category && <Badge>{entry.category}</Badge>}</>}
      subtitle={entry.description ? `${entry.description} · ${entry.url}` : entry.url}
      trailing={installedAs ? (
        <Button size="sm" icon={Check} onClick={() => openServer(installedAs)}>Added</Button>
      ) : (
        <Button size="sm" variant="primary" icon={Plus} loading={install.pending} onClick={() => void install.run()}>Install</Button>
      )}
    >
      {install.error && <InlineAlert tone="danger" onDismiss={install.reset}>{install.error}</InlineAlert>}
    </ListRow>
  );
}
