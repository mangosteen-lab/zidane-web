import { Fragment, FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { AccountSchedule } from "./components/accountSchedule";
import { CopyButton, OverflowMenu, useCopy } from "./components/controls";
import { Icon } from "./components/icons";
import { AgentSchedule } from "./components/agentSchedule";
import { AgentResources } from "./components/agentStorage";
import { api, download, isAuthenticated, login, logout, signup } from "./lib/api";
import { MentionToken, applyMention, mentionMatches, mentionToken } from "./lib/mentions";
import { avatarTone, ChatActivity, clockTime, conversationTotals, dayLabel, initials, opensNewDay, sameBlock, unreadCount } from "./lib/chatFormat";
import { EMOJI, emojiLabel, searchEmoji } from "./lib/emoji";
import { defaultModelSelection, modelCatalogFromCapabilities } from "./lib/modelCatalog";
import { DEFAULT_SCOPE, Scope, Visibility, describeScope, scopeOf, toggleAgent, visibleToAgent } from "./lib/scope";
import { Markdown, MentionText } from "./lib/markdown";
import { Turn, conversationFromEvents } from "./lib/conversation";

type Agent = {
  agent_id: string; name: string; agent_version: string; description: string;
  capacity: number; status: string; online: boolean; working?: boolean; last_seen: number;
  capabilities: Record<string, unknown>; telemetry?: Record<string, any>;
};
type SecretValue = { key: string; configured: boolean };
type ConfigMap = Scope & {
  config_map_id: string; name: string; title: string; description: string;
  normal_values: Record<string, string>; secret_values: SecretValue[]; updated_at: number;
};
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
type AccountSkill = Scope & { skill_id: string; name: string; size_bytes: number; updated_at: number };
type AccountSkillDetail = AccountSkill & { content: string };
type Room = { room_id: string; name: string; is_default: boolean };
type Thread = { thread_id: string; agent_id: string | null; room_id: string | null; parent_message_id: string; title: string; status: "live" | "compacted"; reply_count?: number; last_activity: number; created: number };
type Article = {
  knowledge_id: string; parent_id: string | null; name: string; description: string;
  tags: string[]; content: string; assets: string[];
} & Scope & { updated_at: number };
type Message = {
  message_id: string; author_type: string; author_id: string; text: string; created: number;
  thread?: Thread | null;
  // Set only on a message the control plane generated — today, a scheduled run's report.
  kind?: string | null; outcome?: string | null; subject?: string | null; duration?: string | null;
};
type Memory = { id: string; text: string; tags: string[]; sensitivity: string; expires_at?: number };
type AgentKey = { key_id: string; name: string; prefix: string; created_at: number; revoked: boolean };

function ErrorBanner({ value }: { value: unknown }) {
  const message = value instanceof globalThis.Error ? value.message : String(value ?? "");
  return value ? <div className="banner error">{message}</div> : null;
}

function formatTime(value?: number) {
  return value ? new Date(value * (value < 10_000_000_000 ? 1000 : 1)).toLocaleString() : "—";
}

/** `Aug 20, 2026` — a date a person reads, rather than a locale's numeric stamp. */
function formatDay(value?: number) {
  if (!value) return "—";
  return new Date(value * (value < 10_000_000_000 ? 1000 : 1))
    .toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

/** The same date with a clock time: `Aug 20, 2026 · 4:21 PM`. */
function formatStamp(value?: number) {
  if (!value) return "—";
  const at = new Date(value * (value < 10_000_000_000 ? 1000 : 1));
  return `${formatDay(value)} · ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

/**
 * How long ago, while that is the useful answer.
 *
 * A week out, "37 days ago" is arithmetic nobody asked for and the date is what someone
 * is actually looking for, so it switches back to one.
 */
function formatAgo(value?: number) {
  if (!value) return "—";
  const at = value * (value < 10_000_000_000 ? 1000 : 1);
  const seconds = Math.round((Date.now() - at) / 1000);
  if (seconds < 0) return formatStamp(value);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days <= 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatStamp(value);
}

function formatDuration(seconds?: number) {
  if (!seconds || seconds < 0) return "—";
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

type Usage = { label: string; used?: number; total?: number; percent?: number };

/** A labelled bar. Colour is the only thing that should draw the eye, so it earns it. */
function UsageMeter({ label, used, total, percent, compact }: Usage & { compact?: boolean }) {
  const share = percent ?? (total && used !== undefined ? (used / total) * 100 : undefined);
  if (share === undefined) return <div className={`usage ${compact ? "compact" : ""}`}><span className="usage-label">{label}</span><span className="muted small">—</span></div>;
  const level = share >= 90 ? "critical" : share >= 70 ? "warn" : "ok";
  const detail = total && used !== undefined ? `${formatBytes(used)} / ${formatBytes(total)}` : `${share.toFixed(0)}%`;
  return <div className={`usage ${compact ? "compact" : ""}`} title={`${label}: ${detail}`}>
    <span className="usage-label">{label}</span>
    <span className="usage-track"><span className={`usage-fill ${level}`} style={{ width: `${Math.max(2, Math.min(100, share))}%` }} /></span>
    <span className="usage-value">{share.toFixed(share < 10 ? 1 : 0)}%</span>
    {!compact && <span className="usage-detail muted">{detail}</span>}
  </div>;
}

/** The model the agent reports it is running under, which only the agent knows. */
function ModelChip({ telemetry }: { telemetry?: Record<string, any> }) {
  const llm = telemetry?.llm;
  if (!llm?.provider) return <span className="muted small">No model selected</span>;
  return <span className="model-chip" title={llm.name ? `${llm.name} · ${llm.provider}/${llm.model}` : `${llm.provider}/${llm.model}`}>
    <span className="model-provider">{llm.provider}</span>
    <span className="model-name">{llm.model}</span>
  </span>;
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
type Post = { id: string; author: string; time: number; body: ReactNode; message?: Message; text?: string };

/**
 * A message's text.
 *
 * What the account wrote is shown verbatim — it is not the model's markdown, and a stray
 * asterisk in a shell command should stay an asterisk. Both kinds get their mentions
 * marked, because who a message reaches is the thing you scan a room for.
 *
 * A message the control plane generated says so in its `kind`, and is drawn as an event
 * rather than as speech: nobody wrote it, and in a long history the thing you are
 * looking for is usually the run that failed, not the sentence about it.
 */
function MessageBody({ message, mentions }: { message: Message; mentions: string[] }) {
  if (message.kind === "task_report") return <TaskEvent message={message} mentions={mentions} />;
  return <div className="chat-text">
    {message.author_type === "user"
      ? <MentionText text={message.text} mentions={mentions} />
      : <Markdown text={message.text} mentions={mentions} />}
  </div>;
}

/** A scheduled run's report: its outcome in the edge, its own report inside. */
function TaskEvent({ message, mentions }: { message: Message; mentions: string[] }) {
  const failed = message.outcome === "error";
  // The headline is the first line the server wrote; the report is everything after it.
  const [headline, ...rest] = message.text.split("\n");
  const report = rest.join("\n").trim();
  return <div className={`task-event ${failed ? "bad" : "ok"}`}>
    <div className="task-event-head">
      <Icon name={failed ? "cross" : "check"} className="task-event-icon" />
      <b>Scheduled task {failed ? "failed" : "completed"}</b>
      {message.duration && <span className="muted small">{message.duration}</span>}
    </div>
    {message.subject && <div className="task-event-subject">{message.subject}</div>}
    <div className="chat-text">{report
      ? <Markdown text={report} mentions={mentions} />
      : <span className="muted small">{headline}</span>}</div>
  </div>;
}

/** Copy a message's text, from the row it belongs to. */
function CopyMessage({ text }: { text: string }) {
  const { copied, copy } = useCopy();
  return <button
    className={`msg-action${copied ? " done" : ""}`}
    onClick={() => void copy(text)}
    title={copied ? "Copied" : "Copy message text"}
    aria-label="Copy message text"
  ><Icon name={copied ? "check" : "copy"} /></button>;
}

function Avatar({ name, size }: { name: string; size?: "sm" }) {
  const broadcast = name === "all";
  const you = name === "You";
  return <span className={`chat-avatar ${size ?? ""} ${broadcast ? "all" : you ? "you" : `tone-${avatarTone(name)}`}`}>
    {broadcast ? "@" : initials(name)}
  </span>;
}

/** The flat transcript: a block per speaker, a divider per day. */
function ChatStream({ posts, empty, streamRef, onScroll, trailing, onThread }: { posts: Post[]; empty: ReactNode; streamRef?: React.Ref<HTMLDivElement>; onScroll?: () => void; trailing?: ReactNode; onThread?: (message: Message) => void }) {
  if (!posts.length) return <div className="chat-stream" ref={streamRef} onScroll={onScroll}><div className="chat-blank">{empty}{trailing}</div></div>;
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
            {/* Slack shows a reply count only once there is one to show. */}
            {post.message?.thread && (post.message.thread.reply_count ?? 0) > 0 && <button className="thread-link" onClick={() => onThread?.(post.message!)}>
              <Icon name="thread" />
              <span>{post.message.thread.reply_count} {post.message.thread.reply_count === 1 ? "reply" : "replies"}</span>
              <span className="muted">Last reply {clockTime(post.message.thread.last_activity)}</span>
              {post.message.thread.status === "compacted" && <span className="muted">· archived</span>}
            </button>}
          </div>
          {/* Slack's hover rail: what you can do to this message, out of the way until wanted. */}
          {post.message && <div className="msg-actions">
            {onThread && <button className="msg-action" onClick={() => onThread(post.message!)} title="Reply in thread" aria-label="Reply in thread"><Icon name="thread" /></button>}
            <CopyMessage text={post.text ?? post.message.text} />
          </div>}
        </div>
      </Fragment>;
    })}
    {trailing}
  </div>;
}

/**
 * Which conversation this is, pinned above the stream.
 *
 * Identity on the left — a mark, the name, and presence where presence is a fact —
 * with the conversation's own controls on the right. It stays put while the transcript
 * scrolls: in a long history the one thing you must not lose is who you are talking to.
 */
function ChatHeader({ title, hash, topic, avatar, badge, actions }: {
  title: string; hash?: boolean; topic: ReactNode; avatar?: ReactNode; badge?: ReactNode; actions?: ReactNode;
}) {
  return <header className="chat-header">
    {avatar}
    <div className="chat-heading">
      <h2>{hash && <span className="hash">#</span>}{title}{badge}</h2>
      <p className="topic">{topic}</p>
    </div>
    <div className="row chat-header-actions">{actions}</div>
  </header>;
}

/** Presence as a word and a dot, not as a colour alone. */
function PresencePill({ agent }: { agent: Agent }) {
  const state = agent.working ? "RUNNING" : agent.online ? "ONLINE" : "OFFLINE";
  const label = agent.working ? "Thinking" : agent.online ? "Online" : "Offline";
  return <span className={`badge state-pill ${state}`}>
    <span className={`dot ${agent.online ? "ONLINE" : "OFFLINE"}`} aria-hidden="true" />
    {label}
  </span>;
}

/**
 * Search within the conversation on screen.
 *
 * Client-side over what is already loaded — a stream is held in full, so filtering it
 * is faster than asking for it again, and nothing about what is stored changes.
 */
function ChatSearch({ value, setValue, label }: { value: string; setValue: (next: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  if (!open && !value) {
    return <button className="sm icon-only" onClick={() => setOpen(true)} title={`Search ${label}`} aria-label={`Search ${label}`}><Icon name="search" /></button>;
  }
  return <label className="search-field chat-search">
    <Icon name="search" className="search-icon" />
    <input
      ref={box} value={value} placeholder={`Search ${label}`} aria-label={`Search ${label}`}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => { if (event.key === "Escape") { setValue(""); setOpen(false); } }}
      onBlur={() => { if (!value) setOpen(false); }}
    />
  </label>;
}

/** Back to the newest, for a reader who has scrolled away from it. */
function JumpToLatest({ show, onClick }: { show: boolean; onClick: () => void }) {
  if (!show) return null;
  return <button className="jump-latest sm" onClick={onClick}>↓ New messages</button>;
}

/** Mention completion, shared by every composer that dispatches to agents. */
function useMentions(agents: Agent[]) {
  const [mention, setMention] = useState<MentionToken | null>(null);
  const [highlight, setHighlight] = useState(0);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const restoreCaret = useRef<number | null>(null);
  const matches = useMemo(() => mentionMatches(mention, agents.map((agent) => agent.name)), [mention, agents]);

  function complete(name: string, text: string, setText: (next: string) => void) {
    if (!mention || !input.current) return;
    const applied = applyMention(text, mention, input.current.selectionStart, name);
    restoreCaret.current = applied.caret;
    setText(applied.text);
    setMention(null);
  }

  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>, text: string, setText: (next: string) => void) {
    if (!mention || !matches.length) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setHighlight((current) => (current + 1) % matches.length); return; }
    if (event.key === "ArrowUp") { event.preventDefault(); setHighlight((current) => (current - 1 + matches.length) % matches.length); return; }
    if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); complete(matches[highlight] ?? matches[0], text, setText); return; }
    if (event.key === "Escape") { event.preventDefault(); setMention(null); }
  }

  function menu(text: string, setText: (next: string) => void) {
    if (!mention || !matches.length) return null;
    return <ul className="mention-menu">{matches.map((name, index) => <li key={name}>
      {/* onMouseDown, not onClick: a click blurs the textarea first and would close this. */}
      <button className={index === highlight ? "active" : ""} onMouseDown={(event) => { event.preventDefault(); complete(name, text, setText); }}>
        <Avatar name={name} size="sm" />
        <span className="name">@{name}</span>
        <span className="hint">{name === "all" ? "every agent" : agents.find((agent) => agent.name === name)?.online ? "online" : "offline"}</span>
      </button>
    </li>)}</ul>;
  }

  /** Put the caret back after a completion rewrote the text around it. */
  function useCaretRestore(text: string) {
    useEffect(() => {
      if (restoreCaret.current === null || !input.current) return;
      input.current.focus();
      input.current.setSelectionRange(restoreCaret.current, restoreCaret.current);
      restoreCaret.current = null;
    }, [text]);
  }

  return {
    input, menu, keyDown, useCaretRestore,
    trackCaret: (value: string, caret: number) => { setMention(mentionToken(value, caret)); setHighlight(0); },
    close: () => setMention(null),
  };
}

/**
 * The emoji picker.
 *
 * Curated rather than complete: a full set is a megabyte of data and a dependency, and
 * what a conversation with a build agent reaches for is a couple of hundred. Search runs
 * on keywords, so "ship" finds 🚀 without anyone knowing it is called "rocket".
 */
function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) onClose(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", escape); };
  }, [onClose]);

  const found = searchEmoji(query);
  const groups = query.trim() ? [{ name: `${found.length} match${found.length === 1 ? "" : "es"}`, items: found }] : EMOJI;
  const button = ([symbol, keywords]: [string, string]) => <button
    type="button" key={symbol} className="emoji" title={emojiLabel(keywords)}
    // onMouseDown, not onClick: a click blurs the composer first, and the caret with it.
    onMouseDown={(event) => { event.preventDefault(); onPick(symbol); }}
  >{symbol}</button>;

  return <div className="emoji-picker" ref={box}>
    <input
      className="emoji-search" value={query} autoFocus placeholder="Search emoji"
      onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !found.length) return;
        event.preventDefault();
        onPick(found[0][0]);
      }}
    />
    <div className="emoji-scroll">
      {groups.map((group) => <div className="emoji-group" key={group.name}>
        <div className="emoji-heading">{group.name}</div>
        <div className="emoji-grid">{group.items.map(button)}</div>
      </div>)}
      {query.trim() && !found.length && <div className="empty small">Nothing matches “{query.trim()}”.</div>}
    </div>
  </div>;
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
  const [picking, setPicking] = useState(false);
  const box = useRef<HTMLTextAreaElement | null>(null);
  // The composer's own ref and the caller's both have to reach the textarea: mention
  // completion drives it from outside, and the emoji picker needs the caret inside.
  const attach = (node: HTMLTextAreaElement | null) => {
    box.current = node;
    if (typeof inputRef === "function") inputRef(node);
    else if (inputRef) (inputRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = node;
  };

  /** Drop an emoji where the caret is, and leave the caret after it. */
  function insert(emoji: string) {
    const node = box.current;
    const at = node ? node.selectionStart : value.length;
    const next = `${value.slice(0, at)}${emoji}${value.slice(node ? node.selectionEnd : value.length)}`;
    setValue(next);
    setPicking(false);
    requestAnimationFrame(() => {
      if (!node) return;
      node.focus();
      node.setSelectionRange(at + emoji.length, at + emoji.length);
    });
  }

  return <div className="chat-composer">
    {extra}
    <div className="composer-box">
      <textarea ref={attach} value={value} placeholder={placeholder} rows={3}
        onChange={(event) => { setValue(event.target.value); onCaret?.(event.target.value, event.target.selectionStart); }}
        onClick={(event) => onCaret?.(value, event.currentTarget.selectionStart)}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (onKeyDown) { onKeyDown(event); if (event.defaultPrevented) return; }
          if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); onSend(); }
        }} />
      <div className="composer-bar">
        <div className="composer-tools">
          <button
            className={`composer-tool${picking ? " on" : ""}`}
            onClick={() => setPicking(!picking)}
            aria-expanded={picking}
            title="Emoji"
            aria-label="Insert an emoji"
          ><Icon name="smiley" /></button>
          {picking && <EmojiPicker onPick={insert} onClose={() => setPicking(false)} />}
        </div>
        <span className="composer-hint">{hint}</span>
        <button className="accent sm" onClick={onSend} disabled={disabled || !value.trim()}>Send</button>
      </div>
    </div>
  </div>;
}

/** Poll one message stream. Both the direct stream and a thread take this shape. */
function useStream(path: string) {
  const [state, setState] = useState<{items: Message[]; pending: string[]; thread?: Thread; parent?: Message | null}>({ items: [], pending: [] });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    const refresh = () => api.get<any>(path)
      .then((result) => { if (live) { setState({ ...result, pending: result.pending ?? [] }); setLoaded(true); } })
      .catch((exception) => { if (live) setError(exception); });
    setLoaded(false); setState({ items: [], pending: [] });
    refresh();
    const timer = setInterval(refresh, 900);
    return () => { live = false; clearInterval(timer); };
  }, [path]);
  return { state, setState, loaded, error, setError };
}

/** Direct messages with an agent: one flat stream, threads hanging off messages. */
function AgentChat({ agent, agents, action, onThread }: { agent: Agent; agents: Agent[]; action?: ReactNode; onThread: (message: Message) => void }) {
  const [text, setText] = useState("");
  const mentionNames = useMemo(() => agents.map((item) => item.name), [agents]);
  const [find, setFind] = useState("");
  const [behind, setBehind] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const log = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  const { state, setState, loaded, error, setError } = useStream(`/agents/${agent.agent_id}/messages`);
  // Two sources on purpose: the stream is durable and outlives event retention, while
  // the event feed is the only thing carrying a reply as it is still being written.
  useEffect(() => {
    let live = true;
    const refresh = () => api.get<{items: any[]}>(`/agents/${agent.agent_id}/events?limit=400`)
      .then((result) => { if (live) setTurns(conversationFromEvents(result.items, agent.agent_id)); })
      .catch(() => undefined);
    refresh();
    const timer = setInterval(refresh, 900);
    return () => { live = false; clearInterval(timer); };
  }, [agent.agent_id]);
  useEffect(() => { if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [state.items, turns]);
  function trackScroll() {
    const node = log.current;
    if (!node) return;
    pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    if (pinned.current) setBehind(false);
  }
  // Something arrived while the reader was up in the history: say so rather than yank
  // them to the bottom mid-sentence.
  useEffect(() => { if (!pinned.current) setBehind(true); }, [state.items.length]);
  function toLatest() {
    pinned.current = true; setBehind(false);
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }
  async function send() {
    if (!text.trim()) return;
    try {
      setError(null);
      await api.post(`/agents/${agent.agent_id}/prompts`, { text });
      setText(""); pinned.current = true;
      setState((current) => ({ ...current, items: [...current.items, { message_id: `pending-${Date.now()}`, author_type: "user", author_id: "", text, created: Date.now() / 1000 }] }));
    } catch (exception) { setError(exception); }
  }
  const live = turns.find((turn) => turn.status === "running");
  const needle = find.trim().toLowerCase();
  const visible = needle ? state.items.filter((message) => message.text.toLowerCase().includes(needle)) : state.items;
  const posts: Post[] = visible.map((message) => ({
    id: message.message_id, author: message.author_type === "user" ? "You" : agent.name,
    time: message.created, message, text: message.text,
    body: <MessageBody message={message} mentions={mentionNames} />,
  }));
  if (live && !needle) posts.push({ id: `${live.delivery_id}-live`, author: agent.name, time: live.created, body: <div className="chat-text">{live.answer ? <Markdown text={live.answer} mentions={mentionNames} /> : <span className="muted">Working…</span>}</div> });

  return <section className="card chat-main">
    <ChatHeader
      title={agent.name}
      avatar={<Avatar name={agent.name} />}
      badge={<PresencePill agent={agent} />}
      topic={<>{agent.description || "Direct message"} <span className="dim">· Reply in thread to give a message its own Pi session</span></>}
      actions={<><ChatSearch value={find} setValue={setFind} label={agent.name} />{action}</>} />
    <div className="chat-body">
      <ChatStream posts={posts} streamRef={log} onScroll={trackScroll} onThread={onThread}
        empty={!loaded ? "Loading…" : needle ? <>Nothing in this conversation matches “{find.trim()}”.</> : <div className="chat-start">
          <Avatar name={agent.name} />
          <b>{agent.name}</b>
          {agent.description && <span className="muted small">{agent.description}</span>}
          <span className="muted small">Ask it to look at something, or start a thread on any reply to give that work its own session.</span>
        </div>} />
      <JumpToLatest show={behind} onClick={toLatest} />
    </div>
    <div><ErrorBanner value={error} />
      <Composer value={text} setValue={setText} onSend={() => void send()} disabled={!agent.online}
        placeholder={`Message ${agent.name}`}
        hint={agent.online ? <><b>Enter</b> sends · <b>Shift+Enter</b> adds a line</> : "Agent is offline"} />
    </div>
  </section>;
}

/** A title for an article made from a memory: its first line, without the markdown. */
function titleFromMemory(text: string) {
  return (text.trim().split("\n")[0] || "Memory").replace(/^#+\s*/, "").replace(/\s+/g, " ").slice(0, 200);
}

function AgentMemory({ agent }: { agent: Agent }) {
  const [items, setItems] = useState<Memory[]>([]);
  const [query, setQuery] = useState("");
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");
  const [sensitivity, setSensitivity] = useState("normal");
  // A memory being turned into an account article, and the title it will carry.
  const [promoting, setPromoting] = useState<Memory | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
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
  /**
   * Copy a memory up to the account as a knowledge article.
   *
   * Memory is what an agent writes for itself and nothing else can read; knowledge is
   * account-owned and syncs to whichever agents may see it. This is the one crossing
   * between them, so it is deliberate and titled by hand rather than automatic. The
   * memory stays where it is — the agent goes on using it.
   */
  async function promote() {
    if (!promoting) return;
    setBusy(true);
    try {
      setError(null);
      const article = await api.post<Article>("/knowledge", {
        name: title.trim(),
        description: `From ${agent.name}'s memory`,
        tags: promoting.tags,
        content: promoting.text,
        // Shared with the agent that wrote it until it is widened in Resources.
        visibility: "selected",
        agent_ids: [agent.agent_id],
      });
      setNote(`Saved “${article.name}” to account knowledge, shared with ${agent.name}. Widen it in Resources.`);
      setPromoting(null);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  return <div className="stack"><ErrorBanner value={error} />
    {note && <div className="banner ok spread"><span>{note}</span><button className="sm link" onClick={() => setNote("")}>Dismiss</button></div>}
    <div className="row"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search memory" /><button onClick={load} disabled={!agent.online}>Search</button></div>
    <div className="memory-list">{items.map((item) => <div className="memory" key={item.id}>
      <div className="spread">
        <span className="badge">{item.sensitivity}</span>
        <div className="row">
          <button
            className="sm"
            onClick={() => { setPromoting(item); setTitle(titleFromMemory(item.text)); setNote(""); }}
            title="Copy this into account knowledge, where other agents can be given it"
          >To knowledge</button>
          <button className="sm danger" onClick={() => api.del(`/agents/${agent.agent_id}/memories/${item.id}`).then(load).catch(setError)}>Forget</button>
        </div>
      </div>
      <p>{item.text}</p>
      <small>{item.tags.join(" · ") || "No tags"}</small>
      {promoting?.id === item.id && <div className="subcard promote-form">
        <label className="field"><span>Article title</span>
          <input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} autoFocus />
        </label>
        <div className="row">
          <button className="primary" onClick={promote} disabled={busy || !title.trim()}>{busy ? "Saving…" : "Save to knowledge"}</button>
          <button className="sm" onClick={() => setPromoting(null)}>Cancel</button>
        </div>
        <small className="muted">The memory stays on the agent. The article is account-owned, and syncs to the agents it is shared with.</small>
      </div>}
    </div>)}{!items.length && <div className="empty">No matching memories.</div>}</div>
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
    <div className="stat-grid monitor-stats">
      <div className="stat"><small>Sessions</small><b>{current.capacity_used ?? 0} / {current.capacity ?? agent.capacity}</b><div className="meter"><div style={{ width: `${Math.min(100, ((current.capacity_used ?? 0) / Math.max(1, current.capacity ?? agent.capacity)) * 100)}%` }} /></div></div>
      <div className="stat"><small>Uptime</small><b>{formatDuration(current.uptime_seconds)}</b><div className="muted small">Heartbeat {formatTime(current.observed_at)}</div></div>
      <div className="stat"><small>Model</small><b className="stat-model"><ModelChip telemetry={current} /></b><div className="muted small">{signedIn.length ? `Signed in: ${signedIn.map((provider) => provider.name).join(", ")}` : "Not signed in"}</div></div>
    </div>
    <div className="card usage-card"><div className="section-head"><div><h2>Resource usage</h2><p className="muted small">As the agent reports it, every heartbeat. Memory is the agent process against its cgroup limit; disk is the filesystem holding its working directory.</p></div></div>
      <UsageMeter label="CPU" percent={current.cpu_percent} />
      <UsageMeter label="Memory" used={current.rss_bytes} total={current.memory_total_bytes} />
      <UsageMeter label="Disk" used={current.disk_used_bytes} total={current.disk_total_bytes} />
      {Array.isArray(current.load_average) && <div className="muted small">Load average {current.load_average.map((value: number) => value.toFixed(2)).join(" · ")}</div>}
    </div>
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
  const sections = [["overview", "Profile"], ["monitor", "Monitor"], ["resources", "Resources"], ["schedule", "Schedule"], ["memory", "Memory"], ["models", "Models"], ["transfer", "Migration"]];
  const active = sections.some(([key]) => key === section) ? section : "overview";
  useEffect(() => { const load = () => api.get<Agent>(`/agents/${agentId}`).then(setAgent).catch(setError); load(); const timer = setInterval(load, 4000); return () => clearInterval(timer); }, [agentId]);
  if (error && !agent) return <section><button onClick={() => navigate("fleet")}>← Agents</button><ErrorBanner value={error} /></section>;
  if (!agent) return <section><div className="empty">Loading agent…</div></section>;
  const content = active === "overview" ? <AgentOverview agent={agent} updated={setAgent} /> : active === "monitor" ? <AgentMonitor agent={agent} /> : active === "resources" ? <AgentResources agent={agent} /> : active === "schedule" ? <AgentSchedule agent={agent} resume={(threadId) => navigate(`chat/${agent.agent_id}/${threadId}`)} /> : active === "memory" ? <AgentMemory agent={agent} /> : active === "models" ? <AgentModels agent={agent} /> : <AgentTransfer agent={agent} />;
  return <section><div className="page-head agent-head"><div><button className="sm" onClick={() => navigate("fleet")}>← Agents</button><h1>{agent.name}</h1><div className="sub"><span className={`badge ${agent.online ? "ONLINE" : "OFFLINE"}`}>{agent.online ? "ONLINE" : "OFFLINE"}</span> <span className="mono">{agent.agent_id}</span></div></div><button onClick={() => api.get<Agent>(`/agents/${agentId}`).then(setAgent).catch(setError)}>Refresh</button></div><ErrorBanner value={error} /><div className="agent-page-layout"><aside className="card agent-section-nav">{sections.map(([key, label]) => <button key={key} className={active === key ? "active" : ""} onClick={() => navigate(`agents/${agentId}/${key}`)}>{label}</button>)}</aside><article className="card agent-section-content">{content}</article></div></section>;
}

