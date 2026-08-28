import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { visibleToAgent } from "../lib/scope";

type AgentTarget = { agent_id: string; name: string; online: boolean; capabilities?: Record<string, unknown> };
type Source = { scope: "agent" | "account" | "legacy" | "manual"; id?: string };
type AgentSkill = { skill_id: string; name: string; size_bytes: number; source: Source; created_at: number; updated_at: number };
type AgentSkillDetail = Omit<AgentSkill, "size_bytes"> & { content: string };
type AgentSecretValue = { key: string; resolved: boolean };
type AgentConfig = { config_id: string; name: string; title: string; description: string; normal_keys: string[]; secret_values: AgentSecretValue[]; entry_count: number; sync: boolean; source_id: string | null; created_at: number; updated_at: number };
type AgentConfigDetail = Omit<AgentConfig, "keys" | "entry_count"> & { values: Record<string, string> };
type Entry = { key: string; value: string };

function ErrorBanner({ value }: { value: unknown }) {
  const message = value instanceof globalThis.Error ? value.message : String(value ?? "");
  return value ? <div className="banner error">{message}</div> : null;
}

function formatTime(value?: number) {
  return value ? new Date(value * (value < 10_000_000_000 ? 1000 : 1)).toLocaleString() : "—";
}

function SourceBadge({ source }: { source: Source }) {
  return <span className="badge">{source.scope === "account" ? "IMPORTED" : source.scope === "legacy" ? "MIGRATED" : source.scope === "manual" ? "ON DISK" : "AGENT"}</span>;
}

/** Config maps and secrets record their origin as a flag rather than a scope. */
function SyncBadge({ sync }: { sync: boolean }) {
  return <span className="badge">{sync ? "SYNCED" : "AGENT"}</span>;
}

function storageSupported(agent: AgentTarget) {
  const capability = agent.capabilities?.agent_storage;
  // Version 2 is the first to store secrets as key/value maps and accept account syncs.
  return Boolean(capability && typeof capability === "object" && Number((capability as {version?: unknown}).version) >= 2);
}

function StorageNotice({ agent }: { agent: AgentTarget }) {
  if (!agent.online) return <div className="banner warn">The agent must be online to read or change its local data.</div>;
  return storageSupported(agent) ? null : <div className="banner warn">Update and reconnect this agent to enable local Skills, Config, and Secrets management.</div>;
}

type SyncCounts = { created?: number; updated?: number; removed?: number };
type AccountArticle = { knowledge_id: string; parent_id: string | null; name: string; description: string; tags: string[]; visibility: string; agent_ids: string[] };

const SYNC_HELP =
  "Brings across every skill, config map, and knowledge article this agent may see, "
  + "refreshes the copies it already has, and deletes the ones it may no longer see. "
  + "Anything created on the agent itself is left alone.";

