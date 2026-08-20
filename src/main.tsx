import { FormEvent, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { AgentConfigs, AgentSecrets, AgentSkills } from "./components/agentStorage";
import { api, download, isAuthenticated, login, logout, signup } from "./lib/api";
import { defaultModelSelection, modelCatalogFromCapabilities } from "./lib/modelCatalog";

type Agent = {
  agent_id: string; name: string; agent_version: string; description: string;
  capacity: number; status: string; online: boolean; last_seen: number;
  capabilities: Record<string, unknown>; telemetry?: Record<string, any>;
  llm_profile_id?: string; applied_llm_profile_id?: string;
};
type Secret = { secret_id: string; name: string; updated_at: number };
type ConfigMap = { config_map_id: string; name: string; values: Record<string, string>; updated_at: number };
type ConfigEntry = { key: string; value: string };
type Profile = {
  profile_id: string; name: string; provider: string; model: string;
  credential_configured: boolean; base_url?: string; api?: string;
  thinking_level: string; tools: string[];
};
type LLMAuthPrompt = {
  prompt_id: string; type: "text" | "manual_code" | "select"; message: string;
  placeholder?: string; options?: Array<{id: string; label: string; description?: string}>;
};
type LLMAuthFlow = {
  flow_id: string; provider: string; auth_method: "api_key" | "oauth";
  status: string; configured: boolean; source?: string; error?: string;
  event?: Record<string, any>; prompt?: LLMAuthPrompt;
};
type Knowledge = {
  source_id: string; name: string; kind: string; url: string; status: string;
  document_count: number; agent_id?: string; last_sync?: number; last_error?: string;
};
type Room = { room_id: string; name: string; is_default: boolean };
type Message = { message_id: string; author_type: string; author_id: string; text: string; created: number };
type Memory = { id: string; text: string; tags: string[]; sensitivity: string; expires_at?: number };
type AgentKey = { key_id: string; name: string; prefix: string; created_at: number; revoked: boolean };

function ErrorBanner({ value }: { value: unknown }) {
  const message = value instanceof globalThis.Error ? value.message : String(value ?? "");
  return value ? <div className="banner error">{message}</div> : null;
}

function formatTime(value?: number) {
  return value ? new Date(value * (value < 10_000_000_000 ? 1000 : 1)).toLocaleString() : "—";
}

function formatBytes(value?: number) {
  if (!value) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** unit).toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function Login({ ready }: { ready: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState("login");
  const [error, setError] = useState<unknown>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(null);
    try {
      if (mode === "signup") await signup(email, password);
      else await login(email, password);
      ready();
    }
    catch (exception) { setError(exception); }
  }
  return <main className="login-wrap"><form className="login" onSubmit={submit}>
    <h1>zi<span>dane</span></h1>
    <p>{mode === "signup" ? "Create your personal Zidane account." : "Sign in with your email to manage autonomous Pi agents."}</p>
    <ErrorBanner value={error} />
    <div className="field"><label>Email</label><input value={email} type="email" autoComplete="email" required onChange={(event) => setEmail(event.target.value)} /></div>
    <div className="field"><label>Password</label><input value={password} type="password" minLength={10} required onChange={(event) => setPassword(event.target.value)} /></div>
    <button className="primary wide">{mode === "signup" ? "Create account" : "Sign in"}</button>
    <button type="button" className="link wide" onClick={() => setMode(mode === "signup" ? "login" : "signup")}>{mode === "signup" ? "Already have an account? Sign in" : "Create account"}</button>
  </form></main>;
}

function AgentChat({ agent }: { agent: Agent }) {
  const [text, setText] = useState("");
  const [delivery, setDelivery] = useState("");
  const [events, setEvents] = useState<any[]>([]);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!delivery) return;
    const refresh = () => api.get<{items: any[]}>(`/agents/${agent.agent_id}/events?delivery_id=${delivery}`).then((result) => setEvents(result.items)).catch(setError);
    refresh(); const timer = setInterval(refresh, 750); return () => clearInterval(timer);
  }, [agent.agent_id, delivery]);
  async function send() {
    if (!text.trim()) return;
    try {
      const result = await api.post<{delivery_id: string}>(`/agents/${agent.agent_id}/prompts`, { text });
      setDelivery(result.delivery_id); setEvents([]); setText("");
    } catch (exception) { setError(exception); }
  }
  const answer = events.filter((event) => event.type === "PROMPT_EVENT" && event.event === "text").map((event) => event.text).join("");
  const done = [...events].reverse().find((event: any) => event.type === "PROMPT_DONE");
  return <div className="stack"><ErrorBanner value={error} />
    <div className="conversation"><div className="msg assistant">{answer || (delivery ? "Agent is working…" : "Send a prompt to start a Pi session.")}</div></div>
    {done && <span className={`badge ${done.status === "completed" ? "COMPLETED" : "FAILED"}`}>{done.status}</span>}
    <div className="chat-input"><textarea value={text} onChange={(event) => setText(event.target.value)} placeholder={`Ask ${agent.name} to do something…`} /><button className="primary" disabled={!agent.online} onClick={send}>Send</button></div>
  </div>;
}

