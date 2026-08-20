import { Fragment, FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { AgentConfigs, AgentSecrets, AgentSkills } from "./components/agentStorage";
import { api, download, downloadPost, isAuthenticated, login, logout, signup } from "./lib/api";
import { MentionToken, applyMention, mentionMatches, mentionToken } from "./lib/mentions";
import { avatarTone, clockTime, dayLabel, initials, opensNewDay, sameBlock } from "./lib/chatFormat";
import { defaultModelSelection, modelCatalogFromCapabilities } from "./lib/modelCatalog";
import { DEFAULT_SCOPE, Scope, describeScope, toggleAgent, visibleToAgent } from "./lib/scope";
import { Markdown } from "./lib/markdown";
import { Turn, conversationFromEvents } from "./lib/conversation";

type Agent = {
  agent_id: string; name: string; agent_version: string; description: string;
  capacity: number; status: string; online: boolean; last_seen: number;
  capabilities: Record<string, unknown>; telemetry?: Record<string, any>;
  chat_conversation_id?: string;
};
type Secret = Scope & { secret_id: string; name: string; keys: string[]; entry_count: number; updated_at: number };
type ConfigMap = Scope & { config_map_id: string; name: string; values: Record<string, string>; updated_at: number };
type ConfigEntry = { key: string; value: string };
// `stored` is the key this row was loaded under. A blank row still sitting on that key
// is sent as null, which keeps the value the browser is never allowed to read back;
// renaming the key makes it a new entry that needs a value of its own.
type SecretEntry = { key: string; value: string; stored?: string };
const keptEntry = (entry: SecretEntry) => !entry.value && entry.stored === entry.key;
type Profile = {
  profile_id: string; name: string; provider: string; model: string;
  secret_name?: string | null; secret_key?: string | null; base_url?: string; api?: string;
  thinking_level: string; tools: string[]; is_default: boolean;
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
type AccountSkill = Scope & { skill_id: string; name: string; size_bytes: number; updated_at: number };
type AccountSkillDetail = AccountSkill & { content: string };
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

/** One entry in a chat stream, already resolved to who said it and when. */
type Post = { id: string; author: string; time: number; body: ReactNode };

function Avatar({ name, size }: { name: string; size?: "sm" }) {
  const broadcast = name === "all";
  return <span className={`chat-avatar ${size ?? ""} ${broadcast ? "all" : `tone-${avatarTone(name)}`}`}>
    {broadcast ? "@" : initials(name)}
  </span>;
}

/** The flat transcript: a block per speaker, a divider per day. */
function ChatStream({ posts, empty, streamRef, onScroll }: { posts: Post[]; empty: ReactNode; streamRef?: React.Ref<HTMLDivElement>; onScroll?: () => void }) {
  if (!posts.length) return <div className="chat-stream" ref={streamRef} onScroll={onScroll}><div className="chat-blank">{empty}</div></div>;
  return <div className="chat-stream" ref={streamRef} onScroll={onScroll}>
    {posts.map((post, index) => {
      const previous = posts[index - 1];
      const divider = opensNewDay(previous?.time, post.time);
      // A day divider always restarts the block, whoever spoke last.
      const grouped = !divider && sameBlock(previous, post);
      return <Fragment key={post.id}>
        {divider && <div className="chat-day"><span>{dayLabel(post.time)}</span></div>}
        <div className={`chat-msg ${grouped ? "grouped" : ""}`}>
          <div className="chat-gutter">{grouped ? <span className="chat-hover-time">{clockTime(post.time)}</span> : <Avatar name={post.author} />}</div>
          <div>
            {!grouped && <div className="chat-meta"><span className="chat-author">{post.author}</span><span className="chat-time">{clockTime(post.time)}</span></div>}
            {post.body}
          </div>
        </div>
      </Fragment>;
    })}
  </div>;
}

function ChatHeader({ title, hash, topic, badge, actions }: { title: string; hash?: boolean; topic: string; badge?: ReactNode; actions?: ReactNode }) {
  return <header className="chat-header">
    <div><h2>{hash && <span className="hash">#</span>}{title}{badge}</h2><p className="topic">{topic}</p></div>
    <div className="row">{actions}</div>
  </header>;
}

/** The bordered composer box: textarea above, hint and Send below. */
function Composer({ value, setValue, onSend, disabled, placeholder, hint, extra, inputRef, onKeyDown, onCaret, onBlur }: {
  value: string; setValue: (next: string) => void; onSend: () => void; disabled?: boolean;
  placeholder: string; hint: ReactNode; extra?: ReactNode;
  inputRef?: React.Ref<HTMLTextAreaElement>;
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onCaret?: (value: string, caret: number) => void;
  onBlur?: () => void;
}) {
  return <div className="chat-composer">
    {extra}
    <div className="composer-box">
      <textarea ref={inputRef} value={value} placeholder={placeholder}
        onChange={(event) => { setValue(event.target.value); onCaret?.(event.target.value, event.target.selectionStart); }}
        onClick={(event) => onCaret?.(value, event.currentTarget.selectionStart)}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (onKeyDown) { onKeyDown(event); if (event.defaultPrevented) return; }
          if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); onSend(); }
        }} />
      <div className="composer-bar"><span className="composer-hint">{hint}</span><button className="primary sm" onClick={onSend} disabled={disabled || !value.trim()}>Send</button></div>
    </div>
  </div>;
}

