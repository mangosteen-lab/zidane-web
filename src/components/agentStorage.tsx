import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { visibleToAgent } from "../lib/scope";
import { Icon } from "./icons";
import { MenuItem, OverflowMenu } from "./controls";
import { useToast } from "./toast";
import { ArticleView, ConfigView, SkillView } from "./resourceView";
import {
  Badge, Banner, EmptyState, ErrorNotice, Field, SectionHeader, SkeletonList, Tabs, useConfirm,
} from "./ui";
import { exactTime, formatAgo, formatBytes, exactBytes } from "../lib/format";

type AgentTarget = { agent_id: string; name: string; online: boolean; capabilities?: Record<string, unknown> };
type Source = {
  scope: "agent" | "account" | "legacy" | "manual";
  id?: string;
  /** What the last sync made of an imported copy. Absent on everything else. */
  state?: "synced" | "modified" | "conflict";
};
type AgentSkill = { skill_id: string; name: string; size_bytes: number; source: Source; created_at: number; updated_at: number };
type AgentSkillDetail = Omit<AgentSkill, "size_bytes"> & { content: string };
type AgentSecretValue = { key: string; resolved: boolean };
type AgentConfig = { config_id: string; name: string; title: string; description: string; normal_keys: string[]; secret_values: AgentSecretValue[]; entry_count: number; sync: boolean; source_id: string | null; created_at: number; updated_at: number };
/**
 * The agent's own word for the entries is `normal_values`, both on the way out and on
 * the way in — `publicConfig` in `agent-data.mjs` names it, and so does the create/update
 * body. Reading it as `values` meant the editor opened an existing map with no entries at
 * all, and saving from there would have written that emptiness back.
 */
type AgentConfigDetail = Omit<AgentConfig, "keys" | "entry_count"> & { normal_values: Record<string, string> };
type Entry = { key: string; value: string };

/** Where a skill on the agent came from, in the words the sync uses. */
function SourceBadge({ source }: { source: Source }) {
  // An imported copy says more than where it came from: a sync is two-way now, so it
  // can be waiting to go up, or held because both sides moved. Those are the states
  // somebody has to act on, so they are what the badge shows.
  if (source.scope === "account" && source.state === "conflict") {
    return <Badge tone="danger" title="Edited here and changed in the account too. Neither version was discarded — publish to make this one the account’s, or delete the local copy to take the account’s.">Conflict</Badge>;
  }
  if (source.scope === "account" && source.state === "modified") {
    return <Badge tone="warn" title="Edited here since the last sync. The next sync hands the edit back to the account skill it came from.">Edited here</Badge>;
  }
  const label = source.scope === "account" ? "Imported"
    : source.scope === "legacy" ? "Migrated"
    : source.scope === "manual" ? "On disk" : "Agent";
  const title = source.scope === "account" ? "Imported from an account skill, and kept in step by a sync in both directions"
    : source.scope === "legacy" ? "Carried over from an older layout"
    : source.scope === "manual" ? "Placed in the skills directory by hand" : "Written on the agent itself";
  return <Badge tone={source.scope === "account" ? "info" : "neutral"} title={title}>{label}</Badge>;
}

/** Config maps record their origin as a flag rather than a scope. */
function SyncBadge({ sync }: { sync: boolean }) {
  return <Badge
    tone={sync ? "info" : "neutral"}
    title={sync ? "Imported from an account config map" : "Created on the agent itself"}
  >{sync ? "Synced" : "Agent"}</Badge>;
}

/** What the agent says its local storage can do, or 0 for one that says nothing. */
function storageVersion(agent: AgentTarget) {
  const capability = agent.capabilities?.agent_storage;
  if (!capability || typeof capability !== "object") return 0;
  return Number((capability as {version?: unknown}).version) || 0;
}

/**
 * Whether this agent can hold account resources at all.
 *
 * Version 2 is the first to store secrets as key/value maps and accept account syncs.
 * Exported because the fleet list offers the same sync and has to grey out the same
 * agents — one rule, in one place.
 */
export function storageSupported(agent: AgentTarget) {
  return storageVersion(agent) >= 2;
}

/**
 * Whether this agent can hold connectors, which is a later thing than storage itself.
 *
 * Every connector route refuses an older agent (`CONNECTOR_VERSION` in the backend), so
 * gating the tab on `storageSupported` let an agent on 2–6 look ready and then fail
 * every read with the generic storage message — including each press of Refresh. One
 * rule, in one place, for the same reason as above.
 */
