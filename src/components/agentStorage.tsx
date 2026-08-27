import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Scope, describeScope, visibleToAgent } from "../lib/scope";

type AgentTarget = { agent_id: string; name: string; online: boolean; capabilities?: Record<string, unknown> };
type Source = { scope: "agent" | "account" | "legacy" | "manual"; id?: string };
type AgentSkill = { skill_id: string; name: string; size_bytes: number; source: Source; created_at: number; updated_at: number };
type AccountSkill = Scope & { skill_id: string; name: string; size_bytes: number; updated_at: number };
type AgentSkillDetail = Omit<AgentSkill, "size_bytes"> & { content: string };
type AgentSecretValue = { key: string; resolved: boolean };
type AgentConfig = { config_id: string; name: string; title: string; description: string; normal_keys: string[]; secret_values: AgentSecretValue[]; entry_count: number; sync: boolean; source_id: string | null; created_at: number; updated_at: number };
type AgentConfigDetail = Omit<AgentConfig, "keys" | "entry_count"> & { values: Record<string, string> };
type AccountConfig = Scope & { config_map_id: string; name: string; values: Record<string, string>; updated_at: number };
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

function ImportPicker({
  title,
  description,
  items,
  selected,
  setSelected,
  imported,
  disabled,
}: {
  title: string;
  description: string;
  items: Array<{id: string; name: string; detail: string}>;
  selected: string[];
  setSelected: (ids: string[]) => void;
  imported: () => void;
  disabled: boolean;
}) {
  function toggle(id: string) {
    setSelected(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  }
  return <div className="subcard import-panel"><div className="section-head"><div><h3>{title}</h3><p className="muted small">{description}</p></div><button className="primary sm" onClick={imported} disabled={disabled || !selected.length}>Import selected ({selected.length})</button></div>
    <div className="selection-list">{items.map((item) => <label key={item.id} className="selection-row"><input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggle(item.id)} /><span><b>{item.name}</b><small>{item.detail}</small></span></label>)}{!items.length && <div className="empty compact">No account-level resources are available.</div>}</div>
  </div>;
}

function AccountSyncButton({ agent, done, disabled }: { agent: AgentTarget; done: () => void; disabled: boolean }) {
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<unknown>(null);
  async function resync() {
    try {
      setError(null); setNotice("");
      type Counts = {updated?: number; removed?: number};
      const result = await api.post<{skills?: Counts; configs?: Counts; secrets?: Counts}>(`/agents/${agent.agent_id}/account-sync`);
      const counts = [result.skills, result.configs, result.secrets].map((part) => `${part?.updated ?? 0} updated, ${part?.removed ?? 0} removed`);
      setNotice(`Skills: ${counts[0]}. Config maps: ${counts[1]}. Secrets: ${counts[2]}.`);
      done();
    } catch (exception) { setError(exception); }
  }
  return <div className="subcard"><div className="section-head"><div><h3>Sync from the account</h3><p className="muted small">Refresh every imported copy from its account resource, and delete the copies this agent may no longer see. Resources it has never imported are left alone.</p></div><button onClick={() => void resync()} disabled={disabled}>Sync now</button></div><ErrorBanner value={error} />{notice && <div className="banner">{notice}</div>}</div>;
}