function Fleet({ manage }: { manage: (agentId: string) => void }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<unknown>(null);
  const load = () => api.get<{items: Agent[]}>("/agents").then((result) => setAgents(result.items)).catch(setError);
  useEffect(() => { load(); const timer = setInterval(load, 4000); return () => clearInterval(timer); }, []);
  return <section><div className="page-head"><div><h1>Agents</h1><div className="sub">Capacity, health, Pi chat, logs, and agent-owned state.</div></div><button onClick={load}>Refresh</button></div><ErrorBanner value={error} />
    <div className="card table-wrap"><table className="fleet-table"><thead><tr><th>Status</th><th>Agent</th><th>Model</th><th>Sessions</th><th>Usage</th><th>Last seen</th><th /></tr></thead><tbody>{agents.map((agent) => {
      const telemetry = agent.telemetry ?? {};
      const used = Number(telemetry.capacity_used ?? 0);
      return <tr key={agent.agent_id}>
        <td><span className={`badge ${agent.working ? "RUNNING" : agent.online ? "ONLINE" : "OFFLINE"}`}>{agent.working ? "THINKING" : agent.online ? "ONLINE" : "OFFLINE"}</span></td>
        <td><b>{agent.name}</b><div className="muted small">{agent.description || "No description"} · {agent.agent_version}</div></td>
        <td><ModelChip telemetry={telemetry} /></td>
        <td><div className="sessions"><b>{used} / {agent.capacity}</b><span className="meter"><span style={{ width: `${Math.min(100, (used / Math.max(1, agent.capacity)) * 100)}%` }} /></span></div></td>
        <td><div className="usage-stack">
          <UsageMeter compact label="CPU" percent={telemetry.cpu_percent} />
          <UsageMeter compact label="MEM" used={telemetry.rss_bytes} total={telemetry.memory_total_bytes} />
          <UsageMeter compact label="DISK" used={telemetry.disk_used_bytes} total={telemetry.disk_total_bytes} />
        </div></td>
        <td>{formatTime(agent.last_seen)}</td>
        <td><button className="sm" onClick={() => manage(agent.agent_id)}>Manage</button></td>
      </tr>;
    })}</tbody></table>{!agents.length && <div className="empty">No agents registered yet.</div>}</div>
  </section>;
}