export const CONNECTOR_STORAGE_VERSION = 7;

export function connectorsSupported(agent: AgentTarget) {
  return storageVersion(agent) >= CONNECTOR_STORAGE_VERSION;
}

function StorageNotice({ agent }: { agent: AgentTarget }) {
  if (!agent.online) return <Banner tone="warn">The agent must be online to read or change its local data.</Banner>;
  return storageSupported(agent) ? null : <Banner tone="warn">Update and reconnect this agent to manage its local skills and config maps.</Banner>;
}

type SyncCounts = { created?: number; updated?: number; removed?: number };
type SyncResult = { skills?: SyncCounts; configs?: SyncCounts; knowledge?: {count?: number}; connectors?: SyncCounts };

/**
 * Pull everything this agent may see from the account, and say what moved.
 *
 * Shared with the fleet list so both places run the same request and report it in the
 * same words — a sync started from a row and one started from the agent's own page are
 * the same operation, and should not read like two.
 *
 * Connectors are reported only when the agent answered about them: an agent too old to
 * hold one says nothing, and "Connectors: 0 added" would read as a sync that ran and
 * found nothing rather than one that was never asked.
 */
export async function syncFromAccount(agentId: string): Promise<string> {
  const result = await api.post<SyncResult>(`/agents/${agentId}/account-sync`);
  const describe = (part?: SyncCounts) =>
    `${part?.created ?? 0} added, ${part?.updated ?? 0} updated, ${part?.removed ?? 0} removed`;
  return `Skills: ${describe(result.skills)}. Config maps: ${describe(result.configs)}. `
    + (result.connectors ? `Connectors: ${describe(result.connectors)}. ` : "")
    + `Knowledge: ${result.knowledge?.count ?? 0} held.`;
}
type AccountArticle = { knowledge_id: string; parent_id: string | null; name: string; description: string; tags: string[]; visibility: string; agent_ids: string[] };
type AccountArticleDetail = AccountArticle & { content: string; assets: string[] };

export const SYNC_HELP =
  "Brings across every skill, config map, connector, and knowledge article this agent "
  + "may see, refreshes the copies it already has, and deletes the ones it may no longer "
  + "see. Anything created on the agent itself is left alone.";