export function AgentSkills({ agent }: { agent: AgentTarget }) {
  const [items, setItems] = useState<AgentSkill[]>([]);
  const [accountItems, setAccountItems] = useState<AccountSkill[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<AgentSkillDetail | "new" | null>(null);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<unknown>(null);
  const available = agent.online && storageSupported(agent);
  async function load() {
    try {
      setError(null);
      const account = await api.get<{items: AccountSkill[]}>("/skills");
      setAccountItems(account.items.filter((item) => visibleToAgent(item, agent.agent_id)));
      if (available) setItems((await api.get<{items: AgentSkill[]}>(`/agents/${agent.agent_id}/skills`)).items);
      else setItems([]);
    } catch (exception) { setError(exception); }
  }
  async function importSelected() {
    try { await api.post(`/agents/${agent.agent_id}/skills/import`, { ids: selected }); setSelected([]); await load(); }
    catch (exception) { setError(exception); }
  }
  useEffect(() => { setEditing(null); setSelected([]); void load(); }, [agent.agent_id, available]);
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
  async function remove(item: AgentSkill) {
    if (!confirm(`Delete skill “${item.name}” from ${agent.name}?`)) return;
    try { await api.del(`/agents/${agent.agent_id}/skills/${item.skill_id}`); await load(); }
    catch (exception) { setError(exception); }
  }
  if (editing) return <div className="stack"><div className="section-head"><div><h2>{editing === "new" ? "New skill" : `Edit ${editing.name}`}</h2><p className="muted small">The Markdown file is stored under the agent’s local skills directory and is loaded by new Pi sessions.</p></div><div className="row"><button className="primary" onClick={save} disabled={!available || !name.trim() || !content.trim()}>Save skill</button><button onClick={() => setEditing(null)}>Cancel</button></div></div><ErrorBanner value={error} /><div className="field"><label>Display name</label><input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></div><div className="field"><label>SKILL.md</label><textarea className="code-editor" rows={24} value={content} onChange={(event) => setContent(event.target.value)} /></div></div>;
  return <div className="stack"><div className="section-head"><div><h2>Skills</h2><p className="muted small">All Markdown skills discovered in {agent.name}’s local skill directory.</p></div><div className="row"><button onClick={load} disabled={!available}>Refresh</button><button className="primary" onClick={() => void begin()} disabled={!available}>+ New skill</button></div></div><ErrorBanner value={error} /><StorageNotice agent={agent} />
    <div>{items.map((item) => <div className="resource-row" key={item.skill_id}><div><div className="row"><b>{item.name}</b><SourceBadge source={item.source} /></div><div className="muted small">Updated {formatTime(item.updated_at)} · {item.size_bytes.toLocaleString()} bytes</div></div><div className="row actions"><button className="sm" onClick={() => void begin(item)} disabled={!available}>Edit</button><button className="sm danger" onClick={() => void remove(item)} disabled={!available}>Delete</button></div></div>)}{available && !items.length && <div className="empty"><b>No skills installed.</b><div>Create a Markdown skill, or import one from the account.</div></div>}</div>
    <ImportPicker title="Import account skills" description="Only skills shared with this agent are listed. Importing one writes a local copy that can then be edited independently." items={accountItems.map((item) => ({ id: item.skill_id, name: item.name, detail: `${item.size_bytes.toLocaleString()} bytes · ${describeScope(item)} · updated ${formatTime(item.updated_at)}${items.some((local) => local.source.scope === "account" && local.source.id === item.skill_id) ? " · imported" : ""}` }))} selected={selected} setSelected={setSelected} imported={() => void importSelected()} disabled={!available} />
    <AccountSyncButton agent={agent} done={load} disabled={!available} />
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

export function AgentConfigs({ agent }: { agent: AgentTarget }) {
  const [items, setItems] = useState<AgentConfig[]>([]);
  const [accountItems, setAccountItems] = useState<AccountConfig[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<AgentConfigDetail | "new" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const available = agent.online && storageSupported(agent);
  async function load() {
    try {
      setError(null);
      const account = await api.get<{items: AccountConfig[]}>("/config-maps");
      setAccountItems(account.items.filter((item) => visibleToAgent(item, agent.agent_id)));
      if (available) setItems((await api.get<{items: AgentConfig[]}>(`/agents/${agent.agent_id}/config-maps`)).items);
      else setItems([]);
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { setEditing(null); setSelected([]); void load(); }, [agent.agent_id, available]);
  async function importSelected() {
    try { await api.post(`/agents/${agent.agent_id}/config-maps/import`, { ids: selected }); setSelected([]); await load(); }
    catch (exception) { setError(exception); }
  }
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
  return <div className="stack"><div className="section-head"><div><h2>Agent config</h2><p className="muted small">Named configuration maps stored inside the agent. Later maps override duplicate keys from earlier maps.</p></div><div className="row"><button onClick={load}>Refresh</button><button className="primary" onClick={() => setEditing("new")} disabled={!available}>+ New config map</button></div></div><ErrorBanner value={error} /><StorageNotice agent={agent} />
    <div>{items.map((item) => <div className="resource-row" key={item.config_id}><div><div className="row"><b>{item.title || item.name}</b><SyncBadge sync={item.sync} />{item.title && item.title !== item.name && <span className="mono muted small">{item.name}</span>}</div><div className="key-pills">{item.normal_keys.slice(0, 8).map((key: string) => <span className="chip" key={key}>{key}</span>)}{item.secret_values.map((value) => <span className={`chip ${value.resolved ? "" : "muted"}`} key={value.key}>{value.resolved ? "🔒 " : "○ "}{value.key}</span>)}{!item.entry_count && <span className="muted">No entries</span>}</div></div><div className="row actions"><button className="sm" onClick={() => void beginEdit(item)} disabled={!available}>Edit</button><button className="sm danger" onClick={() => void remove(item)} disabled={!available}>Delete</button></div></div>)}{available && !items.length && <div className="empty compact">No configuration is stored on this agent.</div>}</div>
    <ImportPicker title="Import account config maps" description="Only config maps shared with this agent are listed. Imported maps become local copies and can be edited independently." items={accountItems.map((item) => ({ id: item.config_map_id, name: item.name, detail: `${Object.keys(item.values).length} keys · ${describeScope(item)} · updated ${formatTime(item.updated_at)}${items.some((local) => local.sync && local.source_id === item.config_map_id) ? " · imported" : ""}` }))} selected={selected} setSelected={setSelected} imported={() => void importSelected()} disabled={!available} />
    <AccountSyncButton agent={agent} done={load} disabled={!available} />
  </div>;
}