type ChatTarget = { kind: "room"; id: string } | { kind: "agent"; id: string };
// A search box only earns its space once the two lists stop fitting at a glance.
const SEARCHABLE_AT = 8;

const SEEN_KEY = "zidane.chat.seen";

/**
 * How much of each conversation has been read, kept in this browser.
 *
 * Read state is personal to a screen, not to an account: marking a room read on a laptop
 * should not clear the badge on a phone that never showed it. What is stored is the
 * *count* of incoming messages a conversation had when it was last looked at, and the
 * server reports the running total — two integers cannot disagree about a clock, and a
 * conversation whose history is deleted goes negative rather than stuck, which clamps to
 * nothing.
 */
function readSeen(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") ?? {}; }
  catch { return {}; }
}

function writeSeen(seen: Record<string, number>) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* a full quota is not worth an error */ }
}

/** The badge on a rail row: a count, or nothing at all. */
function Unread({ count }: { count: number }) {
  if (count <= 0) return null;
  return <span className="unread" title={`${count} new message${count === 1 ? "" : "s"}`}>{count > 99 ? "99+" : count}</span>;
}

function RoomChat({ room, agents, onThread }: { room: Room; agents: Agent[]; onThread: (message: Message) => void }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<unknown>(null);
  const log = useRef<HTMLDivElement | null>(null);
  const mentions = useMentions(agents);
  mentions.useCaretRestore(text);
  const names = useMemo(() => Object.fromEntries(agents.map((agent) => [agent.agent_id, agent.name])), [agents]);
  const mentionNames = useMemo(() => agents.map((agent) => agent.name), [agents]);
  const [find, setFind] = useState("");
  const [behind, setBehind] = useState(false);
  const pinned = useRef(true);

  useEffect(() => { setText(""); setFind(""); mentions.close(); setMessages([]); pinned.current = true; }, [room.room_id]);
  useEffect(() => {
    const load = () => api.get<{items: Message[]}>(`/rooms/${room.room_id}/messages`)
      .then((result) => setMessages(result.items))
      .catch(setError);
    load();
    const timer = setInterval(load, 900);
    return () => clearInterval(timer);
  }, [room.room_id]);
  // Follow the newest only while the reader is already there; otherwise say something
  // arrived and let them come back to it.
  useEffect(() => {
    if (pinned.current) { if (log.current) log.current.scrollTop = log.current.scrollHeight; }
    else setBehind(true);
  }, [messages]);
  function trackScroll() {
    const node = log.current;
    if (!node) return;
    pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    if (pinned.current) setBehind(false);
  }
  function toLatest() {
    pinned.current = true; setBehind(false);
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }

  async function send() {
    if (!text.trim()) return;
    try { pinned.current = true; await api.post(`/rooms/${room.room_id}/messages`, { text }); setText(""); mentions.close(); }
    catch (exception) { setError(exception); }
  }

  const needle = find.trim().toLowerCase();
  const visible = needle ? messages.filter((message) => message.text.toLowerCase().includes(needle)) : messages;
  const posts: Post[] = visible.map((message) => ({
    id: message.message_id,
    author: message.author_type === "user" ? "You" : names[message.author_id] ?? message.author_id,
    time: message.created,
    message,
    text: message.text,
    body: <MessageBody message={message} mentions={mentionNames} />,
  }));

  return <section className="card chat-main">
    <ChatHeader
      title={room.name} hash
      topic={<>{agents.length} agent{agents.length === 1 ? "" : "s"} reachable <span className="dim">· mention @all or an agent by name to dispatch</span></>}
      actions={<ChatSearch value={find} setValue={setFind} label={`#${room.name}`} />} />
    <div className="chat-body">
      <ChatStream posts={posts} streamRef={log} onScroll={trackScroll} onThread={onThread}
        empty={needle ? <>Nothing in this room matches “{find.trim()}”.</> : <div className="chat-start">
          <b>No messages yet</b>
          <span className="muted small">Start the conversation in <b>#{room.name}</b>. Mention <b>@all</b> or an agent by name to put it to work.</span>
        </div>} />
      <JumpToLatest show={behind} onClick={toLatest} />
    </div>
    <div><ErrorBanner value={error} />
      <Composer value={text} setValue={setText} onSend={() => void send()} inputRef={mentions.input} extra={mentions.menu(text, setText)}
        onCaret={mentions.trackCaret} onKeyDown={(event) => mentions.keyDown(event, text, setText)} onBlur={mentions.close}
        placeholder={`Message #${room.name}`}
        hint={<><b>@</b> mentions · <b>Enter</b> sends · <b>Shift+Enter</b> adds a line</>} />
    </div>
  </section>;
}