function AgentChat({ agent, heading, action }: { agent: Agent; heading?: string; action?: ReactNode }) {
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [conversation, setConversation] = useState(agent.chat_conversation_id ?? "");
  const [error, setError] = useState<unknown>(null);
  const log = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  // The agent record is the authority, but a send or reset knows the new id first.
  useEffect(() => { setConversation((current) => current || agent.chat_conversation_id || ""); }, [agent.chat_conversation_id]);
  useEffect(() => {
    let live = true;
    const refresh = () => api.get<{items: any[]}>(`/agents/${agent.agent_id}/events?limit=800`)
      .then((result) => { if (live) { setTurns(conversationFromEvents(result.items, conversation || undefined)); setLoaded(true); } })
      .catch((exception) => { if (live) setError(exception); });
    refresh();
    const timer = setInterval(refresh, 900);
    return () => { live = false; clearInterval(timer); };
  }, [agent.agent_id, conversation]);
  // Follow the stream, unless the reader has scrolled up to read something.
  useEffect(() => { if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [turns]);
  function trackScroll() {
    const node = log.current;
    if (node) pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
  }
  async function send() {
    if (!text.trim()) return;
    try {
      setError(null);
      const result = await api.post<{delivery_id: string; conversation_id: string}>(`/agents/${agent.agent_id}/prompts`, { text });
      setConversation(result.conversation_id);
      setText("");
      pinned.current = true;
      setTurns((current) => [...current, { delivery_id: `pending-${Date.now()}`, prompt: text, answer: "", status: "running", created: Date.now() / 1000 }]);
    } catch (exception) { setError(exception); }
  }
  async function reset() {
    if (turns.length && !confirm(`Start a new conversation with ${agent.name}? It keeps its skills, memory, and knowledge, but forgets this exchange.`)) return;
    try {
      setError(null);
      const result = await api.post<{conversation_id: string}>(`/agents/${agent.agent_id}/chat/reset`);
      setTurns([]); setConversation(result.conversation_id);
    } catch (exception) { setError(exception); }
  }
  // Each turn is two posts: the prompt, then whatever came back for it.
  const posts: Post[] = turns.flatMap((turn) => [
    { id: `${turn.delivery_id}-ask`, author: "You", time: turn.created, body: <div className="chat-text">{turn.prompt || <span className="muted">(prompt no longer retained)</span>}</div> },
    { id: `${turn.delivery_id}-reply`, author: agent.name, time: turn.created, body: <div className="chat-text">
      {turn.answer ? <Markdown text={turn.answer} /> : <span className="muted">{turn.status === "running" ? "Working…" : "No text in this reply."}</span>}
      {turn.status !== "running" && turn.status !== "completed" && <div className="chat-status"><span className={`badge ${turn.status === "cancelled" ? "QUEUED" : "FAILED"}`}>{turn.status}</span>{turn.error && <span className="error-text">{turn.error}</span>}</div>}
    </div> },
  ]);

  return <section className="card chat-main">
    <ChatHeader title={heading ?? "Chat"} topic="One continuing Pi session. Durable memory outlives a reset; this exchange does not."
      badge={<span className={`badge ${agent.online ? "ONLINE" : "OFFLINE"}`}>{agent.online ? "ONLINE" : "OFFLINE"}</span>}
      actions={<>{action}<button className="sm" onClick={() => void reset()} disabled={!loaded}>New conversation</button></>} />
    <ChatStream posts={posts} streamRef={log} onScroll={trackScroll}
      empty={loaded ? <>No conversation with <b>{agent.name}</b> yet. Send a prompt to start a Pi session.</> : "Loading…"} />
    <div><ErrorBanner value={error} />
      <Composer value={text} setValue={setText} onSend={() => void send()} disabled={!agent.online}
        placeholder={`Message ${agent.name}`}
        hint={agent.online ? <><b>Enter</b> sends · <b>Shift+Enter</b> adds a line</> : "Agent is offline"} />
    </div>
  </section>;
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
  const signedIn = modelCatalogFromCapabilities(agent.capabilities).filter((provider) => provider.configured);
  return <div className="stack"><ErrorBanner value={error} />
    <div className="stat-grid monitor-stats"><div className="stat"><small>Sessions</small><b>{current.capacity_used ?? 0} / {current.capacity ?? agent.capacity}</b></div><div className="stat"><small>Memory RSS</small><b>{formatBytes(current.rss_bytes)}</b></div><div className="stat"><small>Uptime</small><b>{Math.round(current.uptime_seconds ?? 0)}s</b></div><div className="stat"><small>Heartbeat</small><b>{formatTime(current.observed_at)}</b></div><div className="stat"><small>LLM</small><b>{signedIn.length ? "Signed in" : "Not signed in"}</b>{signedIn.length > 0 && <div className="muted small">{signedIn.map((provider) => provider.name).join(", ")}</div>}</div></div>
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
  const sections = [["overview", "Profile"], ["monitor", "Monitor"], ["skills", "Skills"], ["config", "Config"], ["secrets", "Secrets"], ["memory", "Memory"], ["models", "Models"], ["knowledge", "Knowledge"], ["transfer", "Migration"]];
  const active = sections.some(([key]) => key === section) ? section : "overview";
  useEffect(() => { const load = () => api.get<Agent>(`/agents/${agentId}`).then(setAgent).catch(setError); load(); const timer = setInterval(load, 4000); return () => clearInterval(timer); }, [agentId]);
  if (error && !agent) return <section><button onClick={() => navigate("fleet")}>← Agents</button><ErrorBanner value={error} /></section>;
  if (!agent) return <section><div className="empty">Loading agent…</div></section>;
  const content = active === "overview" ? <AgentOverview agent={agent} updated={setAgent} /> : active === "monitor" ? <AgentMonitor agent={agent} /> : active === "skills" ? <AgentSkills agent={agent} /> : active === "config" ? <AgentConfigs agent={agent} /> : active === "secrets" ? <AgentSecrets agent={agent} /> : active === "memory" ? <AgentMemory agent={agent} /> : active === "models" ? <AgentModels agent={agent} /> : active === "knowledge" ? <AgentKnowledge agent={agent} /> : <AgentTransfer agent={agent} />;
  return <section><div className="page-head agent-head"><div><button className="sm" onClick={() => navigate("fleet")}>← Agents</button><h1>{agent.name}</h1><div className="sub"><span className={`badge ${agent.online ? "ONLINE" : "OFFLINE"}`}>{agent.online ? "ONLINE" : "OFFLINE"}</span> <span className="mono">{agent.agent_id}</span></div></div><button onClick={() => api.get<Agent>(`/agents/${agentId}`).then(setAgent).catch(setError)}>Refresh</button></div><ErrorBanner value={error} /><div className="agent-page-layout"><aside className="card agent-section-nav">{sections.map(([key, label]) => <button key={key} className={active === key ? "active" : ""} onClick={() => navigate(`agents/${agentId}/${key}`)}>{label}</button>)}</aside><article className="card agent-section-content">{content}</article></div></section>;
}

function Fleet({ manage }: { manage: (agentId: string) => void }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<unknown>(null);
  const load = () => api.get<{items: Agent[]}>("/agents").then((result) => setAgents(result.items)).catch(setError);
  useEffect(() => { load(); const timer = setInterval(load, 4000); return () => clearInterval(timer); }, []);
  return <section><div className="page-head"><div><h1>Agents</h1><div className="sub">Capacity, health, Pi chat, logs, and agent-owned state.</div></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    <div className="card table-wrap"><table><thead><tr><th>Status</th><th>Agent</th><th>Capacity</th><th>Memory</th><th>Last seen</th><th /></tr></thead><tbody>{agents.map((agent) => { const used = Number(agent.telemetry?.capacity_used ?? 0); return <tr key={agent.agent_id}><td><span className={`badge ${agent.online ? "ONLINE" : "OFFLINE"}`}>{agent.online ? "ONLINE" : "OFFLINE"}</span></td><td><b>{agent.name}</b><div className="muted small">{agent.description || "No description"} · {agent.agent_version}</div></td><td><div>{used} / {agent.capacity}</div><div className="meter"><div style={{ width: `${Math.min(100, used / Math.max(1, agent.capacity) * 100)}%` }} /></div></td><td>{formatBytes(agent.telemetry?.rss_bytes)}</td><td>{formatTime(agent.last_seen)}</td><td><button className="sm" onClick={() => manage(agent.agent_id)}>Manage</button></td></tr>; })}</tbody></table>{!agents.length && <div className="empty">No agents registered yet.</div>}</div>
  </section>;
}

type ChatTarget = { kind: "room"; id: string } | { kind: "agent"; id: string };

// A search box only earns its space once the two lists stop fitting at a glance.
const SEARCHABLE_AT = 8;

function RoomChat({ room, agents }: { room: Room; agents: Agent[] }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [mention, setMention] = useState<MentionToken | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const restoreCaret = useRef<number | null>(null);
  const log = useRef<HTMLDivElement | null>(null);
  const names = useMemo(() => Object.fromEntries(agents.map((agent) => [agent.agent_id, agent.name])), [agents]);
  const matches = useMemo(() => mentionMatches(mention, agents.map((agent) => agent.name)), [mention, agents]);

  useEffect(() => { setText(""); setMention(null); setMessages([]); }, [room.room_id]);
  useEffect(() => {
    const load = () => api.get<{items: Message[]}>(`/rooms/${room.room_id}/messages`).then((result) => setMessages(result.items)).catch(setError);
    load();
    const timer = setInterval(load, 900);
    return () => clearInterval(timer);
  }, [room.room_id]);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [messages]);
  // A completion rewrites the text around the caret, so put the caret back after it.
  useEffect(() => {
    if (restoreCaret.current === null || !input.current) return;
    input.current.focus();
    input.current.setSelectionRange(restoreCaret.current, restoreCaret.current);
    restoreCaret.current = null;
  }, [text]);

  function trackCaret(value: string, caret: number) {
    setMention(mentionToken(value, caret));
    setHighlight(0);
  }

  function complete(name: string) {
    if (!mention || !input.current) return;
    const applied = applyMention(text, mention, input.current.selectionStart, name);
    restoreCaret.current = applied.caret;
    setText(applied.text);
    setMention(null);
  }

  async function send() {
    if (!text.trim()) return;
    try { await api.post(`/rooms/${room.room_id}/messages`, { text }); setText(""); setMention(null); }
    catch (exception) { setError(exception); }
  }

  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (mention && matches.length) {
      if (event.key === "ArrowDown") { event.preventDefault(); setHighlight((current) => (current + 1) % matches.length); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setHighlight((current) => (current - 1 + matches.length) % matches.length); return; }
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); complete(matches[highlight] ?? matches[0]); return; }
      if (event.key === "Escape") { event.preventDefault(); setMention(null); return; }
    }
  }

  const posts: Post[] = messages.map((message) => ({
    id: message.message_id,
    author: message.author_type === "user" ? "You" : names[message.author_id] ?? message.author_id,
    time: message.created,
    body: <div className="chat-text">{message.text}</div>,
  }));

  const menu = mention && matches.length > 0 ? <ul className="mention-menu">{matches.map((name, index) => <li key={name}>
    {/* onMouseDown, not onClick: a click blurs the textarea first and would close this. */}
    <button className={index === highlight ? "active" : ""} onMouseDown={(event) => { event.preventDefault(); complete(name); }}>
      <Avatar name={name} size="sm" />
      <span className="name">@{name}</span>
      <span className="hint">{name === "all" ? "every agent in the room" : agents.find((agent) => agent.name === name)?.online ? "online" : "offline"}</span>
    </button>
  </li>)}</ul> : null;

  return <section className="card chat-main">
    <ChatHeader title={room.name} hash topic={`${agents.length} agent${agents.length === 1 ? "" : "s"} reachable — mention @all or an agent by name to dispatch.`} />
    <ChatStream posts={posts} streamRef={log} empty={<>Nothing said in <b>#{room.name}</b> yet.</>} />
    <div><ErrorBanner value={error} />
      <Composer value={text} setValue={setText} onSend={() => void send()} inputRef={input} extra={menu}
        onCaret={trackCaret} onKeyDown={keyDown} onBlur={() => setMention(null)}
        placeholder={`Message #${room.name}`}
        hint={<><b>@</b> mentions · <b>Enter</b> sends · <b>Shift+Enter</b> adds a line</>} />
    </div>
  </section>;
}

