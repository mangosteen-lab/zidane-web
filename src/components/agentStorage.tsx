import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Scope, describeScope, visibleToAgent } from "../lib/scope";

type AgentTarget = { agent_id: string; name: string; online: boolean; capabilities?: Record<string, unknown> };
type Source = { scope: "agent" | "account" | "legacy" | "manual"; id?: string };
type AgentSkill = { skill_id: string; name: string; size_bytes: number; source: Source; created_at: number; updated_at: number };
type AccountSkill = Scope & { skill_id: string; name: string; size_bytes: number; updated_at: number };
type AgentSkillDetail = Omit<AgentSkill, "size_bytes"> & { content: string };
type AgentConfig = { config_id: string; name: string; keys: string[]; entry_count: number; source: Source; created_at: number; updated_at: number };
type AgentConfigDetail = Omit<AgentConfig, "keys" | "entry_count"> & { values: Record<string, string> };
type AgentSecret = { secret_id: string; name: string; keys: string[]; entry_count: number; source: Source; created_at: number; updated_at: number };
type AccountConfig = Scope & { config_map_id: string; name: string; values: Record<string, string>; updated_at: number };
type AccountSecret = Scope & { secret_id: string; name: string; keys: string[]; entry_count: number; updated_at: number };
type Entry = { key: string; value: string };
// `stored` is the key this row was loaded under. A blank row still sitting on that key
// is sent as null, which keeps the value the browser is never allowed to read back;
// renaming the key makes it a new entry that needs a value of its own.
type SecretEntry = { key: string; value: string; stored?: string };
const keptEntry = (entry: SecretEntry) => !entry.value && entry.stored === entry.key;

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
  const [entries, setEntries] = useState<Entry[]>(Object.entries(initial?.values ?? {}).map(([key, value]) => ({ key, value })).concat(initial ? [] : [{ key: "", value: "" }]));
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<Entry>) { setEntries((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    const clean = entries.map((entry) => ({ key: entry.key.trim(), value: entry.value }));
    if (!name.trim()) return setError(new Error("Name is required."));
    if (clean.some((entry) => !entry.key)) return setError(new Error("Every entry needs a key."));
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) return setError(new Error("Entry keys must be unique."));
    try {
      const body = { name: name.trim(), values: Object.fromEntries(clean.map((entry) => [entry.key, entry.value])) };
      if (initial) await api.put(`/agents/${agent.agent_id}/config-maps/${initial.config_id}`, body);
      else await api.post(`/agents/${agent.agent_id}/config-maps`, body);
      saved();
    } catch (exception) { setError(exception); }
  }
  return <div className="stack"><div className="section-head"><div><h2>{initial ? `Edit ${initial.name}` : "New agent config map"}</h2><p className="muted small">Stored and applied locally by {agent.name}.</p></div><div className="row"><button className="primary" onClick={save}>Save config map</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} /><div className="field"><label>Name</label><input value={name} onChange={(event) => setName(event.target.value)} /></div><div className="section-head"><h3>Entries</h3><button className="sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}>+ Add entry</button></div><div className="table-wrap"><table className="entry-table"><thead><tr><th>Key</th><th>Value</th><th /></tr></thead><tbody>{entries.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => update(index, { key: event.target.value })} /></td><td><textarea rows={2} value={entry.value} onChange={(event) => update(index, { value: event.target.value })} /></td><td><button className="sm danger" onClick={() => setEntries((current) => current.filter((_, position) => position !== index))}>Remove</button></td></tr>)}</tbody></table></div></div>;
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
    <div>{items.map((item) => <div className="resource-row" key={item.config_id}><div><div className="row"><b>{item.name}</b><SourceBadge source={item.source} /></div><div className="key-pills">{item.keys.slice(0, 8).map((key) => <span className="chip" key={key}>{key}</span>)}{!item.entry_count && <span className="muted">No entries</span>}</div></div><div className="row actions"><button className="sm" onClick={() => void beginEdit(item)} disabled={!available}>Edit</button><button className="sm danger" onClick={() => void remove(item)} disabled={!available}>Delete</button></div></div>)}{available && !items.length && <div className="empty compact">No configuration is stored on this agent.</div>}</div>
    <ImportPicker title="Import account config maps" description="Only config maps shared with this agent are listed. Imported maps become local copies and can be edited independently." items={accountItems.map((item) => ({ id: item.config_map_id, name: item.name, detail: `${Object.keys(item.values).length} keys · ${describeScope(item)} · updated ${formatTime(item.updated_at)}${items.some((local) => local.source.scope === "account" && local.source.id === item.config_map_id) ? " · imported" : ""}` }))} selected={selected} setSelected={setSelected} imported={() => void importSelected()} disabled={!available} />
    <AccountSyncButton agent={agent} done={load} disabled={!available} />
  </div>;
}

