import { useEffect, useMemo, useState } from "react";
import { Check, Download, Github, Globe, Search, Sparkles } from "lucide-react";
import type { SkillsShBoard, SkillsShListing } from "@mcpx/core";
import { Badge, Button, EmptyState, InlineAlert, Input, List, ListRow, Select, SkeletonList, useToast } from "../../components/ui";
import { api } from "../../lib/api";
import { errorMessage } from "../../lib/errors";
import { plural } from "../../lib/format";
import { useMutation, useQuery } from "../../lib/query";
import { refreshAddons, useSkills } from "../../hooks/useAddons";

const BOARDS: Array<{ id: SkillsShBoard; label: string }> = [
  { id: "all-time", label: "Most installed" },
  { id: "trending", label: "Trending" },
  { id: "hot", label: "Hot" }
];
const PAGE = 100;

export function formatInstalls(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(count >= 10_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  return String(count);
}

/** Browse skills.sh and install a skill on request; nothing is downloaded until Install is pressed. */
export function SkillBrowserTab({ onOpenSkill }: { onOpenSkill: (id: string) => void }) {
  const [board, setBoard] = useState<SkillsShBoard>("all-time");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const skills = useSkills();

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim().length >= 2 ? query.trim() : ""), 350);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => setShown(PAGE), [board, search]);

  const listings = useQuery<SkillsShListing[]>(`skills-browse:${search ? `q:${search}` : board}`, () => api().skills.browse(board, search || undefined));
  const installed = useMemo(() => new Set((skills.data ?? []).map((skill) => skill.id)), [skills.data]);
  const items = listings.data ?? [];
  const visible = items.slice(0, shown);

  return (
    <div className="view-stack">
      <p className="text-muted">
        Skills from <a href="https://skills.sh" target="_blank" rel="noreferrer">skills.sh</a>, the open Agent Skills directory. A skill is downloaded only when you install it, then shared with every AI app mcpx manages.
      </p>
      <div className="toolbar">
        <Input
          label="Search skills"
          hideLabel
          type="search"
          placeholder="Search skills, like pdf or react"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          leading={<Search size={14} />}
        />
        <Select label="Leaderboard" hideLabel className="ui-field--narrow" value={board} disabled={Boolean(search)} onChange={(event) => setBoard(event.target.value as SkillsShBoard)}>
          {BOARDS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </Select>
      </div>

      {listings.error && !listings.data ? (
        <InlineAlert
          tone="danger"
          title="Couldn't load skills.sh"
          action={<Button size="sm" loading={listings.fetching} onClick={() => void listings.refetch()}>Try again</Button>}
        >
          {errorMessage(listings.error)}
        </InlineAlert>
      ) : listings.loading || (query.trim().length >= 2 && query.trim() !== search) ? (
        <SkeletonList rows={6} label="Loading skills" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          size="sm"
          title={search ? "No matching skills" : "No skills listed"}
          description={search ? "Try a different word." : "skills.sh returned an empty list."}
          actions={search ? <Button size="sm" onClick={() => setQuery("")}>Clear search</Button> : undefined}
        />
      ) : (
        <>
          <p className="visually-hidden" role="status">{plural(items.length, "skill")}</p>
          <List label="Skills on skills.sh">
            {visible.map((listing) => (
              <BrowserRow key={listing.id} listing={listing} installedAs={installedId(listing, installed)} onOpenSkill={onOpenSkill} />
            ))}
          </List>
          {items.length > shown && (
            <div className="toolbar toolbar--end">
              <Button onClick={() => setShown((count) => count + PAGE)}>Show more ({items.length - shown} left)</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function installedId(listing: SkillsShListing, installed: Set<string>): string | undefined {
  return [listing.skillId, listing.name].find((id) => installed.has(id));
}

function BrowserRow({ listing, installedAs, onOpenSkill }: { listing: SkillsShListing; installedAs?: string; onOpenSkill: (id: string) => void }) {
  const toast = useToast();
  const install = useMutation(async () => {
    const skill = await api().skills.install(listing.source, listing.skillId);
    await refreshAddons();
    toast.success(`Installed ${skill.id}`, "Your AI apps can use it now.");
  });
  const href = listing.kind === "github" ? `https://github.com/${listing.source}` : `https://${listing.source}`;

  return (
    <ListRow
      leading={listing.kind === "github" ? <Github size={16} aria-hidden /> : <Globe size={16} aria-hidden />}
      title={<><span className="mono">{listing.name}</span><Badge>{formatInstalls(listing.installs)} installs</Badge></>}
      subtitle={<a href={href} target="_blank" rel="noreferrer">{listing.source}</a>}
      trailing={installedAs ? (
        <Button size="sm" icon={Check} onClick={() => onOpenSkill(installedAs)}>Installed</Button>
      ) : (
        <Button size="sm" variant="primary" icon={Download} loading={install.pending} onClick={() => void install.run()}>Install</Button>
      )}
    >
      {install.error && <InlineAlert tone="danger" onDismiss={install.reset}>{install.error}</InlineAlert>}
    </ListRow>
  );
}