/** Slack's right-hand thread panel: the parent message, its replies, its own composer. */
function ThreadPanel({ threadId, agents, onClose }: { threadId: string; agents: Agent[]; onClose: () => void }) {
  const [text, setText] = useState("");
  const log = useRef<HTMLDivElement | null>(null);
  const mentions = useMentions(agents);
  mentions.useCaretRestore(text);
  const { state, setState, loaded, error, setError } = useStream(`/threads/${threadId}/messages`);
  const names = useMemo(() => Object.fromEntries(agents.map((agent) => [agent.agent_id, agent.name])), [agents]);
  const mentionNames = useMemo(() => agents.map((agent) => agent.name), [agents]);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [state.items]);

  async function send() {
    if (!text.trim()) return;
    try {
      setError(null);
      // One route for both kinds: a room thread dispatches by mention, a direct one
      // to its own agent. The panel does not need to know which.
      await api.post(`/threads/${threadId}/messages`, { text });
      setText(""); mentions.close();
      setState((current) => ({ ...current, items: [...current.items, { message_id: `pending-${Date.now()}`, author_type: "user", author_id: "", text, created: Date.now() / 1000 }] }));
    } catch (exception) { setError(exception); }
  }

  const author = (message: Message) => message.author_type === "user" ? "You" : names[message.author_id] ?? message.author_id;
  const body = (message: Message) => <MessageBody message={message} mentions={mentionNames} />;
  const posts: Post[] = state.items.map((message) => ({
    id: message.message_id, author: author(message), time: message.created, body: body(message), message, text: message.text,
  }));

  return <aside className="card thread-panel">
    <div className="chat-header">
      <div><h2>Thread</h2><p className="topic">{state.thread?.status === "compacted" ? "Archived — the next reply revives it from the agent's own summary." : "Its own Pi session, separate from the main stream."}</p></div>
      <button className="sm" onClick={onClose} aria-label="Close thread">✕</button>
    </div>
    {state.parent && <div className="thread-parent">
      <div className="chat-meta"><span className="chat-author">{author(state.parent)}</span><span className="chat-time">{clockTime(state.parent.created)}</span></div>
      {body(state.parent)}
    </div>}
    <div className="chat-body"><ChatStream posts={posts} streamRef={log} empty={loaded ? "No replies yet." : "Loading…"} /></div>
    <div><ErrorBanner value={error} />
      <Composer value={text} setValue={setText} onSend={() => void send()} inputRef={mentions.input} extra={mentions.menu(text, setText)}
        onCaret={mentions.trackCaret} onKeyDown={(event) => mentions.keyDown(event, text, setText)} onBlur={mentions.close}
        placeholder="Reply in thread" hint={<><b>@</b> mentions · <b>Enter</b> sends</>} />
    </div>
  </aside>;
}

/**
 * @param open Where to land, for a link from elsewhere in the app — a scheduled run's
 *   report is on its agent's stream, and the thread that resumes it hangs off that.
 */