function AgentMemory({ agent }: { agent: Agent }) {
  const [items, setItems] = useState<Memory[]>([]);
  const [query, setQuery] = useState("");
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");
  const [sensitivity, setSensitivity] = useState("normal");
  const [error, setError] = useState<unknown>(null);
  async function load() {
    try { setItems((await api.get<{items: Memory[]}>(`/agents/${agent.agent_id}/memories?query=${encodeURIComponent(query)}`)).items); }
    catch (exception) { setError(exception); }
  }
  useEffect(() => { if (agent.online) void load(); }, [agent.agent_id, agent.online]);
  async function add() {
    try {
      await api.post(`/agents/${agent.agent_id}/memories`, { text, tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean), sensitivity });
      setText(""); setTags(""); await load();
    } catch (exception) { setError(exception); }
  }
  return <div className="stack"><ErrorBanner value={error} />
    <div className="row"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search memory" /><button onClick={load} disabled={!agent.online}>Search</button></div>
    <div className="memory-list">{items.map((item) => <div className="memory" key={item.id}><div className="spread"><span className="badge">{item.sensitivity}</span><button className="sm danger" onClick={() => api.del(`/agents/${agent.agent_id}/memories/${item.id}`).then(load).catch(setError)}>Forget</button></div><p>{item.text}</p><small>{item.tags.join(" · ") || "No tags"}</small></div>)}{!items.length && <div className="empty">No matching memories.</div>}</div>
    <div className="subcard"><h3>Add memory</h3><textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Durable non-secret information" /><div className="row"><input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="tags, comma-separated" /><select value={sensitivity} onChange={(event) => setSensitivity(event.target.value)}><option>normal</option><option>private</option><option>restricted</option></select><button onClick={add} disabled={!agent.online || !text.trim()}>Store</button></div></div>
  </div>;
}

function AgentMonitor({ agent }: { agent: Agent }) {
  const [metrics, setMetrics] = useState<any>({ current: {}, items: [] });
  const [logs, setLogs] = useState<any[]>([]);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const load = () => Promise.all([
      api.get<any>(`/agents/${agent.agent_id}/metrics?limit=30`),
      api.get<{items: any[]}>(`/agents/${agent.agent_id}/logs?limit=100`),
    ]).then(([metricResult, logResult]) => { setMetrics(metricResult); setLogs(logResult.items); }).catch(setError);
    load(); const timer = setInterval(load, 4000); return () => clearInterval(timer);
  }, [agent.agent_id]);
  const current = metrics.current ?? {};
  const llmConfigured = Boolean(agent.llm_profile_id);
  const llmApplied = llmConfigured && agent.applied_llm_profile_id === agent.llm_profile_id;
  return <div className="stack"><ErrorBanner value={error} />
    <div className="stat-grid monitor-stats"><div className="stat"><small>Sessions</small><b>{current.capacity_used ?? 0} / {current.capacity ?? agent.capacity}</b></div><div className="stat"><small>Memory RSS</small><b>{formatBytes(current.rss_bytes)}</b></div><div className="stat"><small>Uptime</small><b>{Math.round(current.uptime_seconds ?? 0)}s</b></div><div className="stat"><small>Heartbeat</small><b>{formatTime(current.observed_at)}</b></div><div className="stat"><small>LLM</small><b>{llmConfigured ? "Configured" : "Not configured"}</b>{llmConfigured && <div className={`badge ${llmApplied ? "COMPLETED" : "QUEUED"}`}>{llmApplied ? "APPLIED" : "PENDING"}</div>}</div></div>
    <div className="log">{logs.length ? logs.map((item) => `${formatTime(item.created)} ${item.level.toUpperCase().padEnd(8)} ${item.message}`).join("\n") : "No agent logs received."}</div>
  </div>;
}

function AgentOverview({ agent, updated }: { agent: Agent; updated: (agent: Agent) => void }) {
  const [name, setName] = useState(agent.name); const [description, setDescription] = useState(agent.description); const [capacity, setCapacity] = useState(agent.capacity); const [notice, setNotice] = useState(""); const [error, setError] = useState<unknown>(null);
  const visibleCapabilities = { ...agent.capabilities }; const advertisedCatalog = Array.isArray(visibleCapabilities.model_catalog) ? visibleCapabilities.model_catalog : []; if (advertisedCatalog.length) { const modelCount = advertisedCatalog.reduce((total, provider) => total + (typeof provider === "object" && provider && Array.isArray((provider as {models?: unknown[]}).models) ? (provider as {models: unknown[]}).models.length : 0), 0); visibleCapabilities.model_catalog = `${advertisedCatalog.length} providers / ${modelCount} models`; }
  useEffect(() => { setName(agent.name); setDescription(agent.description); setCapacity(agent.capacity); }, [agent.agent_id, agent.name, agent.description, agent.capacity]);
  async function save() { try { setError(null); setNotice(""); const result = await api.put<Agent & {update_status: string}>(`/agents/${agent.agent_id}`, { name, description, capacity }); updated(result); setNotice(result.update_status === "pending" ? "Saved and sent to the running agent." : "Saved. The update will be applied when the agent reconnects."); } catch (exception) { setError(exception); } }
  return <div className="stack"><ErrorBanner value={error} />{notice && <div className="banner ok">{notice}</div>}<div className="section-head"><div><h2>Basic information</h2><p className="muted small">Name, description, and parallel-session capacity are persisted by the agent.</p></div><button className="primary" onClick={save} disabled={!name.trim() || capacity < 1}>Save changes</button></div><div className="agent-form"><div className="field"><label>Name</label><input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></div><div className="field"><label>Parallel session capacity</label><input type="number" min={1} max={1000} value={capacity} onChange={(event) => setCapacity(Number(event.target.value))} /></div><div className="field full"><label>Description</label><textarea rows={4} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this agent is intended to do" /></div></div><div className="split"><div><h3>Runtime identity</h3><table className="kv-table"><tbody><tr><td className="kv-key">Agent ID</td><td className="kv-val">{agent.agent_id}</td></tr><tr><td className="kv-key">Version</td><td className="kv-val">{agent.agent_version || "—"}</td></tr><tr><td className="kv-key">Last seen</td><td className="kv-val">{formatTime(agent.last_seen)}</td></tr></tbody></table></div><div><h3>Capabilities</h3><pre className="config-block">{JSON.stringify(visibleCapabilities, null, 2)}</pre></div></div></div>;
}