function AgentSkillsSection({ agent, reload, onCount }: { agent: AgentTarget; reload: number; onCount: (count: number) => void }) {
  const [items, setItems] = useState<AgentSkill[]>([]);
  const [editing, setEditing] = useState<AgentSkillDetail | "new" | null>(null);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState("");
  const [publishing, setPublishing] = useState("");
  const available = agent.online && storageSupported(agent);
  async function load() {
    try {
      setError(null);
      const next = available ? (await api.get<{items: AgentSkill[]}>(`/agents/${agent.agent_id}/skills`)).items : [];
      setItems(next); onCount(next.length);
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { setEditing(null); void load(); }, [agent.agent_id, available, reload]);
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
    } catch (exception) { setError(exception); }
  }
  /**
   * Copy a skill the agent wrote up to the account, or push its edits back.
   *
   * Which of the two it is follows from the id the skill carries, so the button says
   * the same thing either way and the answer comes back with what happened. A new
   * account skill is shared with this agent alone until it is widened in Resources.
   */
  async function publish(item: AgentSkill) {
    const returning = item.source.scope === "account";
    const question = returning
      ? `“${item.name}” came from the account. Push this agent’s version back over it? Every agent that imported it gets this version.`
      : `Copy “${item.name}” to the account? It starts out shared with ${agent.name} only.`;
    if (!confirm(question)) return;
    setPublishing(item.skill_id);
    try {
      setError(null);
      const result = await api.post<{ name: string; outcome: string; linked: boolean }>(
        `/agents/${agent.agent_id}/skills/${item.skill_id}/publish`,
      );
      setNotice(result.outcome === "updated"
        ? `“${result.name}” updated in the account.`
        : `“${result.name}” copied to the account, shared with ${agent.name}.`
          + (result.linked ? "" : " This agent could not be told which account skill it now is; run an account sync to link them."));
      await load();
    } catch (exception) { setError(exception); }
    finally { setPublishing(""); }
  }

  async function remove(item: AgentSkill) {
    if (!confirm(`Delete skill “${item.name}” from ${agent.name}?`)) return;
    try { await api.del(`/agents/${agent.agent_id}/skills/${item.skill_id}`); await load(); }
    catch (exception) { setError(exception); }
  }
  if (editing) return <div className="stack"><div className="section-head"><div><h2>{editing === "new" ? "New skill" : `Edit ${editing.name}`}</h2><p className="muted small">The Markdown file is stored under the agent’s local skills directory and is loaded by new Pi sessions.</p></div><div className="row"><button className="primary" onClick={save} disabled={!available || !name.trim() || !content.trim()}>Save skill</button><button onClick={() => setEditing(null)}>Cancel</button></div></div><ErrorBanner value={error} /><div className="field"><label>Display name</label><input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></div><div className="field"><label>SKILL.md</label><textarea className="code-editor" rows={24} value={content} onChange={(event) => setContent(event.target.value)} /></div></div>;
  return <div className="stack"><div className="section-head"><div><h2>Skills</h2><p className="muted small">All Markdown skills discovered in {agent.name}’s local skill directory.</p></div><div className="row"><button onClick={load} disabled={!available}>Refresh</button><button className="primary" onClick={() => void begin()} disabled={!available}>+ New skill</button></div></div><ErrorBanner value={error} />
    {notice && <div className="banner ok spread"><span>{notice}</span><button className="sm link" onClick={() => setNotice("")}>Dismiss</button></div>}
    <div>{items.map((item) => <div className="resource-row" key={item.skill_id}><div><div className="row"><b>{item.name}</b><SourceBadge source={item.source} /></div><div className="muted small">Updated {formatTime(item.updated_at)} · {item.size_bytes.toLocaleString()} bytes</div></div><div className="row actions"><button className="sm" onClick={() => void publish(item)} disabled={!available || Boolean(publishing)} title={item.source.scope === "account" ? "Push this agent’s version back to the account skill it came from" : "Copy this skill to the account, where other agents can import it"}>{publishing === item.skill_id ? "Publishing…" : item.source.scope === "account" ? "Push to account" : "Publish to account"}</button><button className="sm" onClick={() => void begin(item)} disabled={!available}>Edit</button><button className="sm danger" onClick={() => void remove(item)} disabled={!available}>Delete</button></div></div>)}{available && !items.length && <div className="empty"><b>No skills installed.</b><div>Create a Markdown skill, or import one from the account.</div></div>}</div>
  </div>;
}