function Chat({ manage, open }: { manage: (agentId: string) => void; open?: { agentId: string; threadId?: string } }) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [target, setTarget] = useState<ChatTarget | null>(open ? { kind: "agent", id: open.agentId } : null);
  const [thread, setThread] = useState(open?.threadId ?? "");
  const [query, setQuery] = useState("");
  const [activity, setActivity] = useState<ChatActivity>({ rooms: [], agents: [] });
  const [seen, setSeen] = useState<Record<string, number>>(readSeen);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    const load = () => Promise.all([
      api.get<{items: Room[]}>("/rooms"),
      api.get<{items: Agent[]}>("/agents"),
      // One request for the whole rail's counters, rather than one per conversation.
      api.get<ChatActivity>("/chat/activity").catch(() => ({ rooms: [], agents: [] })),
    ])
      .then(([roomResult, agentResult, activityResult]) => {
        if (!live) return;
        setRooms(roomResult.items); setAgents(agentResult.items); setActivity(activityResult);
        setTarget((current) => {
          if (current) return current;
          const fallback = roomResult.items.find((item) => item.is_default) ?? roomResult.items[0];
          return fallback ? { kind: "room", id: fallback.room_id } : null;
        });
      })
      .catch((exception) => { if (live) setError(exception); });
    load();
    // Slow poll: the roster, its presence dots, and how much each conversation has moved.
    const timer = setInterval(load, 5_000);
    return () => { live = false; clearInterval(timer); };
  }, []);

  // What each conversation has had said in it, and what was read.
  const totals = useMemo(() => conversationTotals(activity), [activity]);
  const unread = (key: string) => unreadCount(totals, seen, key);
  const targetKey = target ? `${target.kind}:${target.id}` : "";
  // Looking at a conversation reads it, and keeps reading it while it stays open.
  useEffect(() => {
    if (!targetKey || !(targetKey in totals)) return;
    if (seen[targetKey] === totals[targetKey]) return;
    const next = { ...readSeen(), ...seen, [targetKey]: totals[targetKey] };
    writeSeen(next);
    setSeen(next);
  }, [targetKey, totals, seen]);

  // Opening a thread creates it if the message does not have one yet, exactly as
  // "reply in thread" does in Slack.
  async function openThread(message: Message) {
    try {
      const opened = message.thread ?? await api.post<Thread>(`/messages/${message.message_id}/threads`);
      setThread(opened.thread_id);
    } catch (exception) { setError(exception); }
  }

  async function createRoom() {
    const name = prompt("Room name");
    if (!name) return;
    try {
      const created = await api.post<Room>("/rooms", { name });
      setRooms((current) => [...current, created]);
      setTarget({ kind: "room", id: created.room_id }); setThread("");
    } catch (exception) { setError(exception); }
  }

  const filter = query.trim().toLowerCase();
  const shownRooms = rooms.filter((item) => !filter || item.name.toLowerCase().includes(filter));
  const shownAgents = agents.filter((item) => !filter || item.name.toLowerCase().includes(filter));
  const activeRoom = target?.kind === "room" ? rooms.find((item) => item.room_id === target.id) ?? null : null;
  const activeAgent = target?.kind === "agent" ? agents.find((item) => item.agent_id === target.id) ?? null : null;

  return <section className="chat-page"><div className="page-head">
      <div className="page-head-title">
        <h1>Chat</h1>
        <div className="sub">Chat with agents directly or collaborate in shared rooms. Each agent keeps its own conversation context, and any message can carry a thread with a session of its own.</div>
      </div>
      <div className="row toolbar"><button className="sm" onClick={() => void createRoom()}>+ New room</button></div>
    </div><ErrorBanner value={error} />
    <div className={`chat-shell ${thread ? "with-thread" : ""}`}>
      <aside className="card chat-rail">
        {rooms.length + agents.length > SEARCHABLE_AT && <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" />}
        <div className="rail-heading"><span>Rooms</span><button className="rail-add" onClick={() => void createRoom()} title="New room" aria-label="New room"><Icon name="plus" /></button></div>
        {shownRooms.map((item) => <button key={item.room_id} className={`rail-item ${activeRoom?.room_id === item.room_id ? "active" : ""}`} onClick={() => { setTarget({ kind: "room", id: item.room_id }); setThread(""); }}><span className="hash">#</span><span className="label">{item.name}</span><Unread count={unread(`room:${item.room_id}`)} /></button>)}
        {!shownRooms.length && <div className="rail-empty">{filter ? "No matching room." : "No rooms yet."}</div>}
        <div className="rail-heading"><span>Direct messages</span><span className="count">{shownAgents.length}</span></div>
        {shownAgents.map((item) => <button key={item.agent_id} className={`rail-item ${activeAgent?.agent_id === item.agent_id ? "active" : ""}`} onClick={() => { setTarget({ kind: "agent", id: item.agent_id }); setThread(""); }}><span className={`dot ${item.online ? "ONLINE" : "OFFLINE"} ${item.working ? "working" : ""}`} title={item.working ? `${item.name} is thinking` : undefined} /><span className="label">{item.name}</span><Unread count={unread(`agent:${item.agent_id}`)} /></button>)}
        {!shownAgents.length && <div className="rail-empty">{filter ? "No matching agent." : "No agents registered."}</div>}
      </aside>
      {activeRoom ? <RoomChat key={activeRoom.room_id} room={activeRoom} agents={agents} onThread={openThread} />
        : activeAgent ? <AgentChat key={activeAgent.agent_id} agent={activeAgent} agents={agents} onThread={openThread} action={<button className="sm" onClick={() => manage(activeAgent.agent_id)}>Manage</button>} />
        : <div className="card chat-main"><div className="chat-blank">Pick a room or an agent on the left to start talking.</div></div>}
      {thread && <ThreadPanel key={thread} threadId={thread} agents={agents} onClose={() => setThread("")} />}
    </div>
  </section>;
}

function AgentModels({ agent }: { agent: Agent }) {
  const catalog = modelCatalogFromCapabilities(agent.capabilities);
  const initialSelection = defaultModelSelection(catalog);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [secretNames, setSecretNames] = useState<string[]>([]);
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
        api.get<{items: ConfigMap[]}>("/config-maps"),
      ]);
      const usable = secretValueNames(secretResult.items, agent.agent_id);
      setProfiles(profileResult.items); setSecretNames(usable); setSecretId((current) => current || usable[0] || "");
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
      setFlow(await api.post<LLMAuthFlow>(`/agents/${agent.agent_id}/llm-auth`, { provider: selectedProvider.id, auth_method: authMethod, secret_value: authMethod === "api_key" ? secretId : null }));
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
      <div className={`wizard-step ${!selectedProvider ? "locked" : ""}`}><div className="step-title"><span>2</span><div><h3>Sign in</h3><p className="muted small">Use one of the authentication methods supported by {selectedProvider?.name ?? "the provider"}.</p></div></div>{selectedProvider && <><div className="field"><label>Authentication method</label><select value={authMethod} onChange={(event) => { setAuthMethod(event.target.value as "api_key" | "oauth"); setFlow(null); }} disabled={!selectedProvider.auth.length}>{selectedProvider.auth.map((method) => <option key={method.type} value={method.type}>{method.type === "api_key" ? "API key" : method.subscription ? "Subscription OAuth" : "OAuth"} — {method.name}</option>)}</select></div>{authMethod === "api_key" && <div className="field"><label>Secret value holding the API key</label><select value={secretId} onChange={(event) => setSecretId(event.target.value)}><option value="">Select a secret value</option>{secretNames.map((key) => <option key={key} value={key}>{key}</option>)}</select>{!secretNames.length && <p className="muted small">Declare a secret value on a config map in Resources, and make that map visible to this agent.</p>}</div>}<div className="row"><button className="primary" onClick={startAuthentication} disabled={!agent.online || !selectedProvider.reported || !selectedProvider.auth.length || (authMethod === "api_key" && !secretId)}>{connected ? "Sign in again" : "Start sign-in"}</button>{connected && <span className="badge COMPLETED">CONNECTED{selectedProvider.configuredAuthType ? ` · ${selectedProvider.configuredAuthType}` : ""}</span>}</div>{flow && <div className="auth-flow"><div className="spread"><b>Authentication</b><span className={`badge ${flow.status === "succeeded" ? "COMPLETED" : flow.status === "failed" ? "FAILED" : "RUNNING"}`}>{flow.status.toUpperCase().replace("_", " ")}</span></div>{flow.event?.type === "device_code" && <div className="device-code"><p>Open the provider sign-in page and enter this one-time code:</p><code>{flow.event.user_code}</code><a className="btn primary" href={flow.event.verification_uri} target="_blank" rel="noreferrer">Open sign-in page</a></div>}{flow.event?.type === "auth_url" && <div><p>{flow.event.instructions || "Complete sign-in in your browser."}</p><a className="btn primary" href={flow.event.url} target="_blank" rel="noreferrer">Open sign-in page</a></div>}{["info", "progress"].includes(String(flow.event?.type)) && <p>{flow.event?.message}</p>}{flow.prompt && <div className="auth-prompt"><p>{flow.prompt.message}</p>{flow.prompt.type === "select" ? <select value={promptValue || flow.prompt.options?.find((option) => option.id === "device_code")?.id || flow.prompt.options?.[0]?.id || ""} onChange={(event) => setPromptValue(event.target.value)}>{flow.prompt.options?.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select> : <input value={promptValue} placeholder={flow.prompt.placeholder || "Paste the authorization result"} onChange={(event) => setPromptValue(event.target.value)} />}<button onClick={answerPrompt} disabled={flow.prompt.type !== "select" && !promptValue}>Continue</button></div>}{flow.error && <div className="error-text">{flow.error}</div>}{!["succeeded", "failed", "cancelled"].includes(flow.status) && <button className="sm danger" onClick={() => api.del(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}`).then(() => setFlow({ ...flow, status: "cancelled" })).catch(setError)}>Cancel sign-in</button>}</div>}</>}</div>
      <div className={`wizard-step ${!connected ? "locked" : ""}`}><div className="step-title"><span>3</span><div><h3>Choose model</h3><p className="muted small">Model selection unlocks after provider authentication succeeds.</p></div></div>{connected ? <><div className="agent-form"><div className="field full"><label>Profile name</label><input placeholder={`${selectedProvider?.name ?? "LLM"} profile`} value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} /></div><div className="field"><label>Model</label><select value={profile.model} onChange={(event) => setProfile({ ...profile, model: event.target.value })}>{availableModels.map((model) => <option key={model.id} value={model.id}>{model.name} ({model.id})</option>)}</select></div><div className="field"><label>Reasoning level</label><select value={profile.thinking_level} onChange={(event) => setProfile({ ...profile, thinking_level: event.target.value })}><option>off</option><option>minimal</option><option>low</option><option>medium</option><option>high</option><option>xhigh</option><option>max</option></select></div></div><details><summary>Advanced custom endpoint</summary><div className="row"><input placeholder="Custom base URL (optional)" value={profile.base_url} onChange={(event) => setProfile({ ...profile, base_url: event.target.value })} /><select value={profile.api} onChange={(event) => setProfile({ ...profile, api: event.target.value })}><option value="">Built-in provider</option><option>openai-responses</option><option>openai-completions</option><option>anthropic-messages</option><option>google-generative-ai</option></select></div></details><button className="primary" onClick={createProfile} disabled={!profile.name.trim() || !profile.model}>Save and use profile</button></> : <div className="empty compact">Complete provider sign-in to choose a model.</div>}</div></div>
    <div><h3>Saved profiles</h3>{profiles.map((item) => <div className="resource-row" key={item.profile_id}><div><b>{item.name}</b>{item.is_default && <span className="badge COMPLETED">ACTIVE</span>}<div className="muted">{item.provider} / {item.model} · {item.thinking_level}</div></div><div className="row"><button className="sm" disabled={item.is_default} onClick={() => api.put(`/agents/${agent.agent_id}/llm-profile/${item.profile_id}`, {}).then(load).catch(setError)}>Use</button><button className="sm danger" disabled={item.is_default} onClick={() => api.del(`/agents/${agent.agent_id}/llm-profiles/${item.profile_id}`).then(load).catch(setError)}>Delete</button></div></div>)}{!profiles.length && <div className="empty compact">No LLM profiles configured.</div>}</div>
  </div>;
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


/**
 * Who can import this.
 *
 * `all` is the resting state and stays neutral; anything narrower is a deliberate
 * restriction and is worth picking out of a column of otherwise identical badges.
 */
function VisibilityBadge({ item }: { item: Partial<Scope> }) {
  const { visibility } = scopeOf(item);
  return <span
    className={`badge scope-badge ${visibility}`}
    title={visibility === "selected" ? "Only the agents chosen on this resource" : visibility === "none" ? "No agent can import this" : "Every agent in this account"}
  >{describeScope(item)}</span>;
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
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [entries, setEntries] = useState<ConfigEntry[]>(Object.entries(initial?.normal_values ?? {}).map(([key, value]) => ({ key, value: String(value) })).concat(initial ? [] : [{ key: "", value: "" }]));
  // A stored value is never returned, so a configured row starts blank and is sent as
  // null, which keeps it. Typing into one replaces it.
  const [secrets, setSecrets] = useState<SecretEntry[]>((initial?.secret_values ?? []).map((item) => ({ key: item.key, value: "", stored: item.configured ? item.key : undefined })));
  const [scope, setScope] = useState<Scope>(initial ? { visibility: initial.visibility, agent_ids: initial.agent_ids } : DEFAULT_SCOPE);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  function update(index: number, patch: Partial<ConfigEntry>) { setEntries((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry)); }
  function updateSecret(index: number, patch: Partial<SecretEntry>) { setSecrets((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry)); }
  async function save() {
    setError(null);
    const clean = entries.map((entry) => ({ key: entry.key.trim(), value: entry.value })).filter((entry) => entry.key || entry.value);
    const cleanSecrets = secrets.map((entry) => ({ ...entry, key: entry.key.trim() })).filter((entry) => entry.key);
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    if (clean.some((entry) => !entry.key)) { setError(new Error("Every value needs a key.")); return; }
    if (new Set(clean.map((entry) => entry.key)).size !== clean.length) { setError(new Error("Value keys must be unique.")); return; }
    if (new Set(cleanSecrets.map((entry) => entry.key)).size !== cleanSecrets.length) { setError(new Error("Secret value names must be unique.")); return; }
    try {
      const body = {
        name: name.trim(), title: title.trim() || name.trim(), description: description.trim(),
        normal_values: Object.fromEntries(clean.map((entry) => [entry.key, entry.value])),
        secret_values: Object.fromEntries(cleanSecrets.map((entry) => [entry.key, keptEntry(entry) ? null : entry.value])),
        ...scope,
      };
      if (initial) await api.put(`/config-maps/${initial.config_map_id}`, body); else await api.post("/config-maps", body);
      done();
    } catch (exception) { setError(exception); }
  }
  return <section><div className="page-head"><div><button className="sm" onClick={cancel}>← Resources</button><h1>{initial ? `Edit ${initial.name}` : "New config map"}</h1><div className="sub">Ordinary values are stored and shown as-is. A secret value is stored encrypted, never shown again, and reaches an agent only over its own channel.</div></div><div className="row"><button className="primary" onClick={save}>{initial ? "Save changes" : "Create config map"}</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="card editor-card">
      <div className="field"><label>Name</label><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="confluence" /><p className="muted small">Letters, digits, <code>_</code>, <code>.</code> and <code>-</code> &mdash; this is the file name in git and on the agent.</p></div>
      <div className="field"><label>Title</label><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Confluence" /></div>
      <div className="field"><label>Description</label><textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this configures" /></div>
      <VisibilityPicker agents={agents} scope={scope} setScope={setScope} />
      <div className="section-head"><div><h2>Values</h2><p className="muted small">Non-sensitive settings, exported to git as-is.</p></div><button className="sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}>+ Add value</button></div>
      <div className="table-wrap"><table className="entry-table"><thead><tr><th>Key</th><th>Value</th><th /></tr></thead><tbody>{entries.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => update(index, { key: event.target.value })} placeholder="CONFLUENCE_URL" /></td><td><textarea rows={1} value={entry.value} onChange={(event) => update(index, { value: event.target.value })} /></td><td><button className="sm danger" onClick={() => setEntries((current) => current.filter((_, position) => position !== index))}>Remove</button></td></tr>)}</tbody></table></div>
      <div className="section-head"><div><h2>Secret values</h2><p className="muted small">Only the <b>names</b> are exported to git. The values stay here, encrypted.</p></div><button className="sm" onClick={() => setSecrets((current) => [...current, { key: "", value: "" }])}>+ Add secret value</button></div>
      <div className="table-wrap"><table className="entry-table"><thead><tr><th>Name</th><th>Value</th><th /></tr></thead><tbody>{secrets.map((entry, index) => <tr key={index}><td><input value={entry.key} onChange={(event) => updateSecret(index, { key: event.target.value })} placeholder="CONFLUENCE_TOKEN" /></td><td><div className="value-row"><input type={revealed === index ? "text" : "password"} value={entry.value} onChange={(event) => updateSecret(index, { value: event.target.value })} placeholder={keptEntry(entry) ? "Unchanged" : "Not set"} autoComplete="new-password" /><button className="sm" onClick={() => setRevealed(revealed === index ? null : index)}>{revealed === index ? "Hide" : "Show"}</button></div></td><td><button className="sm danger" onClick={() => setSecrets((current) => current.filter((_, position) => position !== index))}>Remove</button></td></tr>)}{!secrets.length && <tr><td colSpan={3} className="muted">None declared.</td></tr>}</tbody></table></div>
    </div>
  </section>;
}

/** One article: its frontmatter fields, its markdown, and the images it references. */
function KnowledgeEditor({ initial, articles, agents, done, cancel }: { initial?: Article; articles: Article[]; agents: Agent[]; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [tags, setTags] = useState((initial?.tags ?? []).join(", "));
  const [content, setContent] = useState(initial?.content ?? "");
  const [parent, setParent] = useState(initial?.parent_id ?? "");
  const [assets, setAssets] = useState<string[]>(initial?.assets ?? []);
  const [scope, setScope] = useState<Scope>(initial ? { visibility: initial.visibility, agent_ids: initial.agent_ids } : DEFAULT_SCOPE);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // An article cannot be filed under itself or anything beneath it.
  const descendants = useMemo(() => {
    if (!initial) return new Set<string>();
    const found = new Set<string>([initial.knowledge_id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const item of articles) {
        if (item.parent_id && found.has(item.parent_id) && !found.has(item.knowledge_id)) {
          found.add(item.knowledge_id); grew = true;
        }
      }
    }
    return found;
  }, [initial, articles]);

  async function save() {
    setError(null);
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    const body = {
      name: name.trim(), description: description.trim(),
      tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      content, parent_id: parent || null, ...scope,
    };
    try {
      if (initial) await api.put(`/knowledge/${initial.knowledge_id}`, body);
      else await api.post("/knowledge", body);
      done();
    } catch (exception) { setError(exception); }
  }

  async function upload(file?: File) {
    if (!file || !initial) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()); let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 32_768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
      await api.put(`/knowledge/${initial.knowledge_id}/assets/${file.name}`, { name: file.name, data: btoa(binary), content_type: file.type || "application/octet-stream" });
      setAssets((current) => [...new Set([...current, file.name])].sort());
    } catch (exception) { setError(exception); }
  }

  async function removeAsset(asset: string) {
    if (!initial) return;
    try {
      await api.del(`/knowledge/${initial.knowledge_id}/assets/${asset}`);
      setAssets((current) => current.filter((item) => item !== asset));
    } catch (exception) { setError(exception); }
  }

  return <section><div className="page-head"><div><button className="sm" onClick={cancel}>← Resources</button><h1>{initial ? `Edit ${initial.name}` : "New article"}</h1><div className="sub">Markdown with frontmatter, exactly as it is stored in git. Images live beside the article and are referenced by name.</div></div><div className="row"><button className="primary" onClick={save}>{initial ? "Save changes" : "Create article"}</button><button onClick={cancel}>Cancel</button></div></div><ErrorBanner value={error} />
    <div className="card editor-card">
      <div className="field"><label>Name</label><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="How To Configure NFS Server on CentOS 7" /></div>
      <div className="field"><label>Description</label><textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this article covers" /></div>
      <div className="row">
        <div className="field"><label>Tags</label><input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="CentOS, NFS, Linux" /></div>
        <div className="field"><label>Filed under</label><select value={parent} onChange={(event) => setParent(event.target.value)}><option value="">Top level</option>{articles.filter((item) => !descendants.has(item.knowledge_id)).map((item) => <option key={item.knowledge_id} value={item.knowledge_id}>{item.name}</option>)}</select></div>
      </div>
      <VisibilityPicker agents={agents} scope={scope} setScope={setScope} />
      <div className="section-head"><div><h2>Content</h2><p className="muted small">Markdown. Reference an image as <code>![alt](image.png)</code>.</p></div><button className="sm" onClick={() => setPreview(!preview)}>{preview ? "Edit" : "Preview"}</button></div>
      {preview ? <div className="card markdown-preview"><Markdown text={content} /></div>
        : <textarea className="mono" rows={18} value={content} onChange={(event) => setContent(event.target.value)} placeholder="### Server&#10;&#10;Install nfs-utils." />}
      <div className="section-head"><div><h2>Images</h2><p className="muted small">{initial ? "Stored with the article and exported to git beside it." : "Save the article first, then add images."}</p></div>{initial && <label className="btn sm">Add image<input className="hidden" type="file" accept="image/*" onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} /></label>}</div>
      {assets.length ? <div className="key-pills">{assets.map((asset) => <span className="chip" key={asset}>{asset} <button className="chip-remove" onClick={() => void removeAsset(asset)} aria-label={`Remove ${asset}`}>✕</button></span>)}</div> : <p className="muted small">No images.</p>}
    </div>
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

type RepositorySync = { at: number; branch: string };
type SkillRepository = {
  url: string; provider: string; visibility: "public" | "private"; default_branch: string;
  token_configured: boolean; last_export: RepositorySync | null; last_import: RepositorySync | null; updated_at: number;
};
type BranchList = { default_branch: string; branches: string[] };
type PullCounts = { created: number; updated: number };
type PullResult = { branch: string; counts: { skills: PullCounts; config_maps: PullCounts; knowledge: PullCounts }; items: Array<{ kind: string; name: string; outcome: string; unset_secrets?: string[] }> };

/** Push account skills to a branch of a GitHub/GitLab repo, and pull them back. */
/** Every secret value name declared by a config map this agent can see. */
function secretValueNames(maps: ConfigMap[], agentId: string): string[] {
  const names = new Set<string>();
  for (const map of maps) {
    if (!visibleToAgent(map, agentId)) continue;
    for (const value of map.secret_values) if (value.configured) names.add(value.key);
  }
  return [...names].sort();
}

type SyncOutcome = { kind: "push" | "pull"; skills: string; configs: string; knowledge: string; branch: string; note?: string };

/** Inline so the CSP never has to allow an external asset. */
function GitHubMark() {
  return <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>;
}

/** A modal dialog; the backdrop and Escape both close it. */
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-head"><h2>{title}</h2><button className="sm" onClick={onClose} aria-label="Close">✕</button></div>
      <div className="modal-body">{children}</div>
    </div>
  </div>;
}

const TOKEN_HELP: Record<string, { href: string; steps: string }> = {
  github: {
    href: "https://github.com/settings/personal-access-tokens",
    steps: "GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens. Give it access to this repository with Contents: Read and write.",
  },
  gitlab: {
    href: "https://gitlab.com/-/user_settings/personal_access_tokens",
    steps: "GitLab → Preferences → Access tokens. Create one with the api scope, or read_repository plus write_repository.",
  },
};

/** Git integration: connection settings, then export and import, each on demand. */
/** `owner/repo` from a clone URL, for a control that should not print a whole URL. */
function repositoryLabel(url: string): string {
  const path = String(url ?? "").replace(/\.git$/, "").split("/").filter(Boolean);
  return path.length >= 2 ? path.slice(-2).join("/") : "";
}

function SkillRepositoryPanel({ skills, maps, articles, reload, onStatus }: { skills: number; maps: number; articles: number; reload: () => void; onStatus?: (repository: SkillRepository | null) => void }) {
  const [open, setOpen] = useState(false);
  const [repository, setRepository] = useState<SkillRepository | null>(null);
  const [url, setUrl] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("private");
  const [token, setToken] = useState("");
  const [branches, setBranches] = useState<BranchList | null>(null);
  const [panel, setPanel] = useState<"" | "export" | "import">("");
  const [pushBranch, setPushBranch] = useState("");
  const [pullBranch, setPullBranch] = useState("");
  const [message, setMessage] = useState("");
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "push" | "pull">("");
  const [error, setError] = useState<unknown>(null);
  const connected = Boolean(repository?.url) && (repository?.visibility === "public" || Boolean(repository?.token_configured));
  const help = TOKEN_HELP[repository?.provider || (url.includes("gitlab") ? "gitlab" : "github")];

  async function load() {
    try {
      const result = await api.get<SkillRepository>("/skill-repository");
      setRepository(result); setUrl(result.url); setVisibility(result.visibility || "private");
      // The page shows when it last synced; this is the only fetch of it either way.
      onStatus?.(result);
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { void load(); }, []);
  // The branch list steers both halves, so fetch it as soon as there is a connection.
  useEffect(() => {
    if (!open || !connected || branches) return;
    api.get<BranchList>("/skill-repository/branches")
      .then((result) => { setBranches(result); setPullBranch((current) => current || result.default_branch); })
      // Surface the reason. Swallowing it here reads as "no branches found", which
      // is indistinguishable from an empty repository and hides the real fault.
      .catch((exception) => { setBranches({ default_branch: "", branches: [] }); setError(exception); });
  }, [open, connected, branches]);

  async function run(job: "save" | "push" | "pull", work: () => Promise<SyncOutcome | null>) {
    setBusy(job); setError(null); setOutcome(null);
    try { setOutcome(await work()); } catch (exception) { setError(exception); } finally { setBusy(""); }
  }

  const save = () => run("save", async () => {
    // A null token keeps the stored one; an empty string on a public repo clears it.
    const keep = repository?.token_configured && !token.trim();
    const saved = await api.put<SkillRepository>("/skill-repository", { url, visibility, token: keep ? null : token.trim() });
    setRepository(saved); setToken(""); setBranches(null);
    return null;
  });

  const push = () => run("push", async () => {
    const result = await api.post<{skills: number; config_maps: number; knowledge: number; branch: string}>(
      "/account/export", { branch: pushBranch.trim(), message: message.trim() || undefined });
    setBranches(null); await load();
    return {
      kind: "push", branch: result.branch,
      skills: `${result.skills} skill${result.skills === 1 ? "" : "s"}`,
      configs: `${result.config_maps} config map${result.config_maps === 1 ? "" : "s"}`,
      knowledge: `${result.knowledge} article${result.knowledge === 1 ? "" : "s"}`,
    };
  });

  const pull = () => run("pull", async () => {
    const result = await api.post<PullResult>("/account/import", { branch: pullBranch });
    reload(); await load();
    const unset = [...new Set(result.items.flatMap((item) => item.unset_secrets ?? []))];
    // A skipped item is in neither count, so without this the branch would look like it
    // imported cleanly while something on it was quietly left behind.
    const skipped = result.items.filter((item) => item.outcome === "conflict").map((item) => item.name);
    const describe = (part: PullCounts) => `${part.created} added, ${part.updated} updated`;
    const notes = [
      skipped.length ? `Skipped, a different ${skipped.length === 1 ? "item" : "items"} here already owns the name: ${skipped.join(", ")}` : "",
      unset.length ? `Secret values still to set: ${unset.join(", ")}` : "",
    ].filter(Boolean);
    return {
      kind: "pull", branch: result.branch,
      skills: describe(result.counts.skills),
      configs: describe(result.counts.config_maps),
      knowledge: describe(result.counts.knowledge),
      note: notes.join(" · ") || undefined,
    };
  });

  const disconnect = () => {
    if (!confirm("Disconnect this repository? The stored token is deleted; nothing in the repository changes.")) return;
    api.del("/skill-repository")
      .then(() => { setRepository(null); setUrl(""); setToken(""); setBranches(null); setPanel(""); setOutcome(null); })
      .catch(setError);
  };

  const lastSync = (entry?: { at: number; branch: string } | null) =>
    entry ? `${formatTime(entry.at)} · ${entry.branch}` : "never";

  // Three states, all of them read from what is stored: connected, a repository that
  // cannot be reached with what it has, and nothing configured at all.
  const attention = Boolean(repository?.url) && !connected;
  const label = repositoryLabel(repository?.url ?? "");

  return <>
    <button
      className="git-button sm"
      onClick={() => setOpen(true)}
      title={label
        ? `${label}${repository?.provider ? ` · ${repository.provider}` : ""}${attention ? " — a token is needed to reach it" : ""}`
        : "Keep skills, config maps and knowledge in a Git repository"}
    >
      <GitHubMark />
      {connected ? "Git connected" : attention ? "Git needs attention" : "Configure Git"}
      {connected && <span className="dot ONLINE" />}
      {attention && <span className="dot DRAINING" />}
    </button>
    {open && <Modal title="Git integration" onClose={() => setOpen(false)}>
      <ErrorBanner value={error} />
      <p className="muted small">Keep this account&rsquo;s skills and config maps in a repository, so they can be reviewed and moved between deployments like code. The repository holds a <code>skills/</code>, <code>config-maps/</code> and <code>knowledge/</code> folder.</p>

      <div className="modal-section">
        <h3>Repository</h3>
        <div className="field"><label>URL</label><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://github.com/owner/repo" /><p className="muted small">GitHub or GitLab, self-hosted included. The provider is inferred from the host.</p></div>
        <div className="field"><label>Visibility</label><select value={visibility} onChange={(event) => setVisibility(event.target.value as "public" | "private")}><option value="private">Private</option><option value="public">Public</option></select><p className="muted small">{visibility === "public" ? "Readable without a token. Exporting still writes to it, so a token is needed to push." : "A token is required to read or write."}</p></div>
        <div className="field">
          <label>Access token {visibility === "public" && <span className="muted">(only needed to export)</span>}</label>
          <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={repository?.token_configured ? "Stored — leave blank to keep it" : "Paste the token"} autoComplete="new-password" title={help.steps} />
          <p className="muted small">{help.steps} <a href={help.href} target="_blank" rel="noreferrer">Open token settings</a>. Zidane stores it encrypted and never shows it again.</p>
        </div>
        <div className="row"><button className="primary" onClick={save} disabled={busy !== "" || !url.trim()}>{busy === "save" ? "Saving…" : "Save settings"}</button>{repository?.url && <button className="danger" onClick={disconnect}>Disconnect</button>}</div>
      </div>

      <div className="modal-section">
        <h3>Status</h3>
        <div className="kv-grid">
          <span>Connection</span><span>{connected ? <span className="badge COMPLETED">CONNECTED</span> : <span className="badge OFFLINE">NOT CONNECTED</span>}{repository?.provider && <span className="muted small"> {repository.provider} · {repository.visibility}</span>}</span>
          <span>Branches</span><span className="muted">{branches ? branches.branches.length || "none found" : connected ? "checking…" : "—"}</span>
          <span>Last export</span><span className="muted">{lastSync(repository?.last_export)}</span>
          <span>Last import</span><span className="muted">{lastSync(repository?.last_import)}</span>
        </div>
      </div>

      <div className="row modal-actions">
        <button className={panel === "import" ? "active" : ""} onClick={() => setPanel(panel === "import" ? "" : "import")} disabled={!connected}>↓ Import</button>
        <button className={panel === "export" ? "active" : ""} onClick={() => setPanel(panel === "export" ? "" : "export")} disabled={!connected}>↑ Export</button>
      </div>

      {panel === "import" && <div className="modal-section">
        <h3>Import from a branch</h3>
        <p className="muted small">The branch wins for anything it holds. Nothing here is deleted, and a secret value keeps whatever is already stored.</p>
        <div className="field"><label>Remote branch</label><select value={pullBranch} onChange={(event) => setPullBranch(event.target.value)} disabled={!branches?.branches.length}>{(branches?.branches ?? []).map((name) => <option key={name} value={name}>{name}{name === branches?.default_branch ? " (default)" : ""}</option>)}{!branches?.branches.length && <option value="">No branches found</option>}</select></div>
        <button className="primary" onClick={pull} disabled={busy !== "" || !pullBranch}>{busy === "pull" ? "Syncing…" : "Sync from branch"}</button>
      </div>}

      {panel === "export" && <div className="modal-section">
        <h3>Export to a branch</h3>
        <p className="muted small">Commits {skills} skill{skills === 1 ? "" : "s"}, {maps} config map{maps === 1 ? "" : "s"} and {articles} article{articles === 1 ? "" : "s"}. A secret value goes by <b>name only</b> &mdash; its value stays here.</p>
        <div className="field"><label>Git branch</label><input list="repo-branches" value={pushBranch} onChange={(event) => setPushBranch(event.target.value)} placeholder="new branch, or pick an existing one" /><datalist id="repo-branches">{(branches?.branches ?? []).map((name) => <option key={name} value={name} />)}</datalist><p className="muted small">Created from {branches?.default_branch || "the default branch"} if it does not exist yet.</p></div>
        <div className="field"><label>Commit message <span className="muted">(optional)</span></label><input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Export Zidane account resources" /></div>
        <button className="primary" onClick={push} disabled={busy !== "" || !pushBranch.trim() || (!skills && !maps && !articles)}>{busy === "push" ? "Exporting…" : "Export to branch"}</button>
      </div>}

      {outcome && <div className="banner ok repo-outcome">
        <b>{outcome.kind === "push" ? "Exported to" : "Imported from"} {outcome.branch}</b>
        <span>Skills: {outcome.skills}</span>
        <span>Config maps: {outcome.configs}</span>
      <span>Knowledge: {outcome.knowledge}</span>
        {outcome.note && <span className="warn-text">{outcome.note}</span>}
      </div>}
    </Modal>}
  </>;
}

/** Skills and config maps in one place, with the shared git repository beneath them. */
/** The knowledge tree, indented by parent. */
function KnowledgeRows({ articles, parent, depth, edit, remove }: { articles: Article[]; parent: string | null; depth: number; edit: (item: Article) => void; remove: (item: Article) => void }) {
  const children = articles.filter((item) => (item.parent_id ?? null) === parent);
  return <>{children.map((item) => <Fragment key={item.knowledge_id}>
    <tr>
      <td><ResourceName name={item.name} description={item.description} depth={depth} onOpen={() => edit(item)} /></td>
      <td>{item.tags.length ? <div className="key-pills">{item.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div> : <span className="muted">—</span>}</td>
      <td className="muted">{item.assets.length || "—"}</td>
      <td><VisibilityBadge item={item} /></td>
      <td className="muted nowrap" title={formatTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
      <td className="row-actions"><RowActions edit={() => edit(item)} remove={() => remove(item)} label={item.name} /></td>
    </tr>
    <KnowledgeRows articles={articles} parent={item.knowledge_id} depth={depth + 1} edit={edit} remove={remove} />
  </Fragment>)}</>;
}

/**
 * A resource's name, which is the thing the row is scanned for.
 *
 * Clickable, because opening the editor is what a name is for; the description under it
 * is only rendered when the resource actually has one.
 */
function ResourceName({ name, secondary, description, depth, onOpen }: {
  name: string; secondary?: string; description?: string; depth?: number; onOpen: () => void;
}) {
  return <div className="resource-name" style={depth ? { paddingLeft: `${depth * 18}px` } : undefined}>
    <button className="link name-link" onClick={onOpen} title={`Open ${name}`}>{name}</button>
    {secondary && <div className="muted small mono">{secondary}</div>}
    {description && <div className="muted small ellipsis-2">{description}</div>}
  </div>;
}

/** Edit stays in reach; delete goes behind the overflow, as everywhere else. */
function RowActions({ edit, remove, label }: { edit: () => void; remove: () => void; label: string }) {
  return <div className="row actions">
    <button className="sm" onClick={edit}>Edit</button>
    <OverflowMenu label={`More actions for ${label}`}>
      <button className="menu-item danger" onClick={remove}>Delete…</button>
    </OverflowMenu>
  </div>;
}

/** Rows that keep the table's shape while the first load is in flight. */
function SkeletonRows({ columns, rows = 4 }: { columns: number; rows?: number }) {
  return <>{Array.from({ length: rows }, (_, row) => <tr key={row} className="skeleton-row">
    {Array.from({ length: columns }, (_, column) => <td key={column}><span className="skeleton" /></td>)}
  </tr>)}</>;
}

/** Nothing here yet, and the one thing worth doing about it. */
function NoResources({ title, blurb, action }: { title: string; blurb: string; action: ReactNode }) {
  return <div className="empty-state">
    <Icon name="stack" className="empty-icon" />
    <b>{title}</b>
    <span className="muted small">{blurb}</span>
    {action}
  </div>;
}

/** What a delete needs said about it before it happens. */
type PendingDelete = { title: string; name: string; blurb: string; confirm: string; run: () => Promise<void> };

const RESOURCE_COPY = {
  skills: {
    label: "Skills",
    blurb: "Reusable instructions and workflows available to agents, as account-level SKILL.md files.",
    create: "+ New skill",
    emptyTitle: "No skills yet",
    emptyBlurb: "A skill gives every agent that imports it the same reusable capability.",
  },
  config: {
    label: "Config maps",
    blurb: "Shared configuration an agent applies to its environment. Secret values are stored encrypted and never displayed again.",
    create: "+ New config map",
    emptyTitle: "No config maps yet",
    emptyBlurb: "A config map shares settings and credential names across your agents.",
  },
  knowledge: {
    label: "Knowledge",
    blurb: "Reference content agents can search. An article can be filed under another, and carries its own images.",
    create: "+ New article",
    emptyTitle: "No knowledge yet",
    emptyBlurb: "Write an article, or pull a branch that already has some.",
  },
} as const;

/**
 * The account's shareable resources: skills, config maps, and knowledge.
 *
 * One card per kind behind a segmented tab, because they are three lists of the same
 * shape rather than three pages. Search and the visibility filter are client-side over
 * what is already loaded — the lists are small enough that a round trip per keystroke
 * would be slower than the filter, and neither touches what is stored.
 */
function Resources() {
  const [section, setSection] = useState<"skills" | "config" | "knowledge">("skills");
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [maps, setMaps] = useState<ConfigMap[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [repository, setRepository] = useState<SkillRepository | null>(null);
  const [editingSkill, setEditingSkill] = useState<AccountSkillDetail | "new" | null>(null);
  const [editingMap, setEditingMap] = useState<ConfigMap | "new" | null>(null);
  const [editingArticle, setEditingArticle] = useState<Article | "new" | null>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"any" | Visibility>("any");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<PendingDelete | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const search = useRef<HTMLInputElement | null>(null);

  async function load() {
    setBusy(true);
    try {
      setError(null);
      const [skillResult, mapResult, knowledgeResult, agentResult] = await Promise.all([
        api.get<{items: AccountSkill[]}>("/skills"),
        api.get<{items: ConfigMap[]}>("/config-maps"),
        api.get<{items: Article[]}>("/knowledge"),
        api.get<{items: Agent[]}>("/agents"),
      ]);
      setSkills(skillResult.items); setMaps(mapResult.items);
      setArticles(knowledgeResult.items); setAgents(agentResult.items);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); setLoaded(true); }
  }
  useEffect(() => { void load(); }, []);
  // A note is an acknowledgement, not a record; it should not still be there later.
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(""), 4_000);
    return () => clearTimeout(timer);
  }, [note]);
  // "/" reaches the search box, as it does in every list this size.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      event.preventDefault();
      search.current?.focus();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  async function beginEditSkill(item: AccountSkill) { try { setError(null); setEditingSkill(await api.get<AccountSkillDetail>(`/skills/${item.skill_id}`)); } catch (exception) { setError(exception); } }
  // The listing omits content and assets to stay cheap; the editor needs both.
  async function beginEditArticle(item: Article) { try { setError(null); setEditingArticle(await api.get<Article>(`/knowledge/${item.knowledge_id}`)); } catch (exception) { setError(exception); } }

  /** Every delete goes through the same dialog; only the words differ. */
  async function confirmDelete() {
    if (!pending) return;
    setRemoving(true);
    try { await pending.run(); setPending(null); await load(); }
    catch (exception) { setError(exception); setPending(null); }
    finally { setRemoving(false); }
  }
  function removeSkill(item: AccountSkill) {
    setPending({
      title: "Delete skill?", name: item.name, confirm: "Delete skill",
      blurb: "Agents may no longer be able to use it after their next sync. Copies already imported are not removed. This cannot be undone.",
      run: async () => { await api.del(`/skills/${item.skill_id}`); setNote(`Skill “${item.name}” deleted.`); },
    });
  }
  function removeMap(item: ConfigMap) {
    setPending({
      title: "Delete config map?", name: item.title || item.name, confirm: "Delete config map",
      blurb: "Its values, including the encrypted ones, go with it. Agents lose it on their next sync. This cannot be undone.",
      run: async () => { await api.del(`/config-maps/${item.config_map_id}`); setNote(`Config map “${item.name}” deleted.`); },
    });
  }
  function removeArticle(item: Article) {
    const nested = articles.filter((other) => other.parent_id === item.knowledge_id).length;
    setPending({
      title: "Delete knowledge article?", name: item.name, confirm: "Delete article",
      blurb: `${nested ? `Everything filed under it goes too — ${nested} article${nested === 1 ? "" : "s"}. ` : ""}Agents lose it on their next sync. This cannot be undone.`,
      run: async () => { await api.del(`/knowledge/${item.knowledge_id}`); setNote(`“${item.name}” deleted.`); },
    });
  }

  function saved(what: string) { setEditingSkill(null); setEditingMap(null); setEditingArticle(null); setNote(what); void load(); }
  if (editingSkill) return <SkillEditor initial={editingSkill === "new" ? undefined : editingSkill} agents={agents} done={() => saved(editingSkill === "new" ? "Skill created." : "Skill updated.")} cancel={() => setEditingSkill(null)} />;
  if (editingMap) return <ConfigMapEditor initial={editingMap === "new" ? undefined : editingMap} agents={agents} done={() => saved(editingMap === "new" ? "Config map created." : "Config map updated.")} cancel={() => setEditingMap(null)} />;
  if (editingArticle) return <KnowledgeEditor initial={editingArticle === "new" ? undefined : editingArticle} articles={articles} agents={agents} done={() => saved(editingArticle === "new" ? "Article created." : "Article updated.")} cancel={() => setEditingArticle(null)} />;

  const needle = query.trim().toLowerCase();
  const hit = (...fields: (string | undefined)[]) =>
    !needle || fields.some((field) => (field ?? "").toLowerCase().includes(needle));
  const inScope = (item: Partial<Scope>) => scope === "any" || scopeOf(item).visibility === scope;
  const shownSkills = skills.filter((item) => hit(item.name) && inScope(item));
  const shownMaps = maps.filter((item) => hit(item.name, item.title, item.description) && inScope(item));
  const shownArticles = articles.filter((item) => hit(item.name, item.description, item.tags.join(" ")) && inScope(item));
  // A filtered tree cannot be drawn as one — a match whose parent was filtered out has
  // nothing to hang from — so a filter flattens the list and says so by indenting nothing.
  const filtering = Boolean(needle) || scope !== "any";

  const sections = [["skills", "Skills", skills.length], ["config", "Config maps", maps.length], ["knowledge", "Knowledge", articles.length]] as const;
  const copy = RESOURCE_COPY[section];
  const create = () => (section === "skills" ? setEditingSkill("new") : section === "config" ? setEditingMap("new") : setEditingArticle("new"));
  const shown = section === "skills" ? shownSkills.length : section === "config" ? shownMaps.length : shownArticles.length;
  const total = section === "skills" ? skills.length : section === "config" ? maps.length : articles.length;
  const sync = [repository?.last_export, repository?.last_import]
    .filter(Boolean)
    .sort((left, right) => (right?.at ?? 0) - (left?.at ?? 0))[0];

  const toolbar = <div className="row resource-toolbar">
    <label className="search-field">
      <Icon name="search" className="search-icon" />
      <input
        ref={search}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }}
        placeholder={`Search ${copy.label.toLowerCase()}…`}
        aria-label={`Search ${copy.label.toLowerCase()}`}
      />
      <kbd title="Press / to search">/</kbd>
    </label>
    <label className="filter-field">
      <span>Visibility</span>
      <select value={scope} onChange={(event) => setScope(event.target.value as "any" | Visibility)}>
        <option value="any">All</option>
        <option value="all">All agents</option>
        <option value="selected">Selected agents</option>
        <option value="none">No agents</option>
      </select>
    </label>
    <span className="grow" />
    {filtering && <span className="muted small nowrap">{shown} of {total}</span>}
    {sync && <span className="muted small nowrap" title={`${formatTime(sync.at)} · ${sync.branch}`}>Last synced {formatAgo(sync.at)}</span>}
  </div>;

  return <section className="settings-page resources-page">
    <div className="page-head">
      <div className="page-head-title">
        <h1>Resources</h1>
        <div className="sub">
          Manage the skills, configuration, and knowledge available to your agents. An imported
          resource stays as it is until that agent syncs again.
        </div>
      </div>
      <div className="row toolbar">
        <SkillRepositoryPanel skills={skills.length} maps={maps.length} articles={articles.length} reload={load} onStatus={setRepository} />
        <button className="sm" onClick={load} disabled={busy}>{busy ? "Refreshing…" : "Refresh"}</button>
      </div>
    </div>

    {Boolean(error) && <div className="banner error spread">
      <span>Unable to load resources. {error instanceof globalThis.Error ? error.message : ""}</span>
      <button className="sm" onClick={load} disabled={busy}>Retry</button>
    </div>}
    {note && <div className="banner ok spread"><span>{note}</span><button className="sm link" onClick={() => setNote("")}>Dismiss</button></div>}

    <div className="row section-tabs" role="tablist">
      {sections.map(([key, label, count]) => <button
        key={key}
        role="tab"
        aria-selected={section === key}
        className={`section-tab ${section === key ? "active" : ""}`}
        onClick={() => { setSection(key); setQuery(""); }}
      >{label}<span className="count">{count}</span></button>)}
    </div>

    <div className="card resource-card">
      <div className="section-head">
        <div><h2>{copy.label}</h2><p className="muted small">{copy.blurb}</p></div>
        <button className="accent sm" onClick={create}>{copy.create}</button>
      </div>
      {(total > 0 || filtering) && toolbar}

      {section === "skills" && (skills.length || !loaded
        ? <div className="table-wrap"><table className="resource-table">
          <thead><tr><th>Name</th><th>Visibility</th><th className="size-column">Size</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={5} /> : shownSkills.map((item) => <tr key={item.skill_id}>
              <td><ResourceName name={item.name} onOpen={() => void beginEditSkill(item)} /></td>
              <td><VisibilityBadge item={item} /></td>
              <td className="muted nowrap size-column" title={`${item.size_bytes.toLocaleString()} bytes`}>{formatBytes(item.size_bytes)}</td>
              <td className="muted nowrap" title={formatTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
              <td className="row-actions"><RowActions edit={() => void beginEditSkill(item)} remove={() => removeSkill(item)} label={item.name} /></td>
            </tr>)}
            {loaded && !shownSkills.length && <tr><td colSpan={5}><div className="empty compact">Nothing matches this search.</div></td></tr>}
          </tbody>
        </table></div>
        : <NoResources title={copy.emptyTitle} blurb={copy.emptyBlurb} action={<button className="accent sm" onClick={create}>{copy.create}</button>} />)}

      {section === "config" && (maps.length || !loaded
        ? <div className="table-wrap"><table className="resource-table">
          <thead><tr><th>Name</th><th>Values</th><th>Secret values</th><th>Visibility</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={6} /> : shownMaps.map((item) => <tr key={item.config_map_id}>
              <td><ResourceName name={item.title || item.name} secondary={item.title !== item.name ? item.name : undefined} onOpen={() => setEditingMap(item)} /></td>
              <td>{Object.keys(item.normal_values).length ? <div className="key-pills">{Object.keys(item.normal_values).sort().map((key) => <span className="chip" key={key}>{key}</span>)}</div> : <span className="muted">None</span>}</td>
              <td>{item.secret_values.length ? <div className="key-pills">{item.secret_values.map((value) => <span className={`chip ${value.configured ? "" : "muted"}`} key={value.key} title={value.configured ? "A value is stored" : "Declared, no value set"}>{value.configured ? "🔒 " : "○ "}{value.key}</span>)}</div> : <span className="muted">None</span>}</td>
              <td><VisibilityBadge item={item} /></td>
              <td className="muted nowrap" title={formatTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
              <td className="row-actions"><RowActions edit={() => setEditingMap(item)} remove={() => removeMap(item)} label={item.name} /></td>
            </tr>)}
            {loaded && !shownMaps.length && <tr><td colSpan={6}><div className="empty compact">Nothing matches this search.</div></td></tr>}
          </tbody>
        </table></div>
        : <NoResources title={copy.emptyTitle} blurb={copy.emptyBlurb} action={<button className="accent sm" onClick={create}>{copy.create}</button>} />)}

      {section === "knowledge" && (articles.length || !loaded
        ? <div className="table-wrap"><table className="resource-table">
          <thead><tr><th>Article</th><th>Tags</th><th>Images</th><th>Visibility</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={6} /> : filtering
              ? shownArticles.map((item) => <tr key={item.knowledge_id}>
                <td><ResourceName name={item.name} description={item.description} onOpen={() => void beginEditArticle(item)} /></td>
                <td>{item.tags.length ? <div className="key-pills">{item.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div> : <span className="muted">—</span>}</td>
                <td className="muted">{item.assets.length || "—"}</td>
                <td><VisibilityBadge item={item} /></td>
                <td className="muted nowrap" title={formatTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
                <td className="row-actions"><RowActions edit={() => void beginEditArticle(item)} remove={() => removeArticle(item)} label={item.name} /></td>
              </tr>)
              : <KnowledgeRows articles={articles} parent={null} depth={0} edit={(item) => void beginEditArticle(item)} remove={removeArticle} />}
            {loaded && filtering && !shownArticles.length && <tr><td colSpan={6}><div className="empty compact">Nothing matches this search.</div></td></tr>}
          </tbody>
        </table></div>
        : <NoResources title={copy.emptyTitle} blurb={copy.emptyBlurb} action={<button className="accent sm" onClick={create}>{copy.create}</button>} />)}
    </div>

    {pending && <Modal title={pending.title} onClose={() => setPending(null)}>
      <p><b>{pending.name}</b></p>
      <p className="muted small">{pending.blurb}</p>
      <div className="modal-foot">
        <button className="sm" onClick={() => setPending(null)}>Cancel</button>
        <button className="sm danger strong" onClick={() => void confirmDelete()} disabled={removing}>{removing ? "Deleting…" : pending.confirm}</button>
      </div>
    </Modal>}
  </section>;
}

/** A labelled value in the details card, with a copy control when it is an identifier. */
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="detail-field">
    <small>{label}</small>
    <div className="detail-value">{children}</div>
  </div>;
}

/**
 * The account: who you are, and the keys an agent registers with.
 *
 * A registration key's secret exists for exactly one response — the create call — so it
 * is shown in a dialog that says as much and is gone once dismissed. Everything after
 * that is a prefix, which is enough to tell two keys apart and no use to anyone else.
 */
function Account() {
  const [me, setMe] = useState<any>(null);
  const [keys, setKeys] = useState<AgentKey[]>([]);
  const [keyName, setKeyName] = useState("agent-registration");
  const [rawKey, setRawKey] = useState("");
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<AgentKey | null>(null);
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    try {
      const result = await api.post<{api_key: string}>("/agent-keys", { name: keyName });
      setCreating(false);
      setRawKey(result.api_key);
      await load();
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  async function revoke(item: AgentKey) {
    setBusy(true);
    try { await api.del(`/agent-keys/${item.key_id}`); setRevoking(null); await load(); }
    catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);

  const active = keys.filter((item) => !item.revoked).length;
  return <section className="settings-page">
    <div className="page-head">
      <div className="page-head-title">
        <h1>Account</h1>
        <div className="sub">Manage your email identity and agent registration credentials.</div>
      </div>
      <div className="row toolbar"><button className="sm" onClick={load}>Refresh</button></div>
    </div>
    <ErrorBanner value={error} />

    {me && <div className="card">
      <h2>Account details</h2>
      <div className="detail-grid">
        <Detail label="Email"><span className="detail-text">{me.email}</span></Detail>
        <Detail label="User ID">
          <code className="mono ellipsis" title={me.user_id}>{me.user_id}</code>
          <CopyButton value={me.user_id} label="user ID" />
        </Detail>
        <Detail label="Member since">{formatDay(me.created)}</Detail>
        <Detail label="Active keys">{active}</Detail>
      </div>
    </div>}

    <div className="card">
      <div className="spread section-head">
        <div>
          <h2>Agent registration keys</h2>
          <p className="muted small">Registration keys let an agent register with this account and exchange the key for short-lived session credentials. Revoking one invalidates every session derived from it.</p>
        </div>
        <button className="accent sm" onClick={() => setCreating(true)}><Icon name="plus" /> Generate key</button>
      </div>

      {keys.length > 0
        ? <div className="table-wrap"><table className="key-table">
          <thead><tr><th>Name</th><th>Key prefix</th><th>Created</th><th>Status</th><th /></tr></thead>
          <tbody>{keys.map((item) => <tr key={item.key_id}>
            <td>{item.name}</td>
            <td><code className="mono">{item.prefix}…</code></td>
            <td className="muted">{formatStamp(item.created_at)}</td>
            <td><span className={`badge state-pill ${item.revoked ? "OFFLINE" : "ONLINE"}`}>
              <span className={`dot ${item.revoked ? "OFFLINE" : "ONLINE"}`} aria-hidden="true" />
              {item.revoked ? "Revoked" : "Active"}
            </span></td>
            <td className="row-actions"><OverflowMenu label={`Actions for ${item.name}`}>
              <button className="menu-item" onClick={() => void navigator.clipboard?.writeText(item.prefix)}>Copy prefix</button>
              {!item.revoked && <button className="menu-item danger" onClick={() => setRevoking(item)}>Revoke key…</button>}
            </OverflowMenu></td>
          </tr>)}</tbody>
        </table></div>
        : <div className="empty-state">
          <Icon name="key" className="empty-icon" />
          <b>No registration keys</b>
          <span className="muted small">Create a registration key to connect your first agent.</span>
          <button className="accent sm" onClick={() => setCreating(true)}><Icon name="plus" /> Generate key</button>
        </div>}
    </div>

    {creating && <Modal title="Create registration key" onClose={() => setCreating(false)}>
      <label className="field"><span>Name</span>
        <input
          value={keyName}
          onChange={(event) => setKeyName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && keyName.trim()) void createKey(); }}
          placeholder="agent-registration"
          autoFocus
        />
        <small className="muted">A label for you — it is not part of the credential.</small>
      </label>
      <div className="modal-foot">
        <button className="sm" onClick={() => setCreating(false)}>Cancel</button>
        <button className="accent sm" onClick={createKey} disabled={busy || !keyName.trim()}>{busy ? "Generating…" : "Generate key"}</button>
      </div>
    </Modal>}

    {rawKey && <Modal title="Registration key created" onClose={() => setRawKey("")}>
      <p className="muted small">Set it as <code className="mono">ZIDANE_AGENT_API_KEY</code> when starting the agent.</p>
      <div className="secret-row">
        <code className="mono secret">{rawKey}</code>
        <CopyButton value={rawKey} label="registration key" text="Copy key" />
      </div>
      <div className="banner warn">This key is shown once. Store it somewhere secure — closing this dialog is the last you will see of it.</div>
      <div className="modal-foot"><button className="accent sm" onClick={() => setRawKey("")}>Done</button></div>
    </Modal>}

    {revoking && <Modal title="Revoke registration key?" onClose={() => setRevoking(null)}>
      <p>Agents using <b>{revoking.name}</b> (<code className="mono">{revoking.prefix}…</code>) will no longer be able to register, and every session already derived from it stops working. This cannot be undone.</p>
      <div className="modal-foot">
        <button className="sm" onClick={() => setRevoking(null)}>Cancel</button>
        <button className="sm danger strong" onClick={() => revoke(revoking)} disabled={busy}>{busy ? "Revoking…" : "Revoke key"}</button>
      </div>
    </Modal>}
  </section>;
}

function App() {
  const [authenticated, setAuthenticated] = useState(isAuthenticated());
  const [page, setPage] = useState(() => location.hash.replace(/^#\/?/, "") || "fleet");
  useEffect(() => { const changed = () => setPage(location.hash.replace(/^#\/?/, "") || "fleet"); addEventListener("hashchange", changed); return () => removeEventListener("hashchange", changed); }, []);
  function navigate(route: string) { setPage(route); location.hash = route; }
  if (!authenticated) return <Login ready={() => setAuthenticated(true)} />;
  const agentRoute = /^agents\/([^/]+)\/([^/]+)$/.exec(page);
  // A deep link into one conversation, and optionally one thread inside it.
  const chatRoute = /^chat\/([^/]+)(?:\/([^/]+))?$/.exec(page);
  const pages: Record<string, JSX.Element> = { fleet: <Fleet manage={(agentId) => navigate(`agents/${agentId}/overview`)} />, chat: <Chat manage={(agentId) => navigate(`agents/${agentId}/overview`)} />, state: <Resources />, schedule: <AccountSchedule manage={(agentId) => navigate(`agents/${agentId}/schedule`)} resume={(agentId, threadId) => navigate(`chat/${agentId}/${threadId}`)} />, account: <Account /> };
  const content = agentRoute ? <AgentPage agentId={agentRoute[1]} section={agentRoute[2]} navigate={navigate} />
    // Keyed by the route so following a second link re-opens the panel rather than
    // leaving the first thread on screen.
    : chatRoute ? <Chat key={page} manage={(agentId) => navigate(`agents/${agentId}/overview`)} open={{ agentId: chatRoute[1], threadId: chatRoute[2] }} />
    : pages[page] ?? pages.fleet;
  return <div className="app"><nav className="sidebar"><div className="brand">zi<span>dane</span></div>{[["fleet", "Agent"], ["chat", "Chat"], ["state", "Resources"], ["schedule", "Schedule"], ["account", "Account"]].map(([key, label]) => <button key={key} className={`nav-link ${(page === key || (key === "fleet" && Boolean(agentRoute)) || (key === "chat" && Boolean(chatRoute))) ? "active" : ""}`} onClick={() => navigate(key)}>{label}</button>)}<div className="sidebar-footer"><button onClick={() => logout().then(() => setAuthenticated(false))}>Sign out</button></div></nav><main className="main">{content}</main></div>;
}

createRoot(document.getElementById("root")!).render(<App />);