function AgentSecretEditor({ agent, initial, saved, cancel }: { agent: AgentTarget; initial?: AgentSecret; saved: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  // Values are write-only, so an existing row starts blank and is sent as null — which
  // tells the agent to keep the key file it already holds — unless it is typed into.
  const [entries, setEntries] = useState<SecretEntry[]>(initial ? initial.keys.map((key) => ({ key, value: "", stored: key })) : [{ key: "", value: "" }]);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<SecretEntry>) { setEntries((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    const clean = entries.map((entry) => ({ ...entry, key: entry.key.trim() }));
    if (!name.trim()) return setError(new Error("Name is required."));
    if (!clean.length) return setError(new Error("A secret needs at least one key."));
    if (clean.some((entry) => !entry.key)) return setError(new Error("Every entry needs a key."));
    if (clean.some((entry) => !entry.value && !keptEntry(entry))) return setError(new Error("Every new entry needs a value."));
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) return setError(new Error("Entry keys must be unique."));
    try {
      const body = { name: name.trim(), values: Object.fromEntries(clean.map((entry) => [entry.key, keptEntry(entry) ? null : entry.value])) };
      if (initial) await api.put(`/agents/${agent.agent_id}/secrets/${initial.secret_id}`, body);
      else await api.post(`/agents/${agent.agent_id}/secrets`, body);
      setEntries([]); saved();
    } catch (exception) { setError(exception); }
  }
  return <div className="stack secret-editor"><div className="section-head"><div><h2>{initial ? `Edit ${initial.name}` : "New agent secret"}</h2><p className="muted small">Sent straight to the online agent and stored as a mode-0600 file per key, under a directory named after the secret.</p></div><div className="row"><button className="primary" onClick={save}>Save secret</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="field"><label>Secret name</label><input value={name} onChange={(event) => setName(event.target.value)} placeholder="service-account" /></div>
    <div className="section-head"><div><h3>Entries</h3><p className="muted small">One credential per row, for example <code>token</code> and <code>username</code>.</p></div><button className="sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}>+ Add entry</button></div>
    <div className="table-wrap"><table className="entry-table"><thead><tr><th>Key</th><th>Value</th><th /></tr></thead><tbody>{entries.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => update(index, { key: event.target.value })} placeholder="token" /></td><td><div className="value-row"><input type={revealed === index ? "text" : "password"} value={entry.value} onChange={(event) => update(index, { value: event.target.value })} placeholder={keptEntry(entry) ? "Unchanged" : "Enter secret value"} autoComplete="new-password" /><button className="sm" onClick={() => setRevealed(revealed === index ? null : index)}>{revealed === index ? "Hide" : "Show"}</button><label className="btn sm">Upload<input className="hidden" type="file" onChange={async (event) => { const file = event.target.files?.[0]; if (file) update(index, { value: await file.text() }); event.target.value = ""; }} /></label></div></td><td><button className="sm danger" onClick={() => setEntries((current) => current.filter((_, position) => position !== index))}>Remove</button></td></tr>)}</tbody></table></div>
    <div className="banner">Agent secret values are write-only and never returned to Zidane Web. Leave a row blank to keep its stored value, type into it to replace that value, or remove the row to delete the key.</div>
  </div>;
}

export function AgentSecrets({ agent }: { agent: AgentTarget }) {
  const [items, setItems] = useState<AgentSecret[]>([]);
  const [accountItems, setAccountItems] = useState<AccountSecret[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<AgentSecret | "new" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const available = agent.online && storageSupported(agent);
  async function load() {
    try {
      setError(null);
      setAccountItems((await api.get<{items: AccountSecret[]}>("/secrets")).items.filter((item) => visibleToAgent(item, agent.agent_id)));
      if (available) setItems((await api.get<{items: AgentSecret[]}>(`/agents/${agent.agent_id}/secrets`)).items);
      else setItems([]);
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { setEditing(null); setSelected([]); void load(); }, [agent.agent_id, available]);
  async function importSelected() {
    try { await api.post(`/agents/${agent.agent_id}/secrets/import`, { ids: selected }); setSelected([]); await load(); }
    catch (exception) { setError(exception); }
  }
  async function remove(item: AgentSecret) {
    if (!confirm(`Delete agent secret “${item.name}”?`)) return;
    try { await api.del(`/agents/${agent.agent_id}/secrets/${item.secret_id}`); await load(); }
    catch (exception) { setError(exception); }
  }
  if (editing) return <AgentSecretEditor agent={agent} initial={editing === "new" ? undefined : editing} saved={() => { setEditing(null); void load(); }} cancel={() => setEditing(null)} />;
  return <div className="stack"><div className="section-head"><div><h2>Agent secrets</h2><p className="muted small">Write-only credentials stored inside {agent.name}; values never persist in MongoDB.</p></div><div className="row"><button onClick={load}>Refresh</button><button className="primary" onClick={() => setEditing("new")} disabled={!available}>+ New secret</button></div></div><ErrorBanner value={error} /><StorageNotice agent={agent} />
    <div>{items.map((item) => <div className="resource-row" key={item.secret_id}><div><div className="row"><b>{item.name}</b><SourceBadge source={item.source} /></div><div className="key-pills">{item.keys.map((key) => <span className="chip" key={key}>{key}</span>)}{!item.entry_count && <span className="muted">No entries</span>}</div><div className="muted small">🔒 Write-only · updated {formatTime(item.updated_at)}</div></div><div className="row actions"><button className="sm" onClick={() => setEditing(item)} disabled={!available}>Edit</button><button className="sm danger" onClick={() => void remove(item)} disabled={!available}>Delete</button></div></div>)}{available && !items.length && <div className="empty compact">No secrets are stored on this agent.</div>}</div>
    <ImportPicker title="Import account secrets" description="Only secrets shared with this agent are listed. Zidane decrypts them just long enough to transfer them; values remain write-only." items={accountItems.map((item) => ({ id: item.secret_id, name: item.name, detail: `${item.entry_count} keys · ${describeScope(item)} · updated ${formatTime(item.updated_at)}${items.some((local) => local.source.scope === "account" && local.source.id === item.secret_id) ? " · imported" : ""}` }))} selected={selected} setSelected={setSelected} imported={() => void importSelected()} disabled={!available} />
    <AccountSyncButton agent={agent} done={load} disabled={!available} />
  </div>;
}