function AgentSkillsSection({ agent, reload, onCount }: { agent: AgentTarget; reload: number; onCount: (count: number) => void }) {
  const [items, setItems] = useState<AgentSkill[]>([]);
  const [editing, setEditing] = useState<AgentSkillDetail | "new" | null>(null);
  const [viewing, setViewing] = useState<AgentSkillDetail | null>(null);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [publishing, setPublishing] = useState("");
  const toast = useToast();
  const confirm = useConfirm(setError);
  const available = agent.online && storageSupported(agent);

  async function load() {
    try {
      setError(null);
      const next = available ? (await api.get<{items: AgentSkill[]}>(`/agents/${agent.agent_id}/skills`)).items : [];
      setItems(next); onCount(next.length);
    } catch (exception) { setError(exception); }
    finally { setLoaded(true); }
  }
  useEffect(() => { setEditing(null); setViewing(null); void load(); }, [agent.agent_id, available, reload]);

  /** Read one, without opening the form that changes it. */
  async function open(item: AgentSkill) {
    try {
      setError(null);
      setViewing(await api.get<AgentSkillDetail>(`/agents/${agent.agent_id}/skills/${item.skill_id}`));
    } catch (exception) { setError(exception); }
  }

  async function begin(item?: AgentSkill) {
    if (!item) {
      setEditing("new");
      setName("");
      setContent("---\nname: new-skill\ndescription: Describe when this skill should be used.\n---\n\n# New skill\n\nAdd the skill instructions here.\n");
      return;
    }
    try {
      setError(null);
      const detail = await api.get<AgentSkillDetail>(`/agents/${agent.agent_id}/skills/${item.skill_id}`);
      setEditing(detail);
      setName(detail.name);
      setContent(detail.content);
    } catch (exception) { setError(exception); }
  }
  async function save() {
    try {
      setError(null);
      const body = { name: name.trim(), content };
      if (editing && editing !== "new") await api.put(`/agents/${agent.agent_id}/skills/${editing.skill_id}`, body);
      else await api.post(`/agents/${agent.agent_id}/skills`, body);
      setEditing(null); await load();
      toast("Skill saved on the agent");
    } catch (exception) { setError(exception); }
  }
  /**
   * Copy a skill the agent wrote up to the account, or push its edits back.
   *
   * Which of the two it is follows from the id the skill carries, so the control says
   * the same thing either way and the answer comes back with what happened. A new
   * account skill is shared with this agent alone until it is widened in Resources.
   */
  function publish(item: AgentSkill) {
    const returning = item.source.scope === "account";
    confirm.ask({
      title: returning ? "Push this version to the account?" : "Copy this skill to the account?",
      name: item.name,
      confirm: returning ? "Push to account" : "Copy to account",
      tone: "primary",
      blurb: returning
        ? "It came from the account. Every agent that imported it gets this version on its next sync."
        : `It starts out shared with ${agent.name} only. Widen it in Resources to reach other agents.`,
      run: async () => {
        setPublishing(item.skill_id);
        try {
          const result = await api.post<{ name: string; outcome: string; linked: boolean }>(
            `/agents/${agent.agent_id}/skills/${item.skill_id}/publish`,
          );
          toast(result.outcome === "updated"
            ? <>“{result.name}” updated in the account</>
            : <>“{result.name}” copied to the account{result.linked ? "" : " — run an account sync to link them"}</>);
          await load();
        } finally { setPublishing(""); }
      },
    });
  }

  function remove(item: AgentSkill) {
    confirm.ask({
      title: "Delete this skill from the agent?", name: item.name, confirm: "Delete skill",
      blurb: `It is removed from ${agent.name}'s skills directory. An account copy, if it came from one, is untouched. This cannot be undone.`,
      run: async () => { await api.del(`/agents/${agent.agent_id}/skills/${item.skill_id}`); await load(); toast("Skill deleted"); },
    });
  }

  if (viewing) return <div className="stack">
    <SectionHeader
      title={viewing.name}
      description={`Installed in ${agent.name}’s local skills directory, and loaded by new Pi sessions.`}
      actions={<>
        <button className="btn-secondary" onClick={() => setViewing(null)}><Icon name="back" /> Skills</button>
        <button className="btn-primary" onClick={() => { setName(viewing.name); setContent(viewing.content); setViewing(null); setEditing(viewing); }} disabled={!available}>
          <Icon name="edit" /> Edit skill
        </button>
      </>}
    />
    <div className="row"><SourceBadge source={viewing.source} /></div>
    <SkillView content={viewing.content} />
  </div>;

  if (editing) return <div className="stack">
    <SectionHeader
      title={editing === "new" ? "New skill" : `Edit ${editing.name}`}
      description="The Markdown file is stored under the agent’s local skills directory and is loaded by new Pi sessions."
      actions={<>
        <button className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={!available || !name.trim() || !content.trim()}>Save skill</button>
      </>}
    />
    <ErrorNotice error={error} />
    <Field label="Display name"><input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></Field>
    <Field label="SKILL.md"><textarea className="code-editor" rows={24} value={content} onChange={(event) => setContent(event.target.value)} /></Field>
    {confirm.dialog}
  </div>;

  return <div className="stack">
    <SectionHeader
      title="Skills"
      description={`Every Markdown skill in ${agent.name}’s local skill directory, whichever way it got there.`}
      actions={<>
        <button className="btn-secondary btn-icon" onClick={load} disabled={!available} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>
        <button className="btn-primary btn-sm" onClick={() => void begin()} disabled={!available}><Icon name="plus" /> New skill</button>
      </>}
    />
    <ErrorNotice error={error} />
    {!loaded && available ? <SkeletonList />
      : items.length ? <div className="table-wrap"><table className="data-table stackable">
        <thead><tr><th>Name</th><th>Source</th><th className="size-column">Size</th><th>Updated</th><th /></tr></thead>
        <tbody>{items.map((item) => <tr key={item.skill_id}>
          <td><b>{item.name}</b></td>
          <td><SourceBadge source={item.source} /></td>
          <td className="muted nowrap size-column" title={exactBytes(item.size_bytes)}>{formatBytes(item.size_bytes)}</td>
          <td className="muted nowrap" title={exactTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
          <td className="row-actions"><div className="row">
            <button className="btn-secondary btn-sm" onClick={() => void open(item)} disabled={!available}>View</button>
            <button className="btn-secondary btn-sm" onClick={() => void begin(item)} disabled={!available}>Edit</button>
            <OverflowMenu label={`More actions for ${item.name}`}>
              <MenuItem
                icon="upload"
                disabled={!available || Boolean(publishing)}
                onClick={() => publish(item)}
              >{publishing === item.skill_id ? "Publishing…" : item.source.scope === "account" ? "Push to account…" : "Publish to account…"}</MenuItem>
              <MenuItem icon="trash" danger disabled={!available} onClick={() => remove(item)}>Delete skill…</MenuItem>
            </OverflowMenu>
          </div></td>
        </tr>)}</tbody>
      </table></div>
      : <EmptyState
          icon="stack"
          title="No skills installed"
          blurb="Write one here, or sync the account skills this agent may see."
          compact
          action={available ? <button className="btn-primary btn-sm" onClick={() => void begin()}><Icon name="plus" /> New skill</button> : undefined}
        />}
    {confirm.dialog}
  </div>;
}

function AgentConfigEditor({ agent, initial, saved, cancel }: { agent: AgentTarget; initial?: AgentConfigDetail; saved: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [entries, setEntries] = useState<Entry[]>(Object.entries(initial?.normal_values ?? {}).map(([key, value]) => ({ key, value })).concat(initial ? [] : [{ key: "", value: "" }]));
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<Entry>) { setEntries((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    const clean = entries.map((entry) => ({ key: entry.key.trim(), value: entry.value }));
    if (!name.trim()) return setError(new Error("Name is required."));
    if (clean.some((entry) => !entry.key)) return setError(new Error("Every entry needs a key."));
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) return setError(new Error("Entry keys must be unique."));
    try {
      const body = {
        name: name.trim(), title: title.trim() || name.trim(), description: description.trim(),
        normal_values: Object.fromEntries(clean.map((entry) => [entry.key, entry.value])),
        // Handed back untouched. This form does not manage the agent's secret names, and
        // an update that omits them is taken as "there are none" — so leaving them out
        // would quietly undeclare every one of them.
        secret_values: (initial?.secret_values ?? []).map((value) => value.key),
      };
      if (initial) await api.put(`/agents/${agent.agent_id}/config-maps/${initial.config_id}`, body);
      else await api.post(`/agents/${agent.agent_id}/config-maps`, body);
      saved();
    } catch (exception) { setError(exception); }
  }
  return <div className="stack">
    <SectionHeader
      title={initial ? `Edit ${initial.name}` : "New agent config map"}
      description={`Stored and applied locally by ${agent.name}.`}
      actions={<>
        <button className="btn-secondary" onClick={cancel}>Cancel</button>
        <button className="btn-primary" onClick={save}>Save config map</button>
      </>}
    />
    <ErrorNotice error={error} />
    <div className="form-grid">
      <Field label="Folder name" help={<>Letters, digits, <code>_</code>, <code>.</code> and <code>-</code> only — this is the directory the agent stores it in.</>}>
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="RUNTIME" />
      </Field>
      <Field label="Title" help="A human-readable label.">
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Runtime settings" />
      </Field>
    </div>
    <Field label="Description">
      <textarea className="prose" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this is for" />
    </Field>
    <SectionHeader
      title="Entries"
      level={3}
      actions={<button className="btn-secondary btn-sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}><Icon name="plus" /> Add entry</button>}
    />
    <div className="table-wrap"><table className="data-table entry-table">
      <thead><tr><th>Key</th><th>Value</th><th /></tr></thead>
      <tbody>{entries.map((entry, index) => <tr key={index}>
        <td><input value={entry.key} aria-label="Key" onChange={(event) => update(index, { key: event.target.value })} /></td>
        <td><textarea rows={2} value={entry.value} aria-label="Value" onChange={(event) => update(index, { value: event.target.value })} /></td>
        <td className="row-actions"><button
          className="btn-ghost btn-icon"
          title={`Remove ${entry.key || "entry"}`}
          aria-label={`Remove ${entry.key || "entry"}`}
          onClick={() => setEntries((current) => current.filter((_, position) => position !== index))}
        ><Icon name="trash" /></button></td>
      </tr>)}</tbody>
    </table></div>
  </div>;
}

function AgentConfigsSection({ agent, reload, onCount }: { agent: AgentTarget; reload: number; onCount: (count: number) => void }) {
  const [items, setItems] = useState<AgentConfig[]>([]);
  const [editing, setEditing] = useState<AgentConfigDetail | "new" | null>(null);
  const [viewing, setViewing] = useState<AgentConfigDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);
  const available = agent.online && storageSupported(agent);

  async function load() {
    try {
      setError(null);
      const next = available ? (await api.get<{items: AgentConfig[]}>(`/agents/${agent.agent_id}/config-maps`)).items : [];
      setItems(next); onCount(next.length);
    } catch (exception) { setError(exception); }
    finally { setLoaded(true); }
  }
  useEffect(() => { setEditing(null); setViewing(null); void load(); }, [agent.agent_id, available, reload]);
  async function detail(item: AgentConfig) {
    return api.get<AgentConfigDetail>(`/agents/${agent.agent_id}/config-maps/${item.config_id}`);
  }
  async function beginEdit(item: AgentConfig) {
    try { setError(null); setEditing(await detail(item)); } catch (exception) { setError(exception); }
  }
  async function beginView(item: AgentConfig) {
    try { setError(null); setViewing(await detail(item)); } catch (exception) { setError(exception); }
  }
  function remove(item: AgentConfig) {
    confirm.ask({
      title: "Delete this config map?", name: item.title || item.name, confirm: "Delete config map",
      blurb: `Its entries go with it, and ${agent.name} stops applying them to new sessions. An account copy, if it came from one, is untouched. This cannot be undone.`,
      run: async () => { await api.del(`/agents/${agent.agent_id}/config-maps/${item.config_id}`); await load(); toast("Config map deleted"); },
    });
  }
  if (editing) return <AgentConfigEditor
    agent={agent}
    initial={editing === "new" ? undefined : editing}
    saved={() => { setEditing(null); setViewing(null); void load(); toast("Config map saved on the agent"); }}
    cancel={() => setEditing(null)}
  />;
  if (viewing) return <div className="stack">
    <SectionHeader
      title={viewing.title || viewing.name}
      description={viewing.description || `Stored inside ${agent.name} and applied to new sessions.`}
      actions={<>
        <button className="btn-secondary" onClick={() => setViewing(null)}><Icon name="back" /> Config maps</button>
        <button className="btn-primary" onClick={() => { setViewing(null); setEditing(viewing); }} disabled={!available}>
          <Icon name="edit" /> Edit config map
        </button>
      </>}
    />
    <div className="row"><SyncBadge sync={viewing.sync} /><span className="mono muted small">{viewing.name}</span></div>
    <ConfigView
      values={viewing.normal_values}
      secrets={(viewing.secret_values ?? []).map((value) => ({ key: value.key, set: value.resolved }))}
    />
  </div>;
  return <div className="stack">
    <SectionHeader
      title="Config maps"
      description="Named configuration stored inside the agent. Later maps override duplicate keys from earlier ones."
      actions={<>
        <button className="btn-secondary btn-icon" onClick={load} disabled={!available} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>
        <button className="btn-primary btn-sm" onClick={() => setEditing("new")} disabled={!available}><Icon name="plus" /> New config map</button>
      </>}
    />
    <ErrorNotice error={error} />
    {!loaded && available ? <SkeletonList />
      : items.length ? <div className="table-wrap"><table className="data-table stackable">
        <thead><tr><th>Name</th><th>Source</th><th>Keys</th><th>Updated</th><th /></tr></thead>
        <tbody>{items.map((item) => <tr key={item.config_id}>
          <td><div className="row-name">
            <b>{item.title || item.name}</b>
            {item.title && item.title !== item.name && <span className="mono muted small">{item.name}</span>}
          </div></td>
          <td><SyncBadge sync={item.sync} /></td>
          <td><div className="chip-list">
            {item.normal_keys.slice(0, 8).map((key: string) => <span className="chip" key={key}>{key}</span>)}
            {item.secret_values.map((value) => <span className="chip" key={value.key} title={value.resolved ? "A value is resolved from the environment" : "Declared, no value set"}>
              <Icon name={value.resolved ? "lock" : "minus"} />{value.key}
            </span>)}
            {!item.entry_count && <span className="muted small">No entries</span>}
          </div></td>
          <td className="muted nowrap" title={exactTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
          <td className="row-actions"><div className="row">
            <button className="btn-secondary btn-sm" onClick={() => void beginView(item)} disabled={!available}>View</button>
            <button className="btn-secondary btn-sm" onClick={() => void beginEdit(item)} disabled={!available}>Edit</button>
            <OverflowMenu label={`More actions for ${item.name}`}>
              <MenuItem icon="trash" danger disabled={!available} onClick={() => remove(item)}>Delete config map…</MenuItem>
            </OverflowMenu>
          </div></td>
        </tr>)}</tbody>
      </table></div>
      : <EmptyState icon="sliders" title="No configuration stored" blurb="Nothing on this agent, and nothing imported from the account yet." compact />}
    {confirm.dialog}
  </div>;
}

/**
 * Knowledge is not agent-owned: the agent only ever holds a copy of what the account
 * shares, so this lists what it can see rather than offering anything to edit.
 */
function AgentKnowledgeSection({ agent, reload, onCount }: { agent: AgentTarget; reload: number; onCount: (count: number) => void }) {
  const [items, setItems] = useState<AccountArticle[]>([]);
  const [viewing, setViewing] = useState<AccountArticleDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api.get<{items: AccountArticle[]}>("/knowledge")
      .then((result) => {
        const next = result.items.filter((item) => visibleToAgent(item as never, agent.agent_id));
        setItems(next); onCount(next.length);
      })
      .catch(setError)
      .finally(() => setLoaded(true));
  }, [agent.agent_id, reload]);

  /** The listing is the account's, which omits the body; reading one asks for it. */
  async function open(item: AccountArticle) {
    try {
      setError(null);
      setViewing(await api.get<AccountArticleDetail>(`/knowledge/${item.knowledge_id}`));
    } catch (exception) { setError(exception); }
  }

  if (viewing) return <div className="stack">
    <SectionHeader
      title={viewing.name}
      description={<>Shared with {agent.name}. Knowledge is account-owned — change it in Resources, and it reaches the agent on its next sync.</>}
      actions={<button className="btn-secondary" onClick={() => setViewing(null)}><Icon name="back" /> Knowledge</button>}
    />
    <ArticleView description={viewing.description} tags={viewing.tags} assets={viewing.assets} content={viewing.content} />
  </div>;

  return <div className="stack">
    <SectionHeader
      title="Knowledge"
      description={<>Articles shared with {agent.name}, searchable by its <code>search_knowledge</code> tool. They are edited on the account, not here.</>}
    />
    <ErrorNotice error={error} />
    {!loaded ? <SkeletonList />
      : items.length ? <div>{items.map((item) => <div className="resource-row" key={item.knowledge_id}>
        <div>
          <b>{item.name}</b>
          {item.description && <div className="muted small ellipsis-2">{item.description}</div>}
          {item.tags.length > 0 && <div className="chip-list">{item.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div>}
        </div>
        <div className="row-actions">
          <button className="btn-secondary btn-sm" onClick={() => void open(item)}>View</button>
        </div>
      </div>)}</div>
      : <EmptyState icon="book" title="No knowledge shared" blurb="Share an article with this agent from Resources, then sync." compact />}
  </div>;
}

/** The skills, config maps, and knowledge this agent holds, with one sync. */
export function AgentResources({ agent }: { agent: AgentTarget }) {
  const [section, setSection] = useState<"skills" | "config" | "knowledge">("skills");
  const [counts, setCounts] = useState({ skills: 0, config: 0, knowledge: 0 });
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const available = agent.online && storageSupported(agent);

  const count = (key: "skills" | "config" | "knowledge") => (value: number) =>
    setCounts((current) => (current[key] === value ? current : { ...current, [key]: value }));

  async function resync() {
    setBusy(true); setError(null);
    try {
      toast(await syncFromAccount(agent.agent_id));
      setReload((current) => current + 1);
    } catch (exception) { setError(exception); } finally { setBusy(false); }
  }

  const sections = [["skills", "Skills", counts.skills], ["config", "Config maps", counts.config], ["knowledge", "Knowledge", counts.knowledge]] as const;
  return <div className="stack">
    <div className="section-header">
      <Tabs items={sections} value={section} onChange={setSection} label="Agent resource kind" />
      <div className="section-actions">
        <button className="btn-secondary" onClick={() => void resync()} disabled={busy || !available} title={SYNC_HELP}>
          <Icon name="download" /> {busy ? "Syncing…" : "Sync from account"}
        </button>
      </div>
    </div>
    <ErrorNotice error={error} />
    <StorageNotice agent={agent} />
    {/* All three stay mounted so their counts survive a tab switch. */}
    <div className={section === "skills" ? "" : "hidden"}><AgentSkillsSection agent={agent} reload={reload} onCount={count("skills")} /></div>
    <div className={section === "config" ? "" : "hidden"}><AgentConfigsSection agent={agent} reload={reload} onCount={count("config")} /></div>
    <div className={section === "knowledge" ? "" : "hidden"}><AgentKnowledgeSection agent={agent} reload={reload} onCount={count("knowledge")} /></div>
  </div>;
}