function AgentConfigEditor({ agent, initial, saved, cancel }: { agent: AgentTarget; initial?: AgentConfigDetail; saved: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [entries, setEntries] = useState<Entry[]>(Object.entries(initial?.values ?? {}).map(([key, value]) => ({ key, value })).concat(initial ? [] : [{ key: "", value: "" }]));
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<Entry>) { setEntries((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    const clean = entries.map((entry) => ({ key: entry.key.trim(), value: entry.value }));
    if (!name.trim()) return setError(new Error("Name is required."));
    if (clean.some((entry) => !entry.key)) return setError(new Error("Every entry needs a key."));
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) return setError(new Error("Entry keys must be unique."));
    try {
      const body = { name: name.trim(), title: title.trim() || name.trim(), description: description.trim(), normal_values: Object.fromEntries(clean.map((entry) => [entry.key, entry.value])) };
      if (initial) await api.put(`/agents/${agent.agent_id}/config-maps/${initial.config_id}`, body);
      else await api.post(`/agents/${agent.agent_id}/config-maps`, body);
      saved();
    } catch (exception) { setError(exception); }
  }
  return <div className="stack"><div className="section-head"><div><h2>{initial ? `Edit ${initial.name}` : "New agent config map"}</h2><p className="muted small">Stored and applied locally by {agent.name}.</p></div><div className="row"><button className="primary" onClick={save}>Save config map</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} /><div className="field"><label>Folder name</label><input value={name} onChange={(event) => setName(event.target.value)} placeholder="RUNTIME" /><p className="muted small">Letters, digits, <code>_</code>, <code>.</code> and <code>-</code> only &mdash; this is the directory the agent stores it in.</p></div><div className="field"><label>Title</label><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Human-readable label" /></div><div className="field"><label>Description</label><textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this is for" /></div><div className="section-head"><h3>Entries</h3><button className="sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}>+ Add entry</button></div><div className="table-wrap"><table className="entry-table"><thead><tr><th>Key</th><th>Value</th><th /></tr></thead><tbody>{entries.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => update(index, { key: event.target.value })} /></td><td><textarea rows={2} value={entry.value} onChange={(event) => update(index, { value: event.target.value })} /></td><td><button className="sm danger" onClick={() => setEntries((current) => current.filter((_, position) => position !== index))}>Remove</button></td></tr>)}</tbody></table></div></div>;
}

function AgentConfigsSection({ agent, reload, onCount }: { agent: AgentTarget; reload: number; onCount: (count: number) => void }) {
  const [items, setItems] = useState<AgentConfig[]>([]);
  const [editing, setEditing] = useState<AgentConfigDetail | "new" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const available = agent.online && storageSupported(agent);
  async function load() {
    try {
      setError(null);
      const next = available ? (await api.get<{items: AgentConfig[]}>(`/agents/${agent.agent_id}/config-maps`)).items : [];
      setItems(next); onCount(next.length);
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { setEditing(null); void load(); }, [agent.agent_id, available, reload]);
  async function beginEdit(item: AgentConfig) {
    try {
      setError(null);
      setEditing(await api.get<AgentConfigDetail>(`/agents/${agent.agent_id}/config-maps/${item.config_id}`));
    } catch (exception) { setError(exception); }
  }
  async function remove(item: AgentConfig) {
    if (!confirm(`Delete agent config map “${item.name}”?`)) return;
    try { await api.del(`/agents/${agent.agent_id}/config-maps/${item.config_id}`); await load(); }
    catch (exception) { setError(exception); }
  }
  if (editing) return <AgentConfigEditor agent={agent} initial={editing === "new" ? undefined : editing} saved={() => { setEditing(null); void load(); }} cancel={() => setEditing(null)} />;
  return <div className="stack"><div className="section-head"><div><h2>Config maps</h2><p className="muted small">Named configuration maps stored inside the agent. Later maps override duplicate keys from earlier maps.</p></div><div className="row"><button onClick={load}>Refresh</button><button className="primary" onClick={() => setEditing("new")} disabled={!available}>+ New config map</button></div></div><ErrorBanner value={error} />
    <div>{items.map((item) => <div className="resource-row" key={item.config_id}><div><div className="row"><b>{item.title || item.name}</b><SyncBadge sync={item.sync} />{item.title && item.title !== item.name && <span className="mono muted small">{item.name}</span>}</div><div className="key-pills">{item.normal_keys.slice(0, 8).map((key: string) => <span className="chip" key={key}>{key}</span>)}{item.secret_values.map((value) => <span className={`chip ${value.resolved ? "" : "muted"}`} key={value.key}>{value.resolved ? "🔒 " : "○ "}{value.key}</span>)}{!item.entry_count && <span className="muted">No entries</span>}</div></div><div className="row actions"><button className="sm" onClick={() => void beginEdit(item)} disabled={!available}>Edit</button><button className="sm danger" onClick={() => void remove(item)} disabled={!available}>Delete</button></div></div>)}{available && !items.length && <div className="empty compact">No configuration is stored on this agent.</div>}</div>
  </div>;
}


/**
 * Knowledge is not agent-owned: the agent only ever holds a copy of what the account
 * shares, so this lists what it can see rather than offering anything to edit.
 */
function AgentKnowledgeSection({ agent, reload, onCount }: { agent: AgentTarget; reload: number; onCount: (count: number) => void }) {
  const [items, setItems] = useState<AccountArticle[]>([]);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api.get<{items: AccountArticle[]}>("/knowledge")
      .then((result) => {
        const next = result.items.filter((item) => visibleToAgent(item as never, agent.agent_id));
        setItems(next); onCount(next.length);
      })
      .catch(setError);
  }, [agent.agent_id, reload]);
  return <div className="stack">
    <div className="section-head"><div><h2>Knowledge</h2><p className="muted small">Articles shared with {agent.name}, searchable by its <code>search_knowledge</code> tool. Edited on the account.</p></div></div>
    <ErrorBanner value={error} />
    <div>{items.map((item) => <div className="resource-row" key={item.knowledge_id}><div><b>{item.name}</b>{item.description && <div className="muted small">{item.description}</div>}{item.tags.length > 0 && <div className="key-pills">{item.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div>}</div></div>)}
      {!items.length && <div className="empty compact">No knowledge is shared with this agent.</div>}</div>
  </div>;
}