function AgentPage({ agentId, section, navigate }: { agentId: string; section: string; navigate: (route: string) => void }) {
  const [agent, setAgent] = useState<Agent | null>(null); const [error, setError] = useState<unknown>(null);
  const sections = [["overview", "Basic info"], ["monitor", "Monitor"], ["chat", "Chat"], ["skills", "Skills"], ["config", "Config"], ["secrets", "Secrets"], ["memory", "Memory"], ["models", "Models"], ["knowledge", "Knowledge"], ["transfer", "Transfer"]];
  const active = sections.some(([key]) => key === section) ? section : "overview";
  useEffect(() => { const load = () => api.get<Agent>(`/agents/${agentId}`).then(setAgent).catch(setError); load(); const timer = setInterval(load, 4000); return () => clearInterval(timer); }, [agentId]);
  if (error && !agent) return <section><button onClick={() => navigate("fleet")}>← Agent fleet</button><ErrorBanner value={error} /></section>;
  if (!agent) return <section><div className="empty">Loading agent…</div></section>;
  const content = active === "overview" ? <AgentOverview agent={agent} updated={setAgent} /> : active === "monitor" ? <AgentMonitor agent={agent} /> : active === "chat" ? <AgentChat agent={agent} /> : active === "skills" ? <AgentSkills agent={agent} /> : active === "config" ? <AgentConfigs agent={agent} /> : active === "secrets" ? <AgentSecrets agent={agent} /> : active === "memory" ? <AgentMemory agent={agent} /> : active === "models" ? <AgentModels agent={agent} /> : active === "knowledge" ? <AgentKnowledge agent={agent} /> : <AgentTransfer agent={agent} />;
  return <section><div className="page-head agent-head"><div><button className="sm" onClick={() => navigate("fleet")}>← Agent fleet</button><h1>{agent.name}</h1><div className="sub"><span className={`badge ${agent.online ? "ONLINE" : "OFFLINE"}`}>{agent.online ? "ONLINE" : "OFFLINE"}</span> <span className="mono">{agent.agent_id}</span></div></div><button onClick={() => api.get<Agent>(`/agents/${agentId}`).then(setAgent).catch(setError)}>Refresh</button></div><ErrorBanner value={error} /><div className="agent-page-layout"><aside className="card agent-section-nav">{sections.map(([key, label]) => <button key={key} className={active === key ? "active" : ""} onClick={() => navigate(`agents/${agentId}/${key}`)}>{label}</button>)}</aside><article className="card agent-section-content">{content}</article></div></section>;
}

function Fleet({ manage }: { manage: (agentId: string) => void }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<unknown>(null);
  const load = () => api.get<{items: Agent[]}>("/agents").then((result) => setAgents(result.items)).catch(setError);
  useEffect(() => { load(); const timer = setInterval(load, 4000); return () => clearInterval(timer); }, []);
  return <section><div className="page-head"><div><h1>Agent fleet</h1><div className="sub">Capacity, health, Pi chat, logs, and agent-owned state.</div></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    <div className="card table-wrap"><table><thead><tr><th>Status</th><th>Agent</th><th>Capacity</th><th>Memory</th><th>Last seen</th><th /></tr></thead><tbody>{agents.map((agent) => { const used = Number(agent.telemetry?.capacity_used ?? 0); return <tr key={agent.agent_id}><td><span className={`badge ${agent.online ? "ONLINE" : "OFFLINE"}`}>{agent.online ? "ONLINE" : "OFFLINE"}</span></td><td><b>{agent.name}</b><div className="muted small">{agent.description || "No description"} · {agent.agent_version}</div></td><td><div>{used} / {agent.capacity}</div><div className="meter"><div style={{ width: `${Math.min(100, used / Math.max(1, agent.capacity) * 100)}%` }} /></div></td><td>{formatBytes(agent.telemetry?.rss_bytes)}</td><td>{formatTime(agent.last_seen)}</td><td><button className="sm" onClick={() => manage(agent.agent_id)}>Manage</button></td></tr>; })}</tbody></table>{!agents.length && <div className="empty">No agents registered yet.</div>}</div>
  </section>;
}

function GroupChat() {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [room, setRoom] = useState<Room | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<unknown>(null);
  const names = useMemo(() => Object.fromEntries(agents.map((agent) => [agent.agent_id, agent.name])), [agents]);
  useEffect(() => { Promise.all([api.get<{items: Room[]}>("/rooms"), api.get<{items: Agent[]}>("/agents")]).then(([roomResult, agentResult]) => { setRooms(roomResult.items); setAgents(agentResult.items); setRoom((current) => current ?? roomResult.items.find((item) => item.is_default) ?? null); }).catch(setError); }, []);
  useEffect(() => { if (!room) return; const load = () => api.get<{items: Message[]}>(`/rooms/${room.room_id}/messages`).then((result) => setMessages(result.items)).catch(setError); load(); const timer = setInterval(load, 900); return () => clearInterval(timer); }, [room?.room_id]);
  async function send() { if (!room || !text.trim()) return; try { await api.post(`/rooms/${room.room_id}/messages`, { text }); setText(""); } catch (exception) { setError(exception); } }
  return <section><div className="page-head"><div><h1>Group collaboration</h1><div className="sub">Use @all or @agent-name. Agents can mention one another; guarded relay chains prevent loops.</div></div><button onClick={() => api.post<Room>("/rooms", { name: prompt("Room name") || "Room" }).then(() => location.reload()).catch(setError)}>New room</button></div><ErrorBanner value={error} />
    <div className="chat-layout"><aside className="card room-list">{rooms.map((item) => <button key={item.room_id} className={room?.room_id === item.room_id ? "active" : ""} onClick={() => setRoom(item)}>{item.name}</button>)}</aside><div className="card group-chat"><div className="chat-log">{messages.map((message) => <div className={`msg ${message.author_type === "user" ? "user" : "assistant"}`} key={message.message_id}><small>{message.author_type === "user" ? "You" : names[message.author_id] ?? message.author_id}</small><div>{message.text}</div></div>)}</div><div><div className="mention-row"><button className="chip" onClick={() => setText(`${text}@all `)}>@all</button>{agents.map((agent) => <button className="chip" key={agent.agent_id} onClick={() => setText(`${text}@${agent.name} `)}>@{agent.name}</button>)}</div><div className="chat-input"><textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="@all investigate this together…" /><button className="primary" onClick={send}>Send</button></div></div></div></div>
  </section>;
}