function Chat({ manage }: { manage: (agentId: string) => void }) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [target, setTarget] = useState<ChatTarget | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    const load = () => Promise.all([api.get<{items: Room[]}>("/rooms"), api.get<{items: Agent[]}>("/agents")])
      .then(([roomResult, agentResult]) => {
        if (!live) return;
        setRooms(roomResult.items); setAgents(agentResult.items);
        setTarget((current) => {
          if (current) return current;
          const fallback = roomResult.items.find((item) => item.is_default) ?? roomResult.items[0];
          return fallback ? { kind: "room", id: fallback.room_id } : null;
        });
      })
      .catch((exception) => { if (live) setError(exception); });
    load();
    // Slow poll: this only keeps the roster and its presence dots honest.
    const timer = setInterval(load, 5_000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  async function createRoom() {
    const name = prompt("Room name");
    if (!name) return;
    try {
      const created = await api.post<Room>("/rooms", { name });
      setRooms((current) => [...current, created]);
      setTarget({ kind: "room", id: created.room_id });
    } catch (exception) { setError(exception); }
  }

  const filter = query.trim().toLowerCase();
  const shownRooms = rooms.filter((item) => !filter || item.name.toLowerCase().includes(filter));
  const shownAgents = agents.filter((item) => !filter || item.name.toLowerCase().includes(filter));
  const activeRoom = target?.kind === "room" ? rooms.find((item) => item.room_id === target.id) ?? null : null;
  const activeAgent = target?.kind === "agent" ? agents.find((item) => item.agent_id === target.id) ?? null : null;

  return <section><div className="page-head"><div><h1>Chat</h1><div className="sub">Rooms relay between agents with @all or @agent-name; picking an agent opens a direct conversation with just that one.</div></div><button onClick={() => void createRoom()}>New room</button></div><ErrorBanner value={error} />
    <div className="chat-shell">
      <aside className="card chat-rail">
        {rooms.length + agents.length > SEARCHABLE_AT && <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" />}
        <div className="rail-heading"><span>Rooms</span><span className="count">{shownRooms.length}</span></div>
        {shownRooms.map((item) => <button key={item.room_id} className={`rail-item ${activeRoom?.room_id === item.room_id ? "active" : ""}`} onClick={() => setTarget({ kind: "room", id: item.room_id })}><span className="hash">#</span><span className="label">{item.name}</span></button>)}
        {!shownRooms.length && <div className="rail-empty">{filter ? "No matching room." : "No rooms yet."}</div>}
        <div className="rail-heading"><span>Direct messages</span><span className="count">{shownAgents.length}</span></div>
        {shownAgents.map((item) => <button key={item.agent_id} className={`rail-item ${activeAgent?.agent_id === item.agent_id ? "active" : ""}`} onClick={() => setTarget({ kind: "agent", id: item.agent_id })}><span className={`dot ${item.online ? "ONLINE" : "OFFLINE"}`} /><span className="label">{item.name}</span></button>)}
        {!shownAgents.length && <div className="rail-empty">{filter ? "No matching agent." : "No agents registered."}</div>}
      </aside>
      {activeRoom ? <RoomChat key={activeRoom.room_id} room={activeRoom} agents={agents} />
        : activeAgent ? <AgentChat key={activeAgent.agent_id} agent={activeAgent} heading={activeAgent.name} action={<button className="sm" onClick={() => manage(activeAgent.agent_id)}>Manage</button>} />
        : <div className="card chat-main"><div className="chat-blank">Pick a room or an agent on the left to start talking.</div></div>}
    </div>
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
  const [secretKey, setSecretKey] = useState("");
  const [authReady, setAuthReady] = useState(Boolean(selectedProvider?.configured));
  const [flow, setFlow] = useState<LLMAuthFlow | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [profile, setProfile] = useState({ name: "", model: initialSelection.model, base_url: "", api: "", thinking_level: "medium" });
  const availableModels = selectedProvider?.models ?? [];
  const chosenSecret = secrets.find((item) => item.secret_id === secretId);
  const connected = authReady || Boolean(selectedProvider?.configured);
  async function load() {
    try {
      const [profileResult, secretResult] = await Promise.all([
        api.get<{items: Profile[]}>(`/agents/${agent.agent_id}/llm-profiles`),
        api.get<{items: Secret[]}>("/secrets"),
      ]);
      const usable = secretResult.items.filter((item) => visibleToAgent(item, agent.agent_id) && item.entry_count);
      setProfiles(profileResult.items); setSecrets(usable); setSecretId((current) => current || usable[0]?.secret_id || "");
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
      setFlow(await api.post<LLMAuthFlow>(`/agents/${agent.agent_id}/llm-auth`, { provider: selectedProvider.id, auth_method: authMethod, secret_id: authMethod === "api_key" ? secretId : null, secret_key: authMethod === "api_key" ? (secretKey || chosenSecret?.keys[0] || null) : null }));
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
      await api.post<Profile>(`/agents/${agent.agent_id}/llm-profiles`, { ...profile, provider: selectedProvider.id, base_url: profile.base_url || null, api: profile.api || null, set_default: true });
      setProfile((current) => ({ ...current, name: "" })); await load();
    }
    catch (exception) { setError(exception); }
  }
  return <div className="stack"><div className="section-head"><div><h2>LLM profiles</h2><p className="muted small">Choose the Pi provider and model used by {agent.name}.</p></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    <div className="llm-wizard"><div className="wizard-step"><div className="step-title"><span>1</span><div><h3>Choose provider</h3><p className="muted small">Providers and capabilities come from this agent's Pi SDK.</p></div></div><div className="field"><label>LLM provider</label><select value={providerId} onChange={(event) => chooseProvider(event.target.value)}>{catalog.map((provider) => <option key={provider.id} value={provider.id}>{provider.name} ({provider.id})</option>)}</select></div>{selectedProvider && !selectedProvider.reported && <div className="banner warn">This is a fallback catalog. Update and reconnect the agent before authenticating.</div>}</div>
      <div className={`wizard-step ${!selectedProvider ? "locked" : ""}`}><div className="step-title"><span>2</span><div><h3>Sign in</h3><p className="muted small">Use one of the authentication methods supported by {selectedProvider?.name ?? "the provider"}.</p></div></div>{selectedProvider && <><div className="field"><label>Authentication method</label><select value={authMethod} onChange={(event) => { setAuthMethod(event.target.value as "api_key" | "oauth"); setFlow(null); }} disabled={!selectedProvider.auth.length}>{selectedProvider.auth.map((method) => <option key={method.type} value={method.type}>{method.type === "api_key" ? "API key" : method.subscription ? "Subscription OAuth" : "OAuth"} — {method.name}</option>)}</select></div>{authMethod === "api_key" && <div className="field"><label>Zidane secret containing the API key</label><div className="row"><select value={secretId} onChange={(event) => { setSecretId(event.target.value); setSecretKey(""); }}><option value="">Select a secret</option>{secrets.map((item) => <option key={item.secret_id} value={item.secret_id}>{item.name}</option>)}</select><select value={secretKey || chosenSecret?.keys[0] || ""} onChange={(event) => setSecretKey(event.target.value)} disabled={!chosenSecret}>{(chosenSecret?.keys ?? []).map((key) => <option key={key} value={key}>{key}</option>)}</select></div>{!secrets.length && <p className="muted small">Create a Secret in Configuration and make it visible to this agent first.</p>}</div>}<div className="row"><button className="primary" onClick={startAuthentication} disabled={!agent.online || !selectedProvider.reported || !selectedProvider.auth.length || (authMethod === "api_key" && !secretId)}>{connected ? "Sign in again" : "Start sign-in"}</button>{connected && <span className="badge COMPLETED">CONNECTED{selectedProvider.configuredAuthType ? ` · ${selectedProvider.configuredAuthType}` : ""}</span>}</div>{flow && <div className="auth-flow"><div className="spread"><b>Authentication</b><span className={`badge ${flow.status === "succeeded" ? "COMPLETED" : flow.status === "failed" ? "FAILED" : "RUNNING"}`}>{flow.status.toUpperCase().replace("_", " ")}</span></div>{flow.event?.type === "device_code" && <div className="device-code"><p>Open the provider sign-in page and enter this one-time code:</p><code>{flow.event.user_code}</code><a className="btn primary" href={flow.event.verification_uri} target="_blank" rel="noreferrer">Open sign-in page</a></div>}{flow.event?.type === "auth_url" && <div><p>{flow.event.instructions || "Complete sign-in in your browser."}</p><a className="btn primary" href={flow.event.url} target="_blank" rel="noreferrer">Open sign-in page</a></div>}{["info", "progress"].includes(String(flow.event?.type)) && <p>{flow.event?.message}</p>}{flow.prompt && <div className="auth-prompt"><p>{flow.prompt.message}</p>{flow.prompt.type === "select" ? <select value={promptValue || flow.prompt.options?.find((option) => option.id === "device_code")?.id || flow.prompt.options?.[0]?.id || ""} onChange={(event) => setPromptValue(event.target.value)}>{flow.prompt.options?.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select> : <input value={promptValue} placeholder={flow.prompt.placeholder || "Paste the authorization result"} onChange={(event) => setPromptValue(event.target.value)} />}<button onClick={answerPrompt} disabled={flow.prompt.type !== "select" && !promptValue}>Continue</button></div>}{flow.error && <div className="error-text">{flow.error}</div>}{!["succeeded", "failed", "cancelled"].includes(flow.status) && <button className="sm danger" onClick={() => api.del(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}`).then(() => setFlow({ ...flow, status: "cancelled" })).catch(setError)}>Cancel sign-in</button>}</div>}</>}</div>
      <div className={`wizard-step ${!connected ? "locked" : ""}`}><div className="step-title"><span>3</span><div><h3>Choose model</h3><p className="muted small">Model selection unlocks after provider authentication succeeds.</p></div></div>{connected ? <><div className="agent-form"><div className="field full"><label>Profile name</label><input placeholder={`${selectedProvider?.name ?? "LLM"} profile`} value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></div><div className="field"><label>Model</label><select value={profile.model} onChange={(event) => setProfile({ ...profile, model: event.target.value })}>{availableModels.map((model) => <option key={model.id} value={model.id}>{model.name} ({model.id})</option>)}</select></div><div className="field"><label>Reasoning level</label><select value={profile.thinking_level} onChange={(event) => setProfile({ ...profile, thinking_level: event.target.value })}><option>off</option><option>minimal</option><option>low</option><option>medium</option><option>high</option><option>xhigh</option><option>max</option></select></div></div><details><summary>Advanced custom endpoint</summary><div className="row"><input placeholder="Custom base URL (optional)" value={profile.base_url} onChange={(event) => setProfile({ ...profile, base_url: event.target.value })} /><select value={profile.api} onChange={(event) => setProfile({ ...profile, api: event.target.value })}><option value="">Built-in provider</option><option>openai-responses</option><option>openai-completions</option><option>anthropic-messages</option><option>google-generative-ai</option></select></div></details><button className="primary" onClick={createProfile} disabled={!profile.name.trim() || !profile.model}>Save and use profile</button></> : <div className="empty compact">Complete provider sign-in to choose a model.</div>}</div></div>
    <div><h3>Saved profiles</h3>{profiles.map((item) => <div className="resource-row" key={item.profile_id}><div><b>{item.name}</b>{item.is_default && <span className="badge COMPLETED">ACTIVE</span>}<div className="muted">{item.provider} / {item.model} · {item.thinking_level}</div></div><div className="row"><button className="sm" disabled={item.is_default} onClick={() => api.put(`/agents/${agent.agent_id}/llm-profile/${item.profile_id}`, {}).then(load).catch(setError)}>Use</button><button className="sm danger" disabled={item.is_default} onClick={() => api.del(`/agents/${agent.agent_id}/llm-profiles/${item.profile_id}`).then(load).catch(setError)}>Delete</button></div></div>)}{!profiles.length && <div className="empty compact">No LLM profiles configured.</div>}</div>
  </div>;
}

function AgentKnowledge({ agent }: { agent: Agent }) {
  const [sources, setSources] = useState<Knowledge[]>([]); const [secrets, setSecrets] = useState<Secret[]>([]); const [error, setError] = useState<unknown>(null);
  const [source, setSource] = useState({ name: "", kind: "github", url: "", secret_id: "", secret_key: "", refresh_minutes: 60 });
  const chosenSecret = secrets.find((item) => item.secret_id === source.secret_id);
  async function load() { try { const [sourceResult, secretResult] = await Promise.all([api.get<{items: Knowledge[]}>(`/agents/${agent.agent_id}/knowledge-sources`), api.get<{items: Secret[]}>("/secrets")]); setSources(sourceResult.items); setSecrets(secretResult.items.filter((item) => visibleToAgent(item, agent.agent_id) && item.entry_count)); } catch (exception) { setError(exception); } }
  useEffect(() => { void load(); }, [agent.agent_id]);
  async function createSource() { try { await api.post(`/agents/${agent.agent_id}/knowledge-sources`, { ...source, secret_id: source.secret_id || null, secret_key: source.secret_id ? (source.secret_key || chosenSecret?.keys[0] || null) : null, config: {} }); setSource({ name: "", kind: "github", url: "", secret_id: "", secret_key: "", refresh_minutes: 60 }); await load(); } catch (exception) { setError(exception); } }
  return <div className="stack"><div className="section-head"><div><h2>Knowledge sources</h2><p className="muted small">Sources indexed locally and used only by {agent.name}.</p></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} /><div>{sources.map((item) => <div className="resource-row" key={item.source_id}><div><b>{item.name}</b> <span className={`badge ${item.status === "ready" ? "COMPLETED" : item.status === "error" ? "FAILED" : "QUEUED"}`}>{item.status}</span><div className="muted">{item.kind} · {item.document_count} documents{item.last_sync ? ` · synced ${formatTime(item.last_sync)}` : ""}</div>{item.last_error && <div className="error-text">{item.last_error}</div>}</div><div className="row"><button className="sm" onClick={() => api.post(`/agents/${agent.agent_id}/knowledge-sources/${item.source_id}/sync`).then(load).catch(setError)}>Sync</button><button className="sm danger" onClick={() => api.del(`/agents/${agent.agent_id}/knowledge-sources/${item.source_id}`).then(load).catch(setError)}>Delete</button></div></div>)}{!sources.length && <div className="empty compact">No knowledge sources configured.</div>}</div><div className="subcard"><h3>New source</h3><input placeholder="Name" value={source.name} onChange={(event) => setSource({ ...source, name: event.target.value })} /><div className="row"><select value={source.kind} onChange={(event) => setSource({ ...source, kind: event.target.value })}><option>github</option><option>notion</option><option>confluence</option><option>http</option></select><input type="number" min={5} value={source.refresh_minutes} onChange={(event) => setSource({ ...source, refresh_minutes: Number(event.target.value) })} /></div><input placeholder="Source URL" value={source.url} onChange={(event) => setSource({ ...source, url: event.target.value })} /><div className="row"><select value={source.secret_id} onChange={(event) => setSource({ ...source, secret_id: event.target.value, secret_key: "" })}><option value="">Public/no credential</option>{secrets.map((item) => <option value={item.secret_id} key={item.secret_id}>{item.name}</option>)}</select><select value={source.secret_key || chosenSecret?.keys[0] || ""} onChange={(event) => setSource({ ...source, secret_key: event.target.value })} disabled={!chosenSecret}>{(chosenSecret?.keys ?? []).map((key) => <option key={key} value={key}>{key}</option>)}</select></div><button onClick={createSource} disabled={!source.name || !source.url}>Create source</button></div></div>;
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
  return <div className="stack"><ErrorBanner value={error} /><div className="subcard"><h2>Migrate {agent.name}</h2><div className="row"><button onClick={() => api.post<{export_id: string}>(`/agents/${agent.agent_id}/export`).then((result) => setExportId(result.export_id)).catch(setError)}>Create export</button>{exportId && <button onClick={() => download(`/agents/${agent.agent_id}/exports/${exportId}`, `${agent.name}.tar.gz`).catch(setError)}>Download when ready</button>}<select value={importMode} onChange={(event) => setImportMode(event.target.value)}><option>validate</option><option>merge</option><option>replace</option></select><label className="btn">Choose archive<input className="hidden" type="file" accept=".gz,.tgz" onChange={(event) => void importArchive(event.target.files?.[0])} /></label></div><p className="muted small">This archive belongs to this agent and contains identity metadata, soul, skills, memory, knowledge, and non-secret configuration. Replace mode overwrites portable state.</p></div></div>;
}

function KeyPills({ values }: { values: Record<string, string> }) {
  const [expanded, setExpanded] = useState(false);
  const keys = Object.keys(values).sort(); const limit = 6;
  if (!keys.length) return <span className="muted">No entries</span>;
  return <div className="key-pills">{(expanded ? keys : keys.slice(0, limit)).map((key) => <span className="chip" key={key}>{key}</span>)}{keys.length > limit && <button className="link sm" onClick={() => setExpanded(!expanded)}>{expanded ? "Show less" : `+${keys.length - limit} more`}</button>}</div>;
}

function VisibilityBadge({ item }: { item: Partial<Scope> }) {
  return <span className="badge">{describeScope(item).toUpperCase()}</span>;
}

function VisibilityPicker({ agents, scope, setScope }: { agents: Agent[]; scope: Scope; setScope: (scope: Scope) => void }) {
  return <div className="field"><label>Agent visibility</label>
    <select value={scope.visibility} onChange={(event) => setScope({ ...scope, visibility: event.target.value as Scope["visibility"] })}>
      <option value="all">All agents in this account</option>
      <option value="selected">Only the agents I choose</option>
      <option value="none">No agents</option>
    </select>
    <p className="muted small">Only a visible resource can be imported into an agent, used as one of its credentials, or refreshed by an account sync. Revoking visibility removes the imported copy on the agent's next sync.</p>
    {scope.visibility === "selected" && <div className="selection-list">{agents.map((item) => <label key={item.agent_id} className="selection-row"><input type="checkbox" checked={scope.agent_ids.includes(item.agent_id)} onChange={() => setScope(toggleAgent(scope, item.agent_id))} /><span><b>{item.name}</b><small>{item.online ? "online" : "offline"}</small></span></label>)}{!agents.length && <div className="empty compact">Register an agent before choosing one.</div>}</div>}
  </div>;
}

function ConfigMapEditor({ initial, agents, done, cancel }: { initial?: ConfigMap; agents: Agent[]; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [entries, setEntries] = useState<ConfigEntry[]>(Object.entries(initial?.values ?? {}).map(([key, value]) => ({ key, value })).concat(initial ? [] : [{ key: "", value: "" }]));
  const [scope, setScope] = useState<Scope>(initial ? { visibility: initial.visibility, agent_ids: initial.agent_ids } : DEFAULT_SCOPE);
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<ConfigEntry>) { setEntries((current) => current.map((entry, entryIndex) => entryIndex === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    setError(null); const clean = entries.map((entry) => ({ key: entry.key.trim(), value: entry.value }));
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    if (clean.some((entry) => !entry.key)) { setError(new Error("Every entry needs a key.")); return; }
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) { setError(new Error("Entry keys must be unique.")); return; }
    try {
      const body = { name: name.trim(), values: Object.fromEntries(clean.map((entry) => [entry.key, entry.value])), ...scope };
      if (initial) await api.put(`/config-maps/${initial.config_map_id}`, body); else await api.post("/config-maps", body);
      done();
    } catch (exception) { setError(exception); }
  }
  return <section><div className="page-head"><div><button className="sm" onClick={cancel}>← Configuration</button><h1>{initial ? `Edit ${initial.name}` : "New config map"}</h1><div className="sub">Reusable, non-sensitive key/value settings. Store credentials in Secrets.</div></div><div className="row"><button className="primary" onClick={save}>{initial ? "Save changes" : "Create config map"}</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="card editor-card"><div className="field"><label>Config map name</label><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="runtime-settings" /></div><VisibilityPicker agents={agents} scope={scope} setScope={setScope} /><div className="section-head"><div><h2>Entries</h2><p className="muted small">Add one setting per row. Values may contain multiple lines.</p></div><button className="sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}>+ Add entry</button></div><div className="table-wrap"><table className="entry-table"><thead><tr><th>Key</th><th>Value</th><th /></tr></thead><tbody>{entries.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => update(index, { key: event.target.value })} placeholder="KEY" /></td><td><textarea rows={2} value={entry.value} onChange={(event) => update(index, { value: event.target.value })} placeholder="Value" /></td><td><button className="sm danger" aria-label="Remove entry" onClick={() => setEntries((current) => current.filter((_, entryIndex) => entryIndex !== index))}>Remove</button></td></tr>)}</tbody></table></div>{!entries.length && <div className="empty compact">No entries. Add one or save an empty config map.</div>}</div>
  </section>;
}

function SecretEditor({ initial, agents, done, cancel }: { initial?: Secret; agents: Agent[]; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  // A stored value can never be read back, so an existing row starts blank and is sent
  // as null unless it is typed into. Null tells the server to keep what it already has.
  const [entries, setEntries] = useState<SecretEntry[]>(initial ? initial.keys.map((key) => ({ key, value: "", stored: key })) : [{ key: "", value: "" }]);
  const [scope, setScope] = useState<Scope>(initial ? { visibility: initial.visibility, agent_ids: initial.agent_ids } : DEFAULT_SCOPE);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<SecretEntry>) { setEntries((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    setError(null);
    const clean = entries.map((entry) => ({ ...entry, key: entry.key.trim() }));
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    if (!clean.length) { setError(new Error("A secret needs at least one key.")); return; }
    if (clean.some((entry) => !entry.key)) { setError(new Error("Every entry needs a key.")); return; }
    if (clean.some((entry) => !entry.value && !keptEntry(entry))) { setError(new Error("Every new entry needs a value.")); return; }
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) { setError(new Error("Entry keys must be unique.")); return; }
    try {
      const body = { name: name.trim(), values: Object.fromEntries(clean.map((entry) => [entry.key, keptEntry(entry) ? null : entry.value])), ...scope };
      if (initial) await api.put(`/secrets/${initial.secret_id}`, body); else await api.post("/secrets", body);
      setEntries([]); done();
    } catch (exception) { setError(exception); }
  }
  return <section><div className="page-head"><div><button className="sm" onClick={cancel}>← Configuration</button><h1>{initial ? `Edit ${initial.name}` : "New secret"}</h1><div className="sub">A secret is a named key/value map, like a config map, except every value is encrypted at rest and never returned to the browser.</div></div><div className="row"><button className="primary" onClick={save}>{initial ? "Save changes" : "Create secret"}</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="card editor-card secret-editor"><div className="field"><label>Secret name</label><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="openai" /></div><VisibilityPicker agents={agents} scope={scope} setScope={setScope} /><div className="section-head"><div><h2>Entries</h2><p className="muted small">One credential per row, for example <code>api_key</code> and <code>org_id</code>.</p></div><button className="sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}>+ Add entry</button></div><div className="table-wrap"><table className="entry-table"><thead><tr><th>Key</th><th>Value</th><th /></tr></thead><tbody>{entries.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => update(index, { key: event.target.value })} placeholder="api_key" /></td><td><div className="value-row"><input type={revealed === index ? "text" : "password"} value={entry.value} onChange={(event) => update(index, { value: event.target.value })} placeholder={keptEntry(entry) ? "Unchanged" : "Enter secret value"} autoComplete="new-password" /><button className="sm" onClick={() => setRevealed(revealed === index ? null : index)}>{revealed === index ? "Hide" : "Show"}</button><label className="btn sm">Upload<input className="hidden" type="file" onChange={async (event) => { const file = event.target.files?.[0]; if (file) update(index, { value: await file.text() }); event.target.value = ""; }} /></label></div></td><td><button className="sm danger" aria-label="Remove entry" onClick={() => setEntries((current) => current.filter((_, position) => position !== index))}>Remove</button></td></tr>)}</tbody></table></div>{initial && <div className="banner">Current values cannot be viewed. Leave a row blank to keep its stored value, type into it to replace that value, or remove the row to delete the key.</div>}</div>
  </section>;
}

function SkillEditor({ initial, agents, done, cancel }: { initial?: AccountSkillDetail; agents: Agent[]; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [content, setContent] = useState(initial?.content ?? "---\nname: new-skill\ndescription: Describe when this skill should be used.\n---\n\n# New skill\n\nAdd the skill instructions here.\n");
  const [scope, setScope] = useState<Scope>(initial ? { visibility: initial.visibility, agent_ids: initial.agent_ids } : DEFAULT_SCOPE);
  const [error, setError] = useState<unknown>(null);
  async function save() {
    setError(null);
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    if (!content.trim()) { setError(new Error("A skill needs content.")); return; }
    try {
      const body = { name: name.trim(), content, ...scope };
      if (initial) await api.put(`/skills/${initial.skill_id}`, body); else await api.post("/skills", body);
      done();
    } catch (exception) { setError(exception); }
  }
  return <section><div className="page-head"><div><button className="sm" onClick={cancel}>← Skills</button><h1>{initial ? `Edit ${initial.name}` : "New skill"}</h1><div className="sub">A reusable <code>SKILL.md</code> held by the account. Agents you share it with can import a copy into their own skills directory.</div></div><div className="row"><button className="primary" onClick={save}>{initial ? "Save changes" : "Create skill"}</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="card editor-card"><div className="field"><label>Skill name</label><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="incident-response" /></div><VisibilityPicker agents={agents} scope={scope} setScope={setScope} /><div className="field"><label>SKILL.md</label><textarea className="code-editor" rows={24} value={content} onChange={(event) => setContent(event.target.value)} /></div></div>
  </section>;
}

function AccountSkills() {
  const [items, setItems] = useState<AccountSkill[]>([]); const [agents, setAgents] = useState<Agent[]>([]);
  const [editing, setEditing] = useState<AccountSkillDetail | "new" | null>(null); const [error, setError] = useState<unknown>(null);
  async function load() { try { setError(null); const [skillResult, agentResult] = await Promise.all([api.get<{items: AccountSkill[]}>("/skills"), api.get<{items: Agent[]}>("/agents")]); setItems(skillResult.items); setAgents(agentResult.items); } catch (exception) { setError(exception); } }
  useEffect(() => { void load(); }, []);
  async function beginEdit(item: AccountSkill) { try { setError(null); setEditing(await api.get<AccountSkillDetail>(`/skills/${item.skill_id}`)); } catch (exception) { setError(exception); } }
  async function remove(item: AccountSkill) { if (!confirm(`Delete skill “${item.name}”? Copies already imported by agents are not removed.`)) return; try { await api.del(`/skills/${item.skill_id}`); await load(); } catch (exception) { setError(exception); } }
  if (editing) return <SkillEditor initial={editing === "new" ? undefined : editing} agents={agents} done={() => { setEditing(null); void load(); }} cancel={() => setEditing(null)} />;
  return <section><div className="page-head"><div><h1>Skills</h1><div className="sub">Account-level <code>SKILL.md</code> files that agents can import. Editing one here does not change an imported copy until that agent syncs.</div></div><div className="row"><button onClick={load}>Refresh</button><button className="primary" onClick={() => setEditing("new")}>+ New skill</button></div></div><ErrorBanner value={error} />
    <div className="card">{items.length ? <div className="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Visible to</th><th>Updated</th><th /></tr></thead><tbody>{items.map((item) => <tr key={item.skill_id}><td><b>{item.name}</b></td><td>{item.size_bytes.toLocaleString()} bytes</td><td><VisibilityBadge item={item} /></td><td>{formatTime(item.updated_at)}</td><td><div className="row actions"><button className="sm" onClick={() => void beginEdit(item)}>Edit</button><button className="sm danger" onClick={() => void remove(item)}>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No account skills yet.</b><div>Create one to share a reusable capability across your agents.</div></div>}</div>
  </section>;
}

type ImportKind = "skills" | "config_maps" | "secrets";
type ImportItem = { kind: ImportKind; name: string; status: "new" | "conflict"; detail: string; resolution: "skip" | "overwrite"; unknown_agents: string[]; outcome?: "created" | "updated" | "skipped" };
type ImportPlan = { mode: "inspect" | "apply"; exported_at: number; secrets_encrypted: boolean; counts: Record<ImportKind, Record<string, number>>; items: ImportItem[] };

const KIND_LABEL: Record<ImportKind, string> = { skills: "Skill", config_maps: "Config map", secrets: "Secret" };
const ALL_KINDS: ImportKind[] = ["skills", "config_maps", "secrets"];

async function archiveBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer()); let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32_768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
  return btoa(binary);
}

function AccountTransfer() {
  const [kinds, setKinds] = useState<Record<ImportKind, boolean>>({ skills: true, config_maps: true, secrets: true });
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [archive, setArchive] = useState<{ name: string; base64: string } | null>(null);
  const [importPassphrase, setImportPassphrase] = useState("");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [choices, setChoices] = useState<Record<string, "skip" | "overwrite">>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const chosen = ALL_KINDS.filter((kind) => kinds[kind]);
  const conflicts = plan?.items.filter((item) => item.status === "conflict") ?? [];

  async function runExport() {
    setBusy(true); setError(null);
    try { await downloadPost("/account-export", { passphrase: exportPassphrase, kinds: chosen }, `zidane-account-${new Date().toISOString().slice(0, 10)}.tar.gz`); }
    catch (exception) { setError(exception); } finally { setBusy(false); }
  }

  async function chooseArchive(file?: File) {
    if (!file) return;
    setPlan(null); setChoices({}); setError(null);
    try { setArchive({ name: file.name, base64: await archiveBase64(file) }); }
    catch (exception) { setError(exception); }
  }

  async function submit(mode: "inspect" | "apply") {
    if (!archive) return;
    setBusy(true); setError(null);
    try {
      const result = await api.post<ImportPlan>("/account-imports", { archive_base64: archive.base64, passphrase: importPassphrase, mode, resolutions: mode === "apply" ? choices : {} });
      setPlan(result);
      // Conflicts default to skip, so an unanswered plan can never overwrite anything.
      if (mode === "inspect") setChoices(Object.fromEntries(result.items.filter((item) => item.status === "conflict").map((item) => [`${item.kind}:${item.name}`, "skip" as const])));
    } catch (exception) { setError(exception); } finally { setBusy(false); }
  }

  return <section><div className="page-head"><div><h1>Migration</h1><div className="sub">Move this account&rsquo;s skills, config maps, and secrets to another Zidane deployment as a single archive.</div></div></div><ErrorBanner value={error} />
    <div className="card"><div className="section-head"><div><h2>Export</h2><p className="muted small">Everything selected here is written to one archive you download.</p></div></div>
      <div className="row">{ALL_KINDS.map((kind) => <label key={kind} className="check"><input type="checkbox" checked={kinds[kind]} onChange={(event) => setKinds({ ...kinds, [kind]: event.target.checked })} /> {KIND_LABEL[kind]}s</label>)}</div>
      <div className="field"><label>Passphrase for secret values</label><input type="password" value={exportPassphrase} onChange={(event) => setExportPassphrase(event.target.value)} placeholder="Required when exporting secrets" autoComplete="new-password" /></div>
      <p className="muted small">Secret values are re-encrypted under this passphrase before they enter the archive. Zidane never stores it &mdash; lose it and the secrets in this archive cannot be recovered.</p>
      <button className="primary" onClick={() => void runExport()} disabled={busy || !chosen.length || (kinds.secrets && !exportPassphrase)}>Download archive</button>
    </div>
    <div className="card"><div className="section-head"><div><h2>Import</h2><p className="muted small">An import only adds and overwrites. Anything in this account that the archive does not mention is left untouched.</p></div></div>
      <div className="row"><label className="btn">Choose archive<input className="hidden" type="file" accept=".gz,.tgz" onChange={(event) => { void chooseArchive(event.target.files?.[0]); event.target.value = ""; }} /></label>{archive && <span className="muted small">{archive.name}</span>}</div>
      <div className="field"><label>Passphrase used at export</label><input type="password" value={importPassphrase} onChange={(event) => setImportPassphrase(event.target.value)} placeholder="Only needed if the archive holds secrets" autoComplete="new-password" /></div>
      <button onClick={() => void submit("inspect")} disabled={busy || !archive}>Inspect archive</button>
      {plan && <>
        <div className="table-wrap"><table><thead><tr><th>Resource</th><th>Name</th><th>Contents</th><th>{plan.mode === "apply" ? "Result" : "Status"}</th></tr></thead><tbody>{plan.items.map((item) => <tr key={`${item.kind}:${item.name}`}>
          <td>{KIND_LABEL[item.kind]}</td>
          <td><b>{item.name}</b>{item.unknown_agents.length > 0 && <div className="muted small">Visible to {item.unknown_agents.join(", ")} here &mdash; no such agent, so it imports as hidden.</div>}</td>
          <td className="muted">{item.detail}</td>
          <td>{item.outcome ? <span className={`badge ${item.outcome === "skipped" ? "" : "COMPLETED"}`}>{item.outcome}</span> : item.status === "new" ? <span className="badge COMPLETED">new</span> : <select value={choices[`${item.kind}:${item.name}`] ?? "skip"} onChange={(event) => setChoices({ ...choices, [`${item.kind}:${item.name}`]: event.target.value as "skip" | "overwrite" })}><option value="skip">Keep mine</option><option value="overwrite">Use archive</option></select>}</td>
        </tr>)}{!plan.items.length && <tr><td colSpan={4} className="muted">This archive is empty.</td></tr>}</tbody></table></div>
        <div className="row">{ALL_KINDS.map((kind) => <span className="muted small" key={kind}>{KIND_LABEL[kind]}s: {Object.entries(plan.counts[kind] ?? {}).map(([label, count]) => `${count} ${label}`).join(", ")}</span>)}</div>
        {plan.mode === "inspect" && <button className="primary" onClick={() => void submit("apply")} disabled={busy || !plan.items.length}>{conflicts.length ? `Import (${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} resolved above)` : "Import"}</button>}
      </>}
    </div>
  </section>;
}

function Configuration() {
  const [maps, setMaps] = useState<ConfigMap[]>([]); const [secrets, setSecrets] = useState<Secret[]>([]); const [agents, setAgents] = useState<Agent[]>([]);
  const [editingMap, setEditingMap] = useState<ConfigMap | "new" | null>(null); const [editingSecret, setEditingSecret] = useState<Secret | "new" | null>(null); const [error, setError] = useState<unknown>(null);
  async function load() { try { setError(null); const [mapResult, secretResult, agentResult] = await Promise.all([api.get<{items: ConfigMap[]}>("/config-maps"), api.get<{items: Secret[]}>("/secrets"), api.get<{items: Agent[]}>("/agents")]); setMaps(mapResult.items); setSecrets(secretResult.items); setAgents(agentResult.items); } catch (exception) { setError(exception); } }
  useEffect(() => { void load(); }, []);
  async function removeMap(item: ConfigMap) { if (!confirm(`Delete config map “${item.name}”? This cannot be undone.`)) return; try { await api.del(`/config-maps/${item.config_map_id}`); await load(); } catch (exception) { setError(exception); } }
  async function removeSecret(item: Secret) { if (!confirm(`Delete secret “${item.name}”? This cannot be undone.`)) return; try { await api.del(`/secrets/${item.secret_id}`); await load(); } catch (exception) { setError(exception); } }
  function saved() { setEditingMap(null); setEditingSecret(null); void load(); }
  if (editingMap) return <ConfigMapEditor initial={editingMap === "new" ? undefined : editingMap} agents={agents} done={saved} cancel={() => setEditingMap(null)} />;
  if (editingSecret) return <SecretEditor initial={editingSecret === "new" ? undefined : editingSecret} agents={agents} done={saved} cancel={() => setEditingSecret(null)} />;
  return <section><div className="page-head"><div><h1>Configuration</h1><div className="sub">Manage reusable non-sensitive settings and encrypted write-only credentials.</div></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    <div className="card"><div className="section-head"><div><h2>Config maps</h2><p className="muted small">Reusable non-sensitive key/value settings.</p></div><button className="primary sm" onClick={() => setEditingMap("new")}>+ New config map</button></div>{maps.length ? <div className="table-wrap"><table><thead><tr><th>Name</th><th>Keys</th><th>Visible to</th><th>Updated</th><th /></tr></thead><tbody>{maps.map((item) => <tr key={item.config_map_id}><td><b>{item.name}</b></td><td><KeyPills values={item.values} /></td><td><VisibilityBadge item={item} /></td><td>{formatTime(item.updated_at)}</td><td><div className="row actions"><button className="sm" onClick={() => setEditingMap(item)}>Edit</button><button className="sm danger" onClick={() => void removeMap(item)}>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No config maps yet.</b><div>Create one to store reusable application settings.</div></div>}</div>
    <div className="card"><div className="section-head"><div><h2>Secrets</h2><p className="muted small">Named key/value credentials. Values are encrypted at rest and never displayed after saving.</p></div><button className="primary sm" onClick={() => setEditingSecret("new")}>+ New secret</button></div>{secrets.length ? <div className="table-wrap"><table><thead><tr><th>Name</th><th>Keys</th><th>Visible to</th><th>Updated</th><th /></tr></thead><tbody>{secrets.map((item) => <tr key={item.secret_id}><td><b>{item.name}</b> <span className="badge">🔒</span></td><td>{item.keys.length ? <div className="key-pills">{item.keys.map((key) => <span className="chip" key={key}>{key}</span>)}</div> : <span className="muted">No entries</span>}</td><td><VisibilityBadge item={item} /></td><td>{formatTime(item.updated_at)}</td><td><div className="row actions"><button className="sm" onClick={() => setEditingSecret(item)}>Edit</button><button className="sm danger" onClick={() => void removeSecret(item)}>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No secrets yet.</b><div>Create one for an LLM or knowledge-source credential.</div></div>}</div>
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
  const pages: Record<string, JSX.Element> = { fleet: <Fleet manage={(agentId) => navigate(`agents/${agentId}/overview`)} />, chat: <Chat manage={(agentId) => navigate(`agents/${agentId}/overview`)} />, skills: <AccountSkills />, state: <Configuration />, transfer: <AccountTransfer />, account: <Account /> };
  const content = agentRoute ? <AgentPage agentId={agentRoute[1]} section={agentRoute[2]} navigate={navigate} /> : pages[page] ?? pages.fleet;
  return <div className="app"><nav className="sidebar"><div className="brand">zi<span>dane</span></div>{[["fleet", "Agent"], ["chat", "Chat"], ["skills", "Skills"], ["state", "Configuration"], ["transfer", "Migration"], ["account", "Account"]].map(([key, label]) => <button key={key} className={`nav-link ${(page === key || (key === "fleet" && Boolean(agentRoute))) ? "active" : ""}`} onClick={() => navigate(key)}>{label}</button>)}<div className="sidebar-footer"><button onClick={() => logout().then(() => setAuthenticated(false))}>Sign out</button></div></nav><main className="main">{content}</main></div>;
}

createRoot(document.getElementById("root")!).render(<App />);