/** The skills, config maps, and knowledge this agent holds, with one sync. */
export function AgentResources({ agent }: { agent: AgentTarget }) {
  const [section, setSection] = useState<"skills" | "config" | "knowledge">("skills");
  const [counts, setCounts] = useState({ skills: 0, config: 0, knowledge: 0 });
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const available = agent.online && storageSupported(agent);

  const count = (key: "skills" | "config" | "knowledge") => (value: number) =>
    setCounts((current) => (current[key] === value ? current : { ...current, [key]: value }));

  async function resync() {
    setBusy(true); setError(null); setNotice("");
    try {
      const result = await api.post<{skills?: SyncCounts; configs?: SyncCounts; knowledge?: {count?: number}}>(`/agents/${agent.agent_id}/account-sync`);
      const describe = (part?: SyncCounts) =>
        `${part?.created ?? 0} added, ${part?.updated ?? 0} updated, ${part?.removed ?? 0} removed`;
      setNotice(`Skills: ${describe(result.skills)}. Config maps: ${describe(result.configs)}. Knowledge: ${result.knowledge?.count ?? 0} held.`);
      setReload((current) => current + 1);
    } catch (exception) { setError(exception); } finally { setBusy(false); }
  }

  const sections = [["skills", "Skills", counts.skills], ["config", "Config maps", counts.config], ["knowledge", "Knowledge", counts.knowledge]] as const;
  return <div className="stack">
    <div className="section-head">
      <div className="row section-tabs">{sections.map(([key, label, total]) => <button key={key} className={`section-tab ${section === key ? "active" : ""}`} onClick={() => setSection(key)}>{label}<span className="count">{total}</span></button>)}</div>
      <button className="primary" onClick={() => void resync()} disabled={busy || !available} title={SYNC_HELP}>{busy ? "Syncing…" : "Sync from account"}</button>
    </div>
    <ErrorBanner value={error} />
    {notice && <div className="banner">{notice}</div>}
    <StorageNotice agent={agent} />
    {/* All three stay mounted so their counts survive a tab switch. */}
    <div className={section === "skills" ? "" : "hidden"}><AgentSkillsSection agent={agent} reload={reload} onCount={count("skills")} /></div>
    <div className={section === "config" ? "" : "hidden"}><AgentConfigsSection agent={agent} reload={reload} onCount={count("config")} /></div>
    <div className={section === "knowledge" ? "" : "hidden"}><AgentKnowledgeSection agent={agent} reload={reload} onCount={count("knowledge")} /></div>
  </div>;
}