function AgentModels({ agent }: { agent: Agent }) {
  const catalog = modelCatalogFromCapabilities(agent.capabilities);
  const initialSelection = defaultModelSelection(catalog);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [providerId, setProviderId] = useState(initialSelection.provider);
  const selectedProvider = catalog.find((provider) => provider.id === providerId) ?? catalog[0];
  const [authMethod, setAuthMethod] = useState<"api_key" | "oauth">(selectedProvider?.auth[0]?.type ?? "api_key");
  const [secretId, setSecretId] = useState("");
  const [authReady, setAuthReady] = useState(Boolean(selectedProvider?.configured));
  const [flow, setFlow] = useState<LLMAuthFlow | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [profile, setProfile] = useState({ name: "", model: initialSelection.model, base_url: "", api: "", thinking_level: "medium" });
  const availableModels = selectedProvider?.models ?? [];
  const connected = authReady || Boolean(selectedProvider?.configured);
  async function load() {
    try {
      const [profileResult, secretResult] = await Promise.all([
        api.get<{items: Profile[]}>(`/agents/${agent.agent_id}/llm-profiles`),
        api.get<{items: Secret[]}>("/secrets"),
      ]);
      setProfiles(profileResult.items); setSecrets(secretResult.items); setSecretId((current) => current || secretResult.items[0]?.secret_id || "");
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { const selection = defaultModelSelection(catalog); const provider = catalog.find((item) => item.id === selection.provider) ?? catalog[0]; setProviderId(provider?.id ?? ""); setAuthMethod(provider?.auth[0]?.type ?? "api_key"); setAuthReady(Boolean(provider?.configured)); setFlow(null); setProfile({ name: "", model: selection.model, base_url: "", api: "", thinking_level: "medium" }); void load(); }, [agent.agent_id]);
  useEffect(() => {
    if (!flow?.flow_id || ["succeeded", "failed", "cancelled"].includes(flow.status)) return;
    const refresh = () => api.get<LLMAuthFlow>(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}`).then((result) => { setFlow(result); if (result.configured) setAuthReady(true); }).catch(setError);
    const timer = setInterval(refresh, 750); return () => clearInterval(timer);
  }, [agent.agent_id, flow?.flow_id, flow?.status]);
  function chooseProvider(nextId: string) {
    const provider = catalog.find((item) => item.id === nextId);
    setProviderId(nextId); setAuthMethod(provider?.auth[0]?.type ?? "api_key"); setAuthReady(Boolean(provider?.configured)); setFlow(null); setPromptValue(""); setProfile((current) => ({ ...current, model: provider?.models[0]?.id ?? "" }));
  }
  async function startAuthentication() {
    if (!selectedProvider) return;
    try {
      setError(null); setAuthReady(false); setPromptValue("");
      setFlow(await api.post<LLMAuthFlow>(`/agents/${agent.agent_id}/llm-auth`, { provider: selectedProvider.id, auth_method: authMethod, secret_id: authMethod === "api_key" ? secretId : null }));
    } catch (exception) { setError(exception); }
  }
  async function answerPrompt() {
    if (!flow?.prompt) return;
    const value = promptValue || flow.prompt.options?.find((option) => option.id === "device_code")?.id || flow.prompt.options?.[0]?.id || "";
    try { await api.post(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}/input`, { prompt_id: flow.prompt.prompt_id, value }); setPromptValue(""); setFlow({ ...flow, status: "running", prompt: undefined }); }
    catch (exception) { setError(exception); }
  }
  async function createProfile() {
    if (!selectedProvider) return;
    try {
      const created = await api.post<Profile>(`/agents/${agent.agent_id}/llm-profiles`, { ...profile, provider: selectedProvider.id, secret_id: null, base_url: profile.base_url || null, api: profile.api || null });
      await api.put(`/agents/${agent.agent_id}/llm-profile/${created.profile_id}`, {});
      setProfile((current) => ({ ...current, name: "" })); await load();
    }
    catch (exception) { setError(exception); }
  }
  return <div className="stack"><div className="section-head"><div><h2>LLM profiles</h2><p className="muted small">Choose the Pi provider and model used by {agent.name}.</p></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    <div className="llm-wizard"><div className="wizard-step"><div className="step-title"><span>1</span><div><h3>Choose provider</h3><p className="muted small">Providers and capabilities come from this agent's Pi SDK.</p></div></div><div className="field"><label>LLM provider</label><select value={providerId} onChange={(event) => chooseProvider(event.target.value)}>{catalog.map((provider) => <option key={provider.id} value={provider.id}>{provider.name} ({provider.id})</option>)}</select></div>{selectedProvider && !selectedProvider.reported && <div className="banner warn">This is a fallback catalog. Update and reconnect the agent before authenticating.</div>}</div>
      <div className={`wizard-step ${!selectedProvider ? "locked" : ""}`}><div className="step-title"><span>2</span><div><h3>Sign in</h3><p className="muted small">Use one of the authentication methods supported by {selectedProvider?.name ?? "the provider"}.</p></div></div>{selectedProvider && <><div className="field"><label>Authentication method</label><select value={authMethod} onChange={(event) => { setAuthMethod(event.target.value as "api_key" | "oauth"); setFlow(null); }} disabled={!selectedProvider.auth.length}>{selectedProvider.auth.map((method) => <option key={method.type} value={method.type}>{method.type === "api_key" ? "API key" : method.subscription ? "Subscription OAuth" : "OAuth"} — {method.name}</option>)}</select></div>{authMethod === "api_key" && <div className="field"><label>Zidane secret containing the API key</label><select value={secretId} onChange={(event) => setSecretId(event.target.value)}><option value="">Select a secret</option>{secrets.map((item) => <option key={item.secret_id} value={item.secret_id}>{item.name}</option>)}</select>{!secrets.length && <p className="muted small">Create an encrypted Secret in Configuration first.</p>}</div>}<div className="row"><button className="primary" onClick={startAuthentication} disabled={!agent.online || !selectedProvider.reported || !selectedProvider.auth.length || (authMethod === "api_key" && !secretId)}>{connected ? "Sign in again" : "Start sign-in"}</button>{connected && <span className="badge COMPLETED">CONNECTED{selectedProvider.configuredAuthType ? ` · ${selectedProvider.configuredAuthType}` : ""}</span>}</div>{flow && <div className="auth-flow"><div className="spread"><b>Authentication</b><span className={`badge ${flow.status === "succeeded" ? "COMPLETED" : flow.status === "failed" ? "FAILED" : "RUNNING"}`}>{flow.status.toUpperCase().replace("_", " ")}</span></div>{flow.event?.type === "device_code" && <div className="device-code"><p>Open the provider sign-in page and enter this one-time code:</p><code>{flow.event.user_code}</code><a className="btn primary" href={flow.event.verification_uri} target="_blank" rel="noreferrer">Open sign-in page</a></div>}{flow.event?.type === "auth_url" && <div><p>{flow.event.instructions || "Complete sign-in in your browser."}</p><a className="btn primary" href={flow.event.url} target="_blank" rel="noreferrer">Open sign-in page</a></div>}{["info", "progress"].includes(String(flow.event?.type)) && <p>{flow.event?.message}</p>}{flow.prompt && <div className="auth-prompt"><p>{flow.prompt.message}</p>{flow.prompt.type === "select" ? <select value={promptValue || flow.prompt.options?.find((option) => option.id === "device_code")?.id || flow.prompt.options?.[0]?.id || ""} onChange={(event) => setPromptValue(event.target.value)}>{flow.prompt.options?.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select> : <input value={promptValue} placeholder={flow.prompt.placeholder || "Paste the authorization result"} onChange={(event) => setPromptValue(event.target.value)} />}<button onClick={answerPrompt} disabled={flow.prompt.type !== "select" && !promptValue}>Continue</button></div>}{flow.error && <div className="error-text">{flow.error}</div>}{!["succeeded", "failed", "cancelled"].includes(flow.status) && <button className="sm danger" onClick={() => api.del(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}`).then(() => setFlow({ ...flow, status: "cancelled" })).catch(setError)}>Cancel sign-in</button>}</div>}</>}</div>
      <div className={`wizard-step ${!connected ? "locked" : ""}`}><div className="step-title"><span>3</span><div><h3>Choose model</h3><p className="muted small">Model selection unlocks after provider authentication succeeds.</p></div></div>{connected ? <><div className="agent-form"><div className="field full"><label>Profile name</label><input placeholder={`${selectedProvider?.name ?? "LLM"} profile`} value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></div><div className="field"><label>Model</label><select value={profile.model} onChange={(event) => setProfile({ ...profile, model: event.target.value })}>{availableModels.map((model) => <option key={model.id} value={model.id}>{model.name} ({model.id})</option>)}</select></div><div className="field"><label>Reasoning level</label><select value={profile.thinking_level} onChange={(event) => setProfile({ ...profile, thinking_level: event.target.value })}><option>off</option><option>minimal</option><option>low</option><option>medium</option><option>high</option><option>xhigh</option><option>max</option></select></div></div><details><summary>Advanced custom endpoint</summary><div className="row"><input placeholder="Custom base URL (optional)" value={profile.base_url} onChange={(event) => setProfile({ ...profile, base_url: event.target.value })} /><select value={profile.api} onChange={(event) => setProfile({ ...profile, api: event.target.value })}><option value="">Built-in provider</option><option>openai-responses</option><option>openai-completions</option><option>anthropic-messages</option><option>google-generative-ai</option></select></div></details><button className="primary" onClick={createProfile} disabled={!profile.name.trim() || !profile.model}>Save and use profile</button></> : <div className="empty compact">Complete provider sign-in to choose a model.</div>}</div></div>
    <div><h3>Saved profiles</h3>{profiles.map((item) => <div className="resource-row" key={item.profile_id}><div><b>{item.name}</b>{agent.llm_profile_id === item.profile_id && <span className="badge COMPLETED">ACTIVE</span>}<div className="muted">{item.provider} / {item.model} · {item.thinking_level}</div></div><div className="row"><button className="sm" disabled={agent.llm_profile_id === item.profile_id} onClick={() => api.put(`/agents/${agent.agent_id}/llm-profile/${item.profile_id}`, {}).then(load).catch(setError)}>Use</button><button className="sm danger" disabled={agent.llm_profile_id === item.profile_id} onClick={() => api.del(`/agents/${agent.agent_id}/llm-profiles/${item.profile_id}`).then(load).catch(setError)}>Delete</button></div></div>)}{!profiles.length && <div className="empty compact">No LLM profiles configured.</div>}</div>
  </div>;
}

function AgentKnowledge({ agent }: { agent: Agent }) {
  const [sources, setSources] = useState<Knowledge[]>([]); const [secrets, setSecrets] = useState<Secret[]>([]); const [error, setError] = useState<unknown>(null);
  const [source, setSource] = useState({ name: "", kind: "github", url: "", secret_id: "", refresh_minutes: 60 });
  async function load() { try { const [sourceResult, secretResult] = await Promise.all([api.get<{items: Knowledge[]}>(`/agents/${agent.agent_id}/knowledge-sources`), api.get<{items: Secret[]}>("/secrets")]); setSources(sourceResult.items); setSecrets(secretResult.items); } catch (exception) { setError(exception); } }
  useEffect(() => { void load(); }, [agent.agent_id]);
  async function createSource() { try { await api.post(`/agents/${agent.agent_id}/knowledge-sources`, { ...source, secret_id: source.secret_id || null, config: {} }); setSource({ name: "", kind: "github", url: "", secret_id: "", refresh_minutes: 60 }); await load(); } catch (exception) { setError(exception); } }
  return <div className="stack"><div className="section-head"><div><h2>Knowledge sources</h2><p className="muted small">Sources indexed locally and used only by {agent.name}.</p></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} /><div>{sources.map((item) => <div className="resource-row" key={item.source_id}><div><b>{item.name}</b> <span className={`badge ${item.status === "ready" ? "COMPLETED" : item.status === "error" ? "FAILED" : "QUEUED"}`}>{item.status}</span><div className="muted">{item.kind} · {item.document_count} documents{item.last_sync ? ` · synced ${formatTime(item.last_sync)}` : ""}</div>{item.last_error && <div className="error-text">{item.last_error}</div>}</div><div className="row"><button className="sm" onClick={() => api.post(`/agents/${agent.agent_id}/knowledge-sources/${item.source_id}/sync`).then(load).catch(setError)}>Sync</button><button className="sm danger" onClick={() => api.del(`/agents/${agent.agent_id}/knowledge-sources/${item.source_id}`).then(load).catch(setError)}>Delete</button></div></div>)}{!sources.length && <div className="empty compact">No knowledge sources configured.</div>}</div><div className="subcard"><h3>New source</h3><input placeholder="Name" value={source.name} onChange={(event) => setSource({ ...source, name: event.target.value })} /><div className="row"><select value={source.kind} onChange={(event) => setSource({ ...source, kind: event.target.value })}><option>github</option><option>notion</option><option>confluence</option><option>http</option></select><input type="number" min={5} value={source.refresh_minutes} onChange={(event) => setSource({ ...source, refresh_minutes: Number(event.target.value) })} /></div><input placeholder="Source URL" value={source.url} onChange={(event) => setSource({ ...source, url: event.target.value })} /><select value={source.secret_id} onChange={(event) => setSource({ ...source, secret_id: event.target.value })}><option value="">Public/no credential</option>{secrets.map((item) => <option value={item.secret_id} key={item.secret_id}>{item.name}</option>)}</select><button onClick={createSource} disabled={!source.name || !source.url}>Create source</button></div></div>;
}

function AgentTransfer({ agent }: { agent: Agent }) {
  const [exportId, setExportId] = useState("");
  const [importMode, setImportMode] = useState("validate");
  const [error, setError] = useState<unknown>(null);
  async function importArchive(file?: File) {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()); let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 32_768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
      await api.post(`/agents/${agent.agent_id}/imports`, { archive_base64: btoa(binary), mode: importMode });
    } catch (exception) { setError(exception); }
  }
  return <div className="stack"><ErrorBanner value={error} /><div className="subcard"><h2>Export / import {agent.name}</h2><div className="row"><button onClick={() => api.post<{export_id: string}>(`/agents/${agent.agent_id}/export`).then((result) => setExportId(result.export_id)).catch(setError)}>Create export</button>{exportId && <button onClick={() => download(`/agents/${agent.agent_id}/exports/${exportId}`, `${agent.name}.tar.gz`).catch(setError)}>Download when ready</button>}<select value={importMode} onChange={(event) => setImportMode(event.target.value)}><option>validate</option><option>merge</option><option>replace</option></select><label className="btn">Choose archive<input className="hidden" type="file" accept=".gz,.tgz" onChange={(event) => void importArchive(event.target.files?.[0])} /></label></div><p className="muted small">This archive belongs to this agent and contains identity metadata, soul, skills, memory, knowledge, and non-secret configuration. Replace mode overwrites portable state.</p></div></div>;
}

function KeyPills({ values }: { values: Record<string, string> }) {
  const [expanded, setExpanded] = useState(false);
  const keys = Object.keys(values).sort(); const limit = 6;
  if (!keys.length) return <span className="muted">No entries</span>;
  return <div className="key-pills">{(expanded ? keys : keys.slice(0, limit)).map((key) => <span className="chip" key={key}>{key}</span>)}{keys.length > limit && <button className="link sm" onClick={() => setExpanded(!expanded)}>{expanded ? "Show less" : `+${keys.length - limit} more`}</button>}</div>;
}

function ConfigMapEditor({ initial, done, cancel }: { initial?: ConfigMap; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [entries, setEntries] = useState<ConfigEntry[]>(Object.entries(initial?.values ?? {}).map(([key, value]) => ({ key, value })).concat(initial ? [] : [{ key: "", value: "" }]));
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<ConfigEntry>) { setEntries((current) => current.map((entry, entryIndex) => entryIndex === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    setError(null); const clean = entries.map((entry) => ({ key: entry.key.trim(), value: entry.value }));
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    if (clean.some((entry) => !entry.key)) { setError(new Error("Every entry needs a key.")); return; }
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) { setError(new Error("Entry keys must be unique.")); return; }
    try {
      const body = { name: name.trim(), values: Object.fromEntries(clean.map((entry) => [entry.key, entry.value])) };
      if (initial) await api.put(`/config-maps/${initial.config_map_id}`, body); else await api.post("/config-maps", body);
      done();
    } catch (exception) { setError(exception); }
  }
  return <section><div className="page-head"><div><button className="sm" onClick={cancel}>← Configuration</button><h1>{initial ? `Edit ${initial.name}` : "New config map"}</h1><div className="sub">Reusable, non-sensitive key/value settings. Store credentials in Secrets.</div></div><div className="row"><button className="primary" onClick={save}>{initial ? "Save changes" : "Create config map"}</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="card editor-card"><div className="field"><label>Config map name</label><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="runtime-settings" /></div><div className="section-head"><div><h2>Entries</h2><p className="muted small">Add one setting per row. Values may contain multiple lines.</p></div><button className="sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}>+ Add entry</button></div><div className="table-wrap"><table className="entry-table"><thead><tr><th>Key</th><th>Value</th><th /></tr></thead><tbody>{entries.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => update(index, { key: event.target.value })} placeholder="KEY" /></td><td><textarea rows={2} value={entry.value} onChange={(event) => update(index, { value: event.target.value })} placeholder="Value" /></td><td><button className="sm danger" aria-label="Remove entry" onClick={() => setEntries((current) => current.filter((_, entryIndex) => entryIndex !== index))}>Remove</button></td></tr>)}</tbody></table></div>{!entries.length && <div className="empty compact">No entries. Add one or save an empty config map.</div>}</div>
  </section>;
}

function SecretEditor({ initial, done, cancel }: { initial?: Secret; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? ""); const [value, setValue] = useState(""); const [visible, setVisible] = useState(false); const [error, setError] = useState<unknown>(null);
  async function save() {
    setError(null); if (!name.trim()) { setError(new Error("Name is required.")); return; } if (!value) { setError(new Error(initial ? "Enter a replacement value." : "Secret value is required.")); return; }
    try { const body = { name: name.trim(), value }; if (initial) await api.put(`/secrets/${initial.secret_id}`, body); else await api.post("/secrets", body); setValue(""); done(); } catch (exception) { setError(exception); }
  }
  return <section><div className="page-head"><div><button className="sm" onClick={cancel}>← Configuration</button><h1>{initial ? `Replace ${initial.name}` : "New secret"}</h1><div className="sub">Secret values are encrypted at rest and never returned to the browser.</div></div><div className="row"><button className="primary" onClick={save}>{initial ? "Replace secret" : "Create secret"}</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="card editor-card secret-editor"><div className="field"><label>Secret name</label><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="OPENAI_API_KEY" /></div><div className="field"><label>{initial ? "Replacement value" : "Secret value"}</label><div className="value-row"><input type={visible ? "text" : "password"} value={value} onChange={(event) => setValue(event.target.value)} placeholder={initial ? "Enter a new value" : "Enter secret value"} autoComplete="new-password" /><button className="sm" onClick={() => setVisible(!visible)}>{visible ? "Hide" : "Show"}</button><label className="btn sm">Upload file<input className="hidden" type="file" onChange={async (event) => { const file = event.target.files?.[0]; if (file) setValue(await file.text()); event.target.value = ""; }} /></label></div></div><div className="banner warn">The current value cannot be viewed. Editing a secret always replaces its stored value.</div></div>
  </section>;
}

function Configuration() {
  const [maps, setMaps] = useState<ConfigMap[]>([]); const [secrets, setSecrets] = useState<Secret[]>([]);
  const [editingMap, setEditingMap] = useState<ConfigMap | "new" | null>(null); const [editingSecret, setEditingSecret] = useState<Secret | "new" | null>(null); const [error, setError] = useState<unknown>(null);
  async function load() { try { setError(null); const [mapResult, secretResult] = await Promise.all([api.get<{items: ConfigMap[]}>("/config-maps"), api.get<{items: Secret[]}>("/secrets")]); setMaps(mapResult.items); setSecrets(secretResult.items); } catch (exception) { setError(exception); } }
  useEffect(() => { void load(); }, []);
  async function removeMap(item: ConfigMap) { if (!confirm(`Delete config map “${item.name}”? This cannot be undone.`)) return; try { await api.del(`/config-maps/${item.config_map_id}`); await load(); } catch (exception) { setError(exception); } }
  async function removeSecret(item: Secret) { if (!confirm(`Delete secret “${item.name}”? This cannot be undone.`)) return; try { await api.del(`/secrets/${item.secret_id}`); await load(); } catch (exception) { setError(exception); } }
  function saved() { setEditingMap(null); setEditingSecret(null); void load(); }
  if (editingMap) return <ConfigMapEditor initial={editingMap === "new" ? undefined : editingMap} done={saved} cancel={() => setEditingMap(null)} />;
  if (editingSecret) return <SecretEditor initial={editingSecret === "new" ? undefined : editingSecret} done={saved} cancel={() => setEditingSecret(null)} />;
  return <section><div className="page-head"><div><h1>Configuration</h1><div className="sub">Manage reusable non-sensitive settings and encrypted write-only credentials.</div></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    <div className="card"><div className="section-head"><div><h2>Config maps</h2><p className="muted small">Reusable non-sensitive key/value settings.</p></div><button className="primary sm" onClick={() => setEditingMap("new")}>+ New config map</button></div>{maps.length ? <div className="table-wrap"><table><thead><tr><th>Name</th><th>Keys</th><th>Updated</th><th /></tr></thead><tbody>{maps.map((item) => <tr key={item.config_map_id}><td><b>{item.name}</b></td><td><KeyPills values={item.values} /></td><td>{formatTime(item.updated_at)}</td><td><div className="row actions"><button className="sm" onClick={() => setEditingMap(item)}>Edit</button><button className="sm danger" onClick={() => void removeMap(item)}>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No config maps yet.</b><div>Create one to store reusable application settings.</div></div>}</div>
    <div className="card"><div className="section-head"><div><h2>Secrets</h2><p className="muted small">Encrypted credentials whose values are never displayed after creation.</p></div><button className="primary sm" onClick={() => setEditingSecret("new")}>+ New secret</button></div>{secrets.length ? <div className="table-wrap"><table><thead><tr><th>Name</th><th>Protection</th><th>Updated</th><th /></tr></thead><tbody>{secrets.map((item) => <tr key={item.secret_id}><td><b>{item.name}</b></td><td><span className="badge">🔒 Write-only</span></td><td>{formatTime(item.updated_at)}</td><td><div className="row actions"><button className="sm" onClick={() => setEditingSecret(item)}>Replace</button><button className="sm danger" onClick={() => void removeSecret(item)}>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No secrets yet.</b><div>Create one for an LLM or knowledge-source credential.</div></div>}</div>
  </section>;
}

function Account() {
  const [me, setMe] = useState<any>(null);
  const [keys, setKeys] = useState<AgentKey[]>([]);
  const [keyName, setKeyName] = useState("agent-registration");
  const [rawKey, setRawKey] = useState("");
  const [error, setError] = useState<unknown>(null);
  async function load() {
    try {
      const [current, keyResult] = await Promise.all([
        api.get<any>("/users/me"),
        api.get<{items: AgentKey[]}>("/agent-keys"),
      ]);
      setMe(current);
      setKeys(keyResult.items);
    } catch (exception) { setError(exception); }
  }
  async function createKey() {
    try {
      const result = await api.post<{api_key: string}>("/agent-keys", { name: keyName });
      setRawKey(result.api_key); await load();
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { void load(); }, []);
  return <section><div className="page-head"><div><h1>Account</h1><div className="sub">Manage your email identity and agent registration credentials.</div></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    {me && <div className="stat-grid"><div className="stat"><small>Email</small><b>{me.email}</b></div><div className="stat"><small>User ID</small><b className="mono">{me.user_id}</b></div><div className="stat"><small>Created</small><b>{formatTime(me.created)}</b></div><div className="stat"><small>Active registration keys</small><b>{keys.filter((item) => !item.revoked).length}</b></div></div>}
    {rawKey && <div className="banner warn"><b>Copy this key now. It will not be shown again:</b> <code>{rawKey}</code><div className="small">Set it as ZIDANE_AGENT_API_KEY when starting the agent.</div></div>}
    <div className="card"><div className="spread"><div><h2>Agent registration keys</h2><p className="muted small">Agents exchange these account keys for short-lived session credentials when registering.</p></div><div className="row"><input value={keyName} onChange={(event) => setKeyName(event.target.value)} placeholder="Key name" /><button className="primary" onClick={createKey} disabled={!keyName.trim()}>Generate API key</button></div></div><div className="table-wrap"><table><thead><tr><th>Name</th><th>Prefix</th><th>Created</th><th>Status</th><th /></tr></thead><tbody>{keys.map((item) => <tr key={item.key_id}><td>{item.name}</td><td className="mono">{item.prefix}…</td><td>{formatTime(item.created_at)}</td><td><span className={`badge ${item.revoked ? "OFFLINE" : "ONLINE"}`}>{item.revoked ? "REVOKED" : "ACTIVE"}</span></td><td>{!item.revoked && <button className="sm danger" onClick={() => api.del(`/agent-keys/${item.key_id}`).then(load).catch(setError)}>Revoke</button>}</td></tr>)}</tbody></table></div>{!keys.length && <div className="empty">No registration keys yet.</div>}</div>
  </section>;
}

function App() {
  const [authenticated, setAuthenticated] = useState(isAuthenticated());
  const [page, setPage] = useState(() => location.hash.replace(/^#\/?/, "") || "fleet");
  useEffect(() => { const changed = () => setPage(location.hash.replace(/^#\/?/, "") || "fleet"); addEventListener("hashchange", changed); return () => removeEventListener("hashchange", changed); }, []);
  function navigate(route: string) { setPage(route); location.hash = route; }
  if (!authenticated) return <Login ready={() => setAuthenticated(true)} />;
  const agentRoute = /^agents\/([^/]+)\/([^/]+)$/.exec(page);
  const pages: Record<string, JSX.Element> = { fleet: <Fleet manage={(agentId) => navigate(`agents/${agentId}/overview`)} />, chat: <GroupChat />, state: <Configuration />, account: <Account /> };
  const content = agentRoute ? <AgentPage agentId={agentRoute[1]} section={agentRoute[2]} navigate={navigate} /> : pages[page] ?? pages.fleet;
  return <div className="app"><nav className="sidebar"><div className="brand">zi<span>dane</span></div>{[["fleet", "Agent fleet"], ["chat", "Group chat"], ["state", "Configuration"], ["account", "Account"]].map(([key, label]) => <button key={key} className={`nav-link ${(page === key || (key === "fleet" && Boolean(agentRoute))) ? "active" : ""}`} onClick={() => navigate(key)}>{label}</button>)}<div className="sidebar-footer"><button onClick={() => logout().then(() => setAuthenticated(false))}>Sign out</button></div></nav><main className="main">{content}</main></div>;
}

createRoot(document.getElementById("root")!).render(<App />);
