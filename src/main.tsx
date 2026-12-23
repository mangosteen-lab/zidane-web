import { Fragment, FormEvent, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { AccountSchedule } from "./components/accountSchedule";
import { CopyButton, CopyableId, IconButton, MenuItem, OverflowMenu, useCopy } from "./components/controls";
import { Icon, IconName } from "./components/icons";
import { ArticleView, ConfigView, Fact, SkillView, categoryOf } from "./components/resourceView";
import { ThemeToggle, useTheme } from "./components/theme";
import { ToastProvider, useToast } from "./components/toast";
import {
  Avatar, Badge, Banner, Card, EmptyState, ErrorNotice, Field, FilterSelect, Modal,
  PageHeader, SearchField, SectionHeader, SkeletonRows, Spinner, StatusBadge, Tabs,
  Toolbar, Tone, errorMessage, useConfirm,
} from "./components/ui";
import { AgentSchedule } from "./components/agentSchedule";
import { AgentDiscord } from "./components/agentDiscord";
import { AgentResources, SYNC_HELP, connectorsSupported, storageSupported, syncFromAccount } from "./components/agentStorage";
import { AgentConnectors as AgentConnectorsPanel, ConnectorFromTemplate, ConnectorPicker } from "./components/connectors";
import { GitIntegration, type SkillRepository } from "./components/gitIntegration";
import { TimezoneSelect } from "./components/timezone";
import { useTimezone } from "./lib/timezone";
import { usePwa } from "./lib/pwa";
import { KnowledgeRepoForm, type SkillTemplate, SkillTemplatePicker } from "./components/skillTemplates";
import { ServiceMark, hasServiceMark, markKey } from "./components/serviceMarks";
import { headlessLoginMethod, preferredLoginMethod } from "./lib/llmAuth";
import { modelBlockAdvice, modelBlockState, type ModelBlock } from "./lib/modelBlock";
import type { Connector, ConnectorTemplate, TemplateInput } from "./lib/connectors";
import { api, download, isAuthenticated, login, logout, signup } from "./lib/api";
import { AgentAvatar, AgentIcon, IconBearer } from "./lib/agentIcon";
import { AgentActivity, JoinOrganization, Organization, RoomPeople } from "./components/organization";
import { MyOrg, RoomDetail, RoomMember, forgetMe, isActiveMember, personLabel, useMe } from "./lib/org";
import { MentionToken, applyMention, mentionMatches, mentionToken } from "./lib/mentions";
import {
  BUILT_IN_COMMANDS, ChatActivity, clockTime, CommandSigil, commandKey, commandToken,
  conversationTotals, dayLabel, InboxCause, InboxEntry, InboxTier, inboxEntries, mergeSeen,
  opensNewDay, sameBlock, scopeUnread, splitCommand,
} from "./lib/chatFormat";
import {
  exactBytes, exactTime, formatAgo, formatBytes, formatDay, formatDuration, formatElapsed,
  formatStamp, plural,
} from "./lib/format";
import { EMOJI, emojiLabel, searchEmoji } from "./lib/emoji";
import { defaultModelSelection, modelCatalogFromCapabilities } from "./lib/modelCatalog";
import { CategoryScope, DEFAULT_SCOPE, Scope, SkillLike, SkillScope, Visibility, describeScope, describeSkillScope, resolveSkillScope, scopeOf, toggleAgent, visibleToAgent } from "./lib/scope";
import { Markdown, MentionText } from "./lib/markdown";
import { Turn, conversationFromEvents } from "./lib/conversation";
import { relativeTime } from "./lib/cron";

type Agent = {
  agent_id: string; name: string; agent_version: string; description: string;
  capacity: number; status: string; online: boolean; working?: boolean; last_seen: number;
  capabilities: Record<string, unknown>; telemetry?: Record<string, any>;
  icon?: AgentIcon | null;
  /** Where it runs, as it said on its last connection — which is where an upgrade runs. */
  hostname?: string; platform?: string; arch?: string;
  /** The newest release this server knows of, and whether this agent is behind it. */
  latest_version?: string | null; update_available?: boolean;
  /** What the model provider said the last time this agent tried, while it still holds. */
  llm_block?: ModelBlock | null;
  /** Set on an agent in a shared room that this account does not own. */
  owner?: { user_id: string; display_name: string };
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
type AccountSkill = SkillScope & { skill_id: string; name: string; category: string; size_bytes: number; updated_at: number };
type AccountSkillDetail = AccountSkill & { content: string };
/**
 * A category, which nobody creates: it exists because skills declare it.
 *
 * `following` is how many of them defer to it, and so how many a change here would
 * actually move — the rest state their own visibility and outrank it.
 */
type SkillCategory = CategoryScope & { skills: number; following: number };
type Room = {
  room_id: string; name: string; is_default: boolean;
  // Set on a room shared with the organization; a personal room has none of these.
  org_id?: string | null; owner_id?: string; member_count?: number; agent_ids?: string[];
};
type Thread = { thread_id: string; agent_id: string | null; room_id: string | null; parent_message_id: string; title: string; status: "live" | "compacted"; reply_count?: number; last_activity: number; created: number };
type Article = {
  knowledge_id: string; parent_id: string | null; name: string; description: string;
  tags: string[]; content: string; assets: string[];
} & Scope & { updated_at: number };
type Message = {
  message_id: string; author_type: string; author_id: string; text: string; created: number;
  /** Who wrote it, when a person did — a shared room has more than one. */
  author_name?: string | null;
  /** Agents still working on this message, and since when. */
  working?: Array<{ agent_id: string; name: string; since: number }>;
  /** Emoji to whoever put them there — agents working on it, and people in the room. */
  reactions?: Record<string, Array<{ id: string; name: string; kind: "agent" | "user" }>>;
  thread?: Thread | null;
  // Set only on a message the control plane generated — today, a scheduled run's report.
  kind?: string | null; outcome?: string | null; subject?: string | null; duration?: string | null;
};
type Memory = { id: string; text: string; tags: string[]; sensitivity: string; expires_at?: number };
/** A skill a `$command` can name. The agent owns the list; this is what it advertises. */
type SkillHint = { name: string; description?: string };
/** A conversation the agent has undertaken to come back to. */
type FollowUp = { id: string; conversation_id: string; note: string; minutes: number; due_at: number; attempts: number };
type AgentKey = { key_id: string; name: string; prefix: string; created_at: number; revoked: boolean };

/**
 * How an agent's presence reads, everywhere it is shown.
 *
 * Three states, deliberately unequal. Working is the loud one — teal, the accent this
 * console reserves for what is live, with the label spelled `Working…` and a ring
 * pulsing off the dot — because it is the only state that is *happening* rather than
 * merely being the case, and the question a person actually arrives with is which agent
 * is executing right now. Online is the quiet green that says nothing is wrong; offline
 * is grey rather than red, since an agent that is not connected has not failed, and a
 * page of red pills teaches people to ignore red.
 *
 * The word is always drawn beside the colour: `Working…` is what carries the state to
 * a screen reader and to anyone who does not see teal as teal.
 */
type Presenting = { online: boolean; working?: boolean; telemetry?: Record<string, any>; llm_block?: ModelBlock | null };

/**
 * Whether the agent has told us which model it runs under.
 *
 * Only the agent knows — the profile is agent-owned — so it says so in every heartbeat,
 * `null` when nothing is selected. An agent that has not sent one yet is *unknown*, not
 * unconfigured: `llm` is always present in a heartbeat, so its absence means no
 * heartbeat has landed, and accusing a freshly registered agent of having no model
 * would be a badge that clears itself a second later.
 */
function hasModel(agent: Presenting): boolean {
  const telemetry = agent.telemetry;
  if (!telemetry || !("llm" in telemetry)) return true;
  return Boolean(telemetry.llm?.provider);
}

function presenceOf(agent: Presenting): { tone: Tone; label: string; pulse?: boolean; title?: string } {
  if (agent.working) return { tone: "accent", label: "Working…", pulse: true };
  if (!agent.online) return { tone: "neutral", label: "Offline" };
  // Online and unusable is its own state, and the loudest thing about a new agent that
  // does nothing when you talk to it. It belongs here rather than only on the agent
  // page: the rail and the chat header are where somebody is about to ask it something.
  if (!hasModel(agent)) {
    return { tone: "warn", label: "No model", title: "This agent is connected but has no model selected. Choose a provider and model on its Models page — until then it cannot answer." };
  }
  // Connected, with a model, and the provider refusing to serve it. Online was a true
  // statement about the socket and a misleading one about the agent: this is the same
  // argument as No model, one step further along.
  const blocked = modelBlockState(agent.llm_block);
  if (blocked) return { tone: blocked.tone, label: blocked.label, title: blocked.title };
  return { tone: "ok", label: "Online" };
}


/**
 * The sentence behind the badge, where there is room for one.
 *
 * `Presence` can only afford two words in a rail. This is the rest of it: what the
 * provider said, whether anything else is configured to answer with, and the one
 * action that would end it. `alternatives` is the count of other saved profiles —
 * only a page that has loaded them can know, which is why it is passed in rather
 * than read here.
 */
function ModelBlockNotice({ agent, alternatives, onFix }: {
  agent: Agent; alternatives?: number; onFix?: () => void;
}) {
  const state = modelBlockState(agent.llm_block);
  if (!state) return null;
  const block = agent.llm_block!;
  return <Banner
    tone={state.tone}
    action={onFix ? <button className="btn-secondary btn-sm" onClick={onFix}>Open Models</button> : undefined}
  >
    <b>{state.label}</b> <span className="muted small">· last refused {formatAgo(block.since)}</span>
    <div>{state.title}</div>
    {alternatives !== undefined && <div>{modelBlockAdvice(state, alternatives)}</div>}
    {/* The provider's own words, already redacted on the agent: the category is a
        guess made from them, and somebody debugging needs the original. */}
    {block.detail && <div className="muted small ellipsis" title={block.detail}>{block.detail}</div>}
  </Banner>;
}

/**
 * The one status component. The rail, the chat header, the hover card, the agent page
 * and the fleet table all render this, so a state cannot come to mean two things in two
 * places — and making working louder was one edit rather than five.
 */
function Presence({ agent }: { agent: Presenting }) {
  const state = presenceOf(agent);
  return <StatusBadge
    tone={state.tone}
    label={state.label}
    pulse={state.pulse}
    title={state.title}
    className={agent.working ? "status-working" : undefined}
  />;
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

/** What the installer prints when it finishes, and the only thing that upgrades an agent. */
const UPGRADE_SCRIPT_URL = "https://raw.githubusercontent.com/mangosteen-lab/zidane-agent/main/scripts/upgrade-container.sh";

export function upgradeCommand(container = "<container>") {
  return `curl -fsSL ${UPGRADE_SCRIPT_URL} | sudo bash -s -- ${container}`;
}

/**
 * That an agent is behind the newest release, and what to do about it.
 *
 * Kept out of `Presence` on purpose. Presence is one state and this is not one: an
 * agent three releases old is working perfectly well, and saying so where `Online`
 * goes would replace a fact somebody needs with one they can act on later.
 *
 * It is a button rather than a hint because the answer is a command to run somewhere
 * else, and a badge that cannot tell you where is a badge that sends you looking.
 */
function UpdateBadge({ agent }: { agent: Agent }) {
  const [open, setOpen] = useState(false);
  if (!agent.update_available) return null;
  return <>
    <button
      className="badge tone-warn badge-action"
      onClick={() => setOpen(true)}
      title={`Running ${agent.agent_version || "an unknown version"}; ${agent.latest_version} is out. Click for how to upgrade.`}
    >
      <Icon name="download" />Update available
    </button>
    {open && <UpgradeDialog agent={agent} onClose={() => setOpen(false)} />}
  </>;
}

/**
 * How to upgrade this agent, which is a command on its host rather than a button here.
 *
 * The console has no way in and is not getting one: the agent runs unprivileged in a
 * container that mounts nothing but its own state, so it cannot replace itself, and
 * giving it the means would give the same means to every command a session runs. So
 * this says exactly where to go and what to type, and says why it is not doing it.
 */
function UpgradeDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const command = upgradeCommand();
  return <Modal
    title="Update available"
    description={`${agent.name} is running ${agent.agent_version || "an unknown version"}. The newest release is ${agent.latest_version}.`}
    onClose={onClose}
    footer={<button className="btn-secondary" onClick={onClose}>Close</button>}
  >
    <div className="stack">
      <p className="muted small">
        An upgrade replaces the container on the host it runs on{agent.hostname ? <> — it last reported <code className="mono">{agent.hostname}</code></> : null}.
        The console cannot do it from here: the agent has no way to reach its own host, which is what keeps a session inside the container from reaching out of it.
      </p>
      <p className="muted small">Run this there, with the container name you gave it at install:</p>
      <div className="row">
        <code className="config-block mono">{command}</code>
        <CopyButton value={command} label="the upgrade command" />
      </div>
      <p className="muted small">
        It runs the target release's own installer, keeps the state directory as it is,
        and rolls back if the new container will not stay up. An agent installed as a
        service rather than a container is upgraded by re-running its installer.
      </p>
    </div>
  </Modal>;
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

function Login({ ready }: { ready: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(null); setBusy(true);
    try {
      if (mode === "signup") await signup(email, password, name.trim());
      else await login(email, password);
      ready();
    }
    catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  return <main className="login-wrap"><form className="login" onSubmit={submit}>
    <h1>zi<span>dane</span></h1>
    <p>{mode === "signup" ? "Create your personal Zidane account." : "Sign in with your email to manage autonomous Pi agents."}</p>
    <ErrorNotice error={error} />
    {mode === "signup" && <Field label="Your name" help="What people in your organization see you called.">
      <input value={name} autoComplete="name" maxLength={80} onChange={(event) => setName(event.target.value)} />
    </Field>}
    <Field label="Email">
      <input value={email} type="email" autoComplete="email" required onChange={(event) => setEmail(event.target.value)} />
    </Field>
    <Field label="Password">
      <input value={password} type="password" minLength={10} required autoComplete={mode === "signup" ? "new-password" : "current-password"} onChange={(event) => setPassword(event.target.value)} />
    </Field>
    <button className="btn-primary btn-lg btn-block" disabled={busy}>
      {busy && <Spinner />}{mode === "signup" ? "Create account" : "Sign in"}
    </button>
    <button type="button" className="btn-ghost btn-block" onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setError(null); }}>
      {mode === "signup" ? "Already have an account? Sign in" : "Create account"}
    </button>
  </form></main>;
}

/** One entry in a chat stream, already resolved to who said it and when. */
type Post = {
  id: string; author: string; time: number; body: ReactNode; message?: Message; text?: string;
  /** Set when the author is one of this account's agents: what its hover card is about. */
  agent?: Agent;
  /** Somebody else's agent in a shared room: its face, with no card to manage it from. */
  face?: IconBearer;
  /** This row's conversation is the one open in the panel beside it. */
  active?: boolean;
};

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
function MessageBody({ message, mentions, mentionProps }: {
  message: Message; mentions: string[];
  /** What makes an `@agent` in the text open the card its name opens anywhere else. */
  mentionProps?: (name: string) => Record<string, unknown> | undefined;
}) {
  if (message.kind) return <MessageEvent message={message} mentions={mentions} mentionProps={mentionProps} />;
  // A command is stored as it was typed and resolved on the agent, so it is still here
  // to be shown — as the instruction it is, rather than as stray text.
  const command = message.author_type === "user" ? splitCommand(message.text) : null;
  const builtIn = command?.sigil === "\\";
  return <div className="chat-text">
    {command && <span className="command-chip" title={builtIn
      ? `Runs the built-in ${command.name} command on the agent`
      : `Runs the ${command.name} skill on the agent`}>
      <Icon name="spark" />{command.sigil}{command.name}
    </span>}
    {command
      ? <MentionText text={command.rest} mentions={mentions} mentionProps={mentionProps} />
      : message.author_type === "user"
        ? <MentionText text={message.text} mentions={mentions} mentionProps={mentionProps} />
        : <Markdown text={message.text} mentions={mentions} mentionProps={mentionProps} />}
  </div>;
}

/** The title an event card wears, per kind. The first line of the text is the fallback. */
function eventTitle(message: Message): string {
  const failed = message.outcome === "error";
  if (message.kind === "task_report") return `Scheduled task ${failed ? "failed" : "completed"}`;
  if (message.kind === "connector_status") return failed ? "Connector stopped working" : "Connector is working again";
  if (message.kind === "prompt_failed") {
    // The subject is the agent's own word for what stopped it, so the card can say
    // whether waiting is the answer without the reader parsing a provider's error.
    if (message.subject === "rate_limit") return "Rate limited by the model provider";
    if (message.subject === "quota") return "Out of model quota";
    if (message.subject === "overloaded") return "Model provider overloaded";
    if (message.subject === "auth") return "Model provider rejected the credential";
    if (message.subject === "no_model") return "No model configured";
    return "The agent could not reply";
  }
  return message.text.split("\n")[0];
}

/**
 * A message nobody wrote: a scheduled run's report, a connector changing state, a reply
 * that failed. Drawn as an event rather than as speech, because in a long history the
 * thing you are looking for is usually the one that went wrong — and because reading a
 * rate limit as though the agent said it out loud gets the speaker wrong.
 */
function MessageEvent({ message, mentions, mentionProps }: {
  message: Message; mentions: string[];
  mentionProps?: (name: string) => Record<string, unknown> | undefined;
}) {
  const failed = message.outcome === "error";
  // The headline is the first line the server wrote; the body is everything after it.
  const [headline, ...rest] = message.text.split("\n");
  const report = rest.join("\n").trim();
  return <div className={`task-event ${failed ? "bad" : "ok"}`}>
    <div className="task-event-head">
      <Icon name={failed ? "cross" : "check"} className="task-event-icon" />
      <b>{eventTitle(message)}</b>
      {message.duration && <span className="muted small">Completed in {message.duration}</span>}
    </div>
    {message.kind === "task_report" && message.subject && <div className="task-event-subject">{message.subject}</div>}
    <div className="chat-text">{report
      ? <Markdown text={report} mentions={mentions} mentionProps={mentionProps} />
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

/** The flat transcript: a block per speaker, a divider per day. */
/**
 * One message in the stream.
 *
 * Its own component so that the agent who wrote it can carry a hover card: the avatar and
 * the name are in different corners of the block, and a hook per message is what lets
 * both of them open the one card.
 */
function ChatPost({ post, grouped, onOpen, hoverProps }: {
  post: Post; grouped: boolean; onOpen?: (message: Message) => void;
  /** What opens the card for whoever wrote this, where there is one to open. */
  hoverProps?: (post: Post) => Record<string, unknown> | undefined;
}) {
  const hover = hoverProps?.(post);
  const named = Boolean(hover);
  return <div className={`chat-msg ${grouped ? "grouped" : ""} ${post.active ? "open" : ""}`}>
    <div className="chat-gutter">
      {grouped
        ? <span className="chat-hover-time">{clockTime(post.time)}</span>
        : <span className={named ? "chat-identity" : undefined} {...hover}>
            {post.agent || post.face ? <AgentAvatar agent={post.agent ?? post.face} /> : <Avatar name={post.author} />}
          </span>}
    </div>
    <div>
      {!grouped && <div className="chat-meta">
        <span className={`chat-author ${named ? "chat-identity" : ""}`} {...hover}>{post.author}</span>
        <span className="chat-time" title={exactTime(post.time)}>{clockTime(post.time)}</span>
      </div>}
      {post.body}
    </div>
    {/* What you can do to this message, out of the way until it is wanted. */}
    {post.message && <div className="msg-actions">
      {onOpen && <button className="msg-action" onClick={() => onOpen(post.message!)} title="Open this conversation" aria-label="Open this conversation"><Icon name="thread" /></button>}
      <CopyMessage text={post.text ?? post.message.text} />
    </div>}
  </div>;
}

function ChatStream({ posts, empty, streamRef, onScroll, trailing, onOpen, hoverProps }: {
  posts: Post[]; empty: ReactNode; streamRef?: React.Ref<HTMLDivElement>; onScroll?: () => void;
  trailing?: ReactNode;
  /** Set on a list of conversations: a row is a door into the one it belongs to. */
  onOpen?: (message: Message) => void;
  /** What opens the card for whoever wrote a post; the card itself belongs to the page. */
  hoverProps?: (post: Post) => Record<string, unknown> | undefined;
}) {
  if (!posts.length) return <div className="chat-stream" ref={streamRef} onScroll={onScroll}><div className="chat-blank">{empty}{trailing}</div></div>;
  return <div className="chat-stream" ref={streamRef} onScroll={onScroll}>
    {posts.map((post, index) => {
      const previous = posts[index - 1];
      const divider = opensNewDay(previous?.time, post.time);
      // A day divider always restarts the block, whoever spoke last.
      const grouped = !divider && sameBlock(previous, post);
      return <Fragment key={post.id}>
        {divider && <div className="chat-day"><span>{dayLabel(post.time)}</span></div>}
        <ChatPost post={post} grouped={grouped} onOpen={onOpen} hoverProps={hoverProps} />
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
    return <IconButton icon="search" label={`Search ${label}`} onClick={() => setOpen(true)} />;
  }
  return <div className="search-field chat-search">
    <Icon name="search" className="search-icon" />
    <input
      ref={box} value={value} placeholder={`Search ${label}`} aria-label={`Search ${label}`}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => { if (event.key === "Escape") { setValue(""); setOpen(false); } }}
      onBlur={() => { if (!value) setOpen(false); }}
    />
  </div>;
}

/** Back to the newest, for a reader who has scrolled away from it. */
function JumpToLatest({ show, onClick }: { show: boolean; onClick: () => void }) {
  if (!show) return null;
  return <button className="jump-latest btn-sm" onClick={onClick}><Icon name="down" /> New messages</button>;
}

/**
 * Mention completion, shared by every composer that dispatches to agents.
 *
 * In a shared room the people are mentionable too. Only an agent's name dispatches
 * anything — writing to somebody is writing, not commanding — but a room is read by
 * more than one person now, and "@Bob can you look" needs to find Bob without anybody
 * having to remember how he spells himself.
 */
function useMentions(agents: Agent[], people: RoomMember[] = []) {
  const [mention, setMention] = useState<MentionToken | null>(null);
  const [highlight, setHighlight] = useState(0);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const restoreCaret = useRef<number | null>(null);
  const names = useMemo(
    () => [...agents.map((agent) => agent.name), ...people.map((person) => person.display_name)],
    [agents, people],
  );
  const matches = useMemo(() => mentionMatches(mention, names), [mention, names]);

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
    return <ul className="mention-menu">{matches.map((name, index) => {
      const named = agents.find((agent) => agent.name === name);
      // An agent of the same name wins the row: it is the one a mention would dispatch.
      const person = named ? undefined : people.find((item) => item.display_name === name);
      return <li key={name}>
        {/* onMouseDown, not onClick: a click blurs the textarea first and would close this. */}
        <button className={index === highlight ? "active" : ""} onMouseDown={(event) => { event.preventDefault(); complete(name, text, setText); }}>
          {named ? <AgentAvatar agent={named} size="sm" /> : <Avatar name={name} size="sm" />}
          <span className="name">@{name}</span>
          <span className="hint">{name === "all" ? "every agent"
            : person ? "in this room"
            : named?.online ? "online" : "offline"}</span>
        </button>
      </li>;
    })}</ul>;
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
      className="emoji-search" value={query} autoFocus placeholder="Search emoji" aria-label="Search emoji"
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
      <textarea ref={attach} value={value} placeholder={placeholder} rows={3} disabled={disabled} aria-label={placeholder}
        onChange={(event) => { setValue(event.target.value); onCaret?.(event.target.value, event.target.selectionStart); }}
        onClick={(event) => onCaret?.(value, event.currentTarget.selectionStart)}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (onKeyDown) { onKeyDown(event); if (event.defaultPrevented) return; }
          if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); onSend(); }
        }} />
      <div className="composer-bar">
        <div className="composer-tools">
          <IconButton icon="smiley" label="Insert an emoji" active={picking} onClick={() => setPicking(!picking)} disabled={disabled} className="btn-sm" />
          {picking && <EmojiPicker onPick={insert} onClose={() => setPicking(false)} />}
        </div>
        <span className="composer-hint">{hint}</span>
        <button className="btn-primary btn-sm" onClick={onSend} disabled={disabled || !value.trim()}>Send</button>
      </div>
    </div>
  </div>;
}

/** Poll one message stream. Both the main stream and a topic take this shape. */
function useStream(path: string) {
  const [state, setState] = useState<{items: Message[]; pending: string[]; thread?: Thread; parent?: Message | null}>({ items: [], pending: [] });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // What the last poll answered. A conversation is read four times a second and almost
  // always says the same thing; re-rendering a transcript that has not changed re-parses
  // every message's markdown, which is the most expensive thing the page does.
  const last = useRef("");
  useEffect(() => {
    let live = true;
    const refresh = () => api.get<any>(path)
      .then((result) => {
        if (!live) return;
        setLoaded(true);
        const seen = JSON.stringify(result);
        if (seen === last.current) return;
        last.current = seen;
        setState({ ...result, pending: result.pending ?? [] });
      })
      .catch((exception) => { if (live) setError(exception); });
    setLoaded(false); setState({ items: [], pending: [] }); last.current = "";
    refresh();
    // A tab nobody is looking at polls nothing, and catches up when it comes forward.
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 900);
    const wake = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", wake);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, [path]);
  return { state, setState, loaded, error, setError };
}

/**
 * The skills a `$command` can name, read from the agents in the conversation.
 *
 * Skills are agent-owned, so this is an RPC to each agent — fetched once when the
 * conversation opens rather than polled. An offline agent simply contributes none —
 * which is why the built-ins are not in here: they work on every agent, online or not,
 * and are completed from their own sigil instead.
 */
function useSkills(agentIds: string[]) {
  const [skills, setSkills] = useState<SkillHint[]>([]);
  const key = agentIds.join(",");
  useEffect(() => {
    let live = true;
    const ids = key ? key.split(",") : [];
    if (!ids.length) { setSkills([]); return; }
    void Promise.all(ids.map((id) => api.get<{items: SkillHint[]}>(`/agents/${id}/skills`).catch(() => ({ items: [] }))))
      .then((results) => {
        if (!live) return;
        // One entry per name: two agents carrying the same skill is the normal case.
        const seen = new Map<string, SkillHint>();
        for (const result of results) {
          for (const item of result.items ?? []) {
            const name = String(item.name ?? "").trim();
            if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), { name, description: item.description });
          }
        }
        setSkills([...seen.values()].sort((left, right) => left.name.localeCompare(right.name)));
      });
    return () => { live = false; };
  }, [key]);
  return skills;
}

/**
 * `$skill` and `\built-in` completion in the composer.
 *
 * A command is only a command as the first thing in a message — that is what the agent
 * resolves — so the menu opens on a leading `$` or `\` and nowhere else. Which sigil was
 * typed decides what is offered: `$` the agent's installed skills, `\` the handful of
 * commands built into every agent. The agent has the last word on what a name means;
 * this only saves the typing and the guessing.
 */
function useCommands(skills: SkillHint[]) {
  const [token, setToken] = useState<{ sigil: CommandSigil; name: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const matches = useMemo(() => {
    if (!token) return [];
    const prefix = commandKey(token.name);
    const source = token.sigil === "\\" ? BUILT_IN_COMMANDS : skills;
    return source.filter((skill) => commandKey(skill.name).startsWith(prefix)).slice(0, 8);
  }, [token, skills]);

  function complete(name: string, text: string, setText: (next: string) => void, caret: number) {
    setText(`${token?.sigil ?? "$"}${name} ${text.slice(caret)}`);
    setToken(null);
  }

  function keyDown(event: React.KeyboardEvent<HTMLTextAreaElement>, text: string, setText: (next: string) => void) {
    if (!token || !matches.length) return;
    const caret = event.currentTarget.selectionStart;
    if (event.key === "ArrowDown") { event.preventDefault(); setHighlight((current) => (current + 1) % matches.length); return; }
    if (event.key === "ArrowUp") { event.preventDefault(); setHighlight((current) => (current - 1 + matches.length) % matches.length); return; }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      complete((matches[highlight] ?? matches[0]).name, text, setText, caret);
      return;
    }
    if (event.key === "Escape") { event.preventDefault(); setToken(null); }
  }

  function menu(text: string, setText: (next: string) => void, caret: number) {
    if (!token || !matches.length) return null;
    return <ul className="mention-menu">{matches.map((skill, index) => <li key={skill.name}>
      {/* onMouseDown, not onClick: a click blurs the textarea first and would close this. */}
      <button className={index === highlight ? "active" : ""} onMouseDown={(event) => { event.preventDefault(); complete(skill.name, text, setText, caret); }}>
        <Icon name="spark" />
        <span className="name">{token.sigil}{skill.name}</span>
        {skill.description && <span className="hint">{skill.description}</span>}
      </button>
    </li>)}</ul>;
  }

  return {
    menu, keyDown,
    trackCaret: (value: string, caret: number) => {
      setToken(commandToken(value, caret));
      setHighlight(0);
    },
    close: () => setToken(null),
  };
}

/**
 * The people and agents of a shared room, kept fresh while it is open.
 *
 * A personal room has neither — its owner's whole roster answers in it — so nothing is
 * fetched for one.
 */
function useRoomDetail(roomId: string | undefined, shared: boolean) {
  const [detail, setDetail] = useState<RoomDetail | null>(null);
  useEffect(() => {
    if (!roomId || !shared) { setDetail(null); return; }
    let live = true;
    let last = "";
    const load = () => api.get<RoomDetail>(`/rooms/${roomId}`)
      .then((result) => {
        if (!live) return;
        const seen = JSON.stringify(result);
        if (seen === last) return;
        last = seen;
        setDetail(result);
      })
      .catch(() => undefined);
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 5_000);
    return () => { live = false; clearInterval(timer); };
  }, [roomId, shared]);
  return detail;
}

/**
 * The agents a room can mention.
 *
 * A personal room reaches the whole roster. A shared room reaches only the agents added
 * to it — yours drawn from your own roster, with everything it knows, and anybody else's
 * from the room, which says only what a member may see.
 */
function useReach(own: Agent[], room: Room | undefined): { reach: Agent[]; detail: RoomDetail | null; shared: boolean } {
  const shared = Boolean(room?.org_id);
  const detail = useRoomDetail(room?.room_id, shared);
  const reach = useMemo(() => {
    if (!shared) return own;
    const mine = new Map(own.map((agent) => [agent.agent_id, agent]));
    return (detail?.agents ?? []).map((item) => mine.get(item.agent_id) ?? {
      agent_id: item.agent_id, name: item.name, description: item.description, icon: item.icon,
      online: item.online, status: item.online ? "ONLINE" : "OFFLINE", owner: item.owner,
      agent_version: "", capacity: 0, last_seen: 0, capabilities: {},
    });
  }, [own, detail, shared]);
  return { reach, detail, shared };
}

/**
 * A conversation as it appears in the list: what it is about, and how it is going.
 *
 * The stream is a list of topics now, so a row has to answer "is this the one I mean"
 * on its own — the opening message, who started it, and what has happened since.
 */
function TopicMeta({ message, active, onOpen }: { message: Message; active?: boolean; onOpen: () => void }) {
  const thread = message.thread;
  const replies = thread?.reply_count ?? 0;
  return <button className={`topic-open ${active ? "active" : ""}`} onClick={onOpen} aria-current={active ? "true" : undefined}>
    <Icon name="thread" />
    {replies > 0
      ? <><span>{plural(replies, "reply", "replies")}</span><span className="muted">Last reply {clockTime(thread!.last_activity)}</span></>
      : <span>{thread ? "Open conversation" : "Reply in a conversation"}</span>}
    {thread?.status === "compacted" && <span className="muted">· archived</span>}
  </button>;
}

/**
 * The topic list: every conversation in this room or direct message.
 *
 * The main stream is no longer a transcript — it is what has been talked about. Sending
 * from here starts a new conversation, which is a thread from its first word, so the
 * whole exchange shares one Pi session.
 */
function TopicList({ scope, agent, room, agents: own, manage, onOpen, openThreadId, onDeleteRoom, onPeople }: {
  scope: { kind: "agent" | "room"; id: string };
  agent?: Agent; room?: Room; agents: Agent[];
  /** Who is in a shared room, and which agents answer there. */
  onPeople?: () => void;
  manage?: (agentId: string) => void;
  onOpen: (threadId: string) => void;
  /** The conversation open in the panel beside this list, if one is. */
  openThreadId?: string;
  /** Deleting the room this list belongs to, where that is allowed. */
  onDeleteRoom?: () => void;
}) {
  const [text, setText] = useState("");
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const log = useRef<HTMLDivElement | null>(null);
  const caret = useRef(0);
  const path = scope.kind === "agent" ? `/agents/${scope.id}/messages` : `/rooms/${scope.id}/messages`;
  const { state, setState, loaded, setError: setStreamError } = useStream(path);
  const me = useMe();
  const { reach: agents, detail, shared } = useReach(own, room);
  const reactions = useReactions((updated) => setState((current) => ({
    ...current,
    items: current.items.map((item) => item.message_id === updated.message_id ? { ...item, ...updated } : item),
  })), setError);
  const people = useMemo(() => detail?.members ?? [], [detail]);
  const mentions = useMentions(agents, people);
  const mentioned = useStreamHover({ own, agents, people, me: me?.user_id, manage });
  const commands = useCommands(useSkills(useMemo(
    // Skills are read from the agent through its owner, so only your own agents offer theirs.
    () => (agent ? [agent.agent_id] : own.filter((item) => item.online && agents.includes(item)).map((item) => item.agent_id)),
    [agent, agents, own],
  )));
  mentions.useCaretRestore(text);
  const names = useMemo(() => Object.fromEntries(agents.map((item) => [item.agent_id, item.name])), [agents]);
  const roster = useMemo(() => Object.fromEntries(own.map((item) => [item.agent_id, item])), [own]);
  const faces = useMemo(() => Object.fromEntries(agents.map((item) => [item.agent_id, item])), [agents]);
  // Both kinds are marked in the transcript: an agent's because it dispatched, a
  // person's because it is how somebody finds what was addressed to them.
  const mentionNames = useMemo(
    () => [...agents.map((item) => item.name), ...people.map((item) => item.display_name)],
    [agents, people],
  );
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [state.items]);
  /** Who wrote this, when it was an agent — the card in the stream is about that agent. */
  const wroteIt = (message: Message) =>
    message.author_type === "user" ? undefined : roster[message.author_id] ?? agent;

  /** Open the conversation this message belongs to, starting one if it has none yet. */
  async function open(message: Message) {
    try {
      const thread = message.thread ?? await api.post<Thread>(`/messages/${message.message_id}/threads`);
      onOpen(thread.thread_id);
    } catch (exception) { setError(exception); }
  }

  async function start() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      setError(null); setStreamError(null);
      const opened = await api.post<Thread>(`/${scope.kind === "agent" ? "agents" : "rooms"}/${scope.id}/topics`, { text });
      setText(""); mentions.close(); commands.close();
      onOpen(opened.thread_id);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  const needle = find.trim().toLowerCase();
  const visible = needle ? state.items.filter((message) => message.text.toLowerCase().includes(needle)) : state.items;
  // Ticking only while something is actually being worked on.
  const clock = useSecond(state.items.some((message) => message.working?.length));
  /** Whether this row's conversation is the one open in the panel beside the list. */
  const showing = (message: Message) => Boolean(openThreadId) && message.thread?.thread_id === openThreadId;
  const posts: Post[] = visible.map((message) => ({
    id: message.message_id,
    author: message.author_type === "user"
      ? personLabel(message.author_id, message.author_name, me?.user_id)
      : agent?.name ?? names[message.author_id] ?? "Removed agent",
    agent: wroteIt(message),
    face: message.author_type === "user" ? undefined : faces[message.author_id],
    time: message.created,
    message,
    text: message.text,
    active: showing(message),
    body: <>
      <MessageBody message={message} mentions={mentionNames} mentionProps={mentioned.forName} />
      <WorkingNote working={message.working} clock={clock} />
      <Reactions message={message} me={me?.user_id} react={reactions.react} />
      <TopicMeta message={message} active={showing(message)} onOpen={() => void open(message)} />
    </>,
  }));

  const offline = scope.kind === "agent" && agent && !agent.online;
  const header = agent
    ? <ChatHeader
        title={agent.name}
        avatar={<AgentAvatar agent={agent} />}
        badge={<Presence agent={agent} />}
        topic={<>{agent.description || "Direct message"} <span className="dim">· every message starts a conversation of its own</span></>}
        actions={<>
          <ChatSearch value={find} setValue={setFind} label="conversations" />
          {manage && <button className="btn-secondary btn-sm" onClick={() => manage(agent.agent_id)}>Manage</button>}
        </>} />
    : <ChatHeader
        title={room?.name ?? "Room"} hash
        badge={shared ? <Badge tone="accent" title={room?.is_default
          ? "Everyone in the organization is in this room"
          : "Shared with your organization"}>{room?.is_default ? "Everyone" : "Shared"}</Badge> : undefined}
        topic={shared
          ? <>{plural(detail?.members.length ?? room?.member_count ?? 1, "member")} · {plural(agents.length, "agent")} <span className="dim">· mention a person to write to them, an agent to put it to work</span></>
          : <>{plural(agents.length, "agent")} reachable <span className="dim">· mention @all or an agent by name to dispatch</span></>}
        actions={<>
          <ChatSearch value={find} setValue={setFind} label="conversations" />
          {shared && onPeople && <button className="btn-secondary btn-sm" onClick={onPeople}><Icon name="agents" /> People &amp; agents</button>}
          {/* Behind a menu, and only where it is possible: the default room is recreated
              the moment it is missing, so it cannot meaningfully be deleted. A shared room
              is its owner's or an admin's to delete. */}
          {onDeleteRoom && !room?.is_default && (!shared || detail?.can_manage) && <OverflowMenu label={`More actions for ${room?.name ?? "this room"}`}>
            <MenuItem icon="trash" danger onClick={onDeleteRoom}>Delete room…</MenuItem>
          </OverflowMenu>}
        </>} />;

  return <section className="card chat-main">
    {mentioned.card}
    {header}
    <div className="chat-body">
      <ChatStream posts={posts} streamRef={log} hoverProps={mentioned.forPost} onOpen={(message) => void open(message)}
        empty={!loaded ? <Spinner label="Loading conversations" />
          : needle ? <>Nothing here matches “{find.trim()}”.</>
          : <div className="chat-start">
            {agent ? <AgentAvatar agent={agent} size="lg" /> : null}
            <b>{agent ? agent.name : "No conversations yet"}</b>
            <span className="muted small">
              {agent?.description || (scope.kind !== "room" ? ""
                : shared && !agents.length ? "No agents in this room yet. Open People & agents to add one of yours."
                : "Mention @all or an agent by name to put it to work.")}
            </span>
            <span className="muted small">
              Everything you send starts a conversation of its own, and every reply stays inside it.
            </span>
          </div>} />
    </div>
    <div>
      {Boolean(error) && <div className="chat-composer"><Banner tone="danger" onDismiss={() => setError(null)}>{errorMessage(error)}</Banner></div>}
      <Composer
        value={text} setValue={setText} onSend={() => void start()} disabled={busy || offline}
        inputRef={mentions.input}
        extra={commands.menu(text, setText, caret.current) ?? mentions.menu(text, setText)}
        onCaret={(value, at) => { caret.current = at; commands.trackCaret(value, at); mentions.trackCaret(value, at); }}
        onKeyDown={(event) => { commands.keyDown(event, text, setText); if (!event.defaultPrevented) mentions.keyDown(event, text, setText); }}
        onBlur={() => { mentions.close(); commands.close(); }}
        placeholder={offline ? `${agent?.name} is offline` : scope.kind === "room" ? "Start a conversation in this room" : `Start a conversation with ${agent?.name}`}
        hint={offline
          ? "Agent is offline — bring it online to start one"
          : <><b>$</b> runs a skill · <b>\</b> a built-in · {scope.kind === "room" ? <><b>@</b> {shared ? "an agent or a person" : "an agent"} · </> : null}<b>Enter</b> sends</>}
      />
    </div>
  </section>;
}

/**
 * The agent is coming back to this conversation.
 *
 * A watch is a promise made inside a reply — "I'll check in fifteen minutes" — and until
 * this, that sentence was the only evidence it existed: nothing said whether it was still
 * armed, when it would next look, or how to call it off. It is agent-owned state, read
 * over the same relay as the crontab, so an offline agent simply shows nothing rather
 * than a stale promise.
 */
function WatchChip({ agentId, watch, onStop }: { agentId: string; watch: FollowUp; onStop: () => void }) {
  const [stopping, setStopping] = useState(false);
  const toast = useToast();
  async function stop() {
    setStopping(true);
    try { await api.del(`/agents/${agentId}/follow-ups/${watch.conversation_id}`); toast("Stopped watching"); onStop(); }
    catch { setStopping(false); }
  }
  return <span className="watch-chip" title={`${watch.note}\n\nChecked every ${plural(watch.minutes, "minute")}; ${plural(watch.attempts, "check")} so far.`}>
    <Icon name="clock" />
    <span>Checking back {relativeTime(watch.due_at).replace(/^in /, "in ")}</span>
    <button className="btn-link" onClick={() => void stop()} disabled={stopping}>Stop</button>
  </span>;
}

/**
 * One conversation: the message that opened it, everything said since, and the composer.
 *
 * This is a thread — its id is the conversation id the agent keys its Pi session on —
 * so what is on screen is exactly what that session remembers.
 */
function TopicView({ threadId, agent, room, agents: own, back, action, manage, panel }: {
  threadId: string; agent?: Agent; agents: Agent[]; back: () => void; action?: ReactNode;
  /** The room this conversation is in, when it is a room's. */
  room?: Room;
  manage?: (agentId: string) => void;
  /** Open beside the list rather than over it: closing it is a dismissal, not a way back. */
  panel?: boolean;
}) {
  const [text, setText] = useState("");
  const [find, setFind] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const log = useRef<HTMLDivElement | null>(null);
  const caret = useRef(0);
  const pinned = useRef(true);
  const [behind, setBehind] = useState(false);
  const { state, setState, loaded, error, setError } = useStream(`/threads/${threadId}/messages`);
  // Which agent this belongs to, from the caller or from the thread itself — a deep link
  // opens a conversation before the roster has loaded, and the thread already knows.
  const owner = agent ?? own.find((item) => item.agent_id === state.thread?.agent_id);
  const me = useMe();
  const reactions = useReactions((updated) => setState((current) => ({
    ...current,
    parent: current.parent?.message_id === updated.message_id ? { ...current.parent, ...updated } : current.parent,
    items: current.items.map((item) => item.message_id === updated.message_id ? { ...item, ...updated } : item),
  })), setError);
  const roomId = room?.room_id ?? state.thread?.room_id ?? undefined;
  const { reach: agents, detail } = useReach(own, room);
  const people = useMemo(() => detail?.members ?? [], [detail]);
  const mentions = useMentions(agents, people);
  const mentioned = useStreamHover({ own, agents, people, me: me?.user_id, manage });
  const commands = useCommands(useSkills(useMemo(
    // Skills are read from the agent through its owner, so only your own agents offer theirs.
    () => (owner ? [owner.agent_id] : own.filter((item) => item.online && agents.includes(item)).map((item) => item.agent_id)),
    [owner?.agent_id, agents, own],
  )));
  mentions.useCaretRestore(text);
  const names = useMemo(() => Object.fromEntries(agents.map((item) => [item.agent_id, item.name])), [agents]);
  const roster = useMemo(() => Object.fromEntries(own.map((item) => [item.agent_id, item])), [own]);
  const faces = useMemo(() => Object.fromEntries(agents.map((item) => [item.agent_id, item])), [agents]);
  const mentionNames = useMemo(
    () => [...agents.map((item) => item.name), ...people.map((item) => item.display_name)],
    [agents, people],
  );

  // A reply streams as it is written: the event feed is the only thing carrying a reply
  // before it is finished and recorded as a message. It is keyed by conversation id,
  // which for a topic is the thread's own id. A direct conversation reads its agent's
  // feed; a room's reads the room's, which answers for every agent in it — including
  // agents whose own feed only their owner may read.
  useEffect(() => {
    if (!owner && !roomId) return;
    let live = true;
    // Only this conversation's events: the feed holds every conversation the agent has
    // had, and asking for the whole tail four times a second to read one reply is what
    // made opening a busy agent slow.
    const feed = owner
      ? `/agents/${owner.agent_id}/events?limit=200&conversation_id=${encodeURIComponent(threadId)}`
      : `/rooms/${roomId}/events?limit=200&conversation_id=${encodeURIComponent(threadId)}`;
    let last = "";
    const refresh = () => api.get<{items: any[]}>(feed)
      .then((result) => {
        if (!live) return;
        const next = conversationFromEvents(result.items, threadId);
        const seen = JSON.stringify(next);
        if (seen === last) return;
        last = seen;
        setTurns(next);
      })
      .catch(() => undefined);
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 900);
    // A tab coming back to the front should not wait out the interval it slept through.
    const wake = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", wake);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, [owner?.agent_id, roomId, threadId]);

  // Re-read when the conversation moves: arming one, and the wake that ends it, both
  // arrive as messages. That is enough to keep the chip honest without a poll of its own.
  const [watch, setWatch] = useState<FollowUp | null>(null);
  useEffect(() => {
    if (!owner?.online) { setWatch(null); return; }
    let live = true;
    api.get<{items: FollowUp[]}>(`/agents/${owner.agent_id}/follow-ups`)
      .then((result) => { if (live) setWatch(result.items.find((item) => item.conversation_id === threadId) ?? null); })
      // An agent too old to keep check-backs answers 409; there is simply nothing to show.
      .catch(() => { if (live) setWatch(null); });
    return () => { live = false; };
  }, [owner?.agent_id, owner?.online, threadId, state.items.length]);

  useEffect(() => { if (pinned.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [state.items, turns]);
  useEffect(() => { if (!pinned.current) setBehind(true); }, [state.items.length]);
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
    try {
      setError(null);
      await api.post(`/threads/${threadId}/messages`, { text });
      setText(""); mentions.close(); commands.close(); pinned.current = true;
      setState((current) => ({ ...current, items: [...current.items, { message_id: `pending-${Date.now()}`, author_type: "user", author_id: "", text, created: Date.now() / 1000 }] }));
    } catch (exception) { setError(exception); }
  }

  const author = (message: Message) => message.author_type === "user"
    ? personLabel(message.author_id, message.author_name, me?.user_id)
    : owner?.name ?? names[message.author_id] ?? "Removed agent";
  /** Who wrote this, when it was an agent — the card in the stream is about that agent. */
  const wroteIt = (message: Message) =>
    message.author_type === "user" ? undefined : roster[message.author_id] ?? owner;
  const faceOf = (message: Message) => message.author_type === "user" ? undefined : faces[message.author_id];
  const needle = find.trim().toLowerCase();
  const visible = needle ? state.items.filter((message) => message.text.toLowerCase().includes(needle)) : state.items;
  // One clock for the whole conversation, ticking only while something is in flight.
  const running = turns.some((turn) => turn.status === "running")
    || state.items.some((message) => message.working?.length);
  const clock = useSecond(running);
  const posts: Post[] = [
    ...(state.parent && !needle ? [{
      id: state.parent.message_id,
      author: author(state.parent),
      agent: wroteIt(state.parent),
      face: faceOf(state.parent),
      time: state.parent.created,
      message: state.parent,
      text: state.parent.text,
      body: <><MessageBody message={state.parent} mentions={mentionNames} mentionProps={mentioned.forName} />
        <Reactions message={state.parent} me={me?.user_id} react={reactions.react} /></>,
    }] : []),
    ...visible.map((message) => ({
      id: message.message_id, author: author(message), agent: wroteIt(message), face: faceOf(message),
      time: message.created, message, text: message.text,
      body: <><MessageBody message={message} mentions={mentionNames} mentionProps={mentioned.forName} />
        <Reactions message={message} me={me?.user_id} react={reactions.react} /></>,
    })),
  ];
  // Every reply still being written — in a room, several agents can be answering at once.
  for (const live of needle ? [] : turns.filter((turn) => turn.status === "running")) {
    const speaker = owner ?? (live.agent_id ? roster[live.agent_id] : undefined);
    const who = speaker ?? (live.agent_id ? faces[live.agent_id] : undefined);
    posts.push({
      id: `${live.delivery_id}-live`,
      author: owner?.name ?? (live.agent_id ? names[live.agent_id] : undefined) ?? "Agent",
      agent: speaker,
      face: speaker ? undefined : live.agent_id ? faces[live.agent_id] : undefined,
      time: live.created,
      body: <div className="chat-text">
        {live.answer ? <Markdown text={live.answer} mentions={mentionNames} /> : null}
        <WorkingLine turn={live} name={who?.name ?? "The agent"} online={who ? who.online : true} clock={clock} />
      </div>,
    });
  }

  const offline = owner && !owner.online;
  const title = state.thread?.title ?? "Conversation";
  return <section className={`card chat-main${panel ? " chat-thread" : ""}`} aria-label={`Conversation: ${title}`}>
    {mentioned.card}
    <ChatHeader
      title={title}
      avatar={panel
        ? <span className="thread-mark" aria-hidden="true"><Icon name="thread" /></span>
        : <IconButton icon="back" label="All conversations" onClick={back} />}
      badge={<>
        {/* Only while it is working: a conversation waiting on a reply should say that
            the agent is busy, and an "Online" pill on every header would say nothing. */}
        {owner?.working && <Presence agent={owner} />}
        {state.thread?.status === "compacted" && <Badge tone="warn" title="The agent summarised this one; the next reply revives it from that summary">Archived</Badge>}
        {watch && owner && <WatchChip agentId={owner.agent_id} watch={watch} onStop={() => setWatch(null)} />}
      </>}
      topic={owner
        ? <>{owner.name} <span className="dim">· its own Pi session, kept for this conversation</span></>
        : <>Room conversation <span className="dim">· mention @all or an agent by name to dispatch</span></>}
      actions={<>
        <ChatSearch value={find} setValue={setFind} label="this conversation" />
        {action}
        {panel && <IconButton icon="cross" label="Close conversation" onClick={back} />}
      </>} />
    <div className="chat-body">
      <ChatStream posts={posts} streamRef={log} onScroll={trackScroll} hoverProps={mentioned.forPost}
        empty={loaded ? <>Nothing here matches “{find.trim()}”.</> : <Spinner label="Loading conversation" />} />
      <JumpToLatest show={behind} onClick={toLatest} />
    </div>
    <div>
      {Boolean(error) && <div className="chat-composer"><Banner tone="danger" onDismiss={() => setError(null)}>{errorMessage(error)}</Banner></div>}
      <Composer
        value={text} setValue={setText} onSend={() => void send()} disabled={offline}
        inputRef={mentions.input}
        extra={commands.menu(text, setText, caret.current) ?? mentions.menu(text, setText)}
        onCaret={(value, at) => { caret.current = at; commands.trackCaret(value, at); mentions.trackCaret(value, at); }}
        onKeyDown={(event) => { commands.keyDown(event, text, setText); if (!event.defaultPrevented) mentions.keyDown(event, text, setText); }}
        onBlur={() => { mentions.close(); commands.close(); }}
        placeholder={offline ? `${owner?.name} is offline` : `Reply in ${title}`}
        hint={offline
          ? "Agent is offline — replies wait until it reconnects"
          : <><b>$</b> runs a skill · <b>\</b> a built-in · {room ? <>a reply goes to whoever answered last · </> : null}<b>Enter</b> sends</>}
      />
    </div>
  </section>;
}

type ChatTarget = { kind: "room"; id: string } | { kind: "agent"; id: string };
// A search box only earns its space once the two lists stop fitting at a glance.
const SEARCHABLE_AT = 8;

const SEEN_KEY = "zidane.chat.seen";

/**
 * How much of each conversation has been read.
 *
 * The account owns this — `PUT /chat/read`, merged back on every poll — because reading
 * something on a laptop and finding it unread on the machine in the next room is not a
 * second opinion, it is a bug. What is stored is the *count* of incoming messages a
 * conversation had when it was last looked at, and the server reports the running
 * total: two integers cannot disagree about a clock, and a conversation whose history
 * is deleted goes negative rather than stuck, which clamps to nothing.
 *
 * `localStorage` stays as the cache in front of it, so a badge clears on the click
 * rather than on the next poll, and so a reload paints the right thing before the first
 * request answers. Marks only ever go up on both sides, which is what makes the two
 * safe to merge.
 */
function readSeen(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") ?? {}; }
  catch { return {}; }
}

function writeSeen(seen: Record<string, number>) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* a full quota is not worth an error */ }
}

/**
 * Tell the account what has been read.
 *
 * Fire and forget: the badge has already cleared locally, and a failed write is a badge
 * that comes back on another machine, not something to interrupt a reader with. The
 * server takes the larger of what it holds and what it is told, so a retry is never
 * needed and a stale tab can do no damage.
 */
function pushSeen(marks: Record<string, number>) {
  if (!Object.keys(marks).length) return;
  void api.put("/chat/read", { marks }).catch(() => { /* the next read says it again */ });
}

/** The badge on a rail row: a count, or nothing at all. */
function Unread({ count }: { count: number }) {
  if (count <= 0) return null;
  return <span className="unread" title={`${plural(count, "new message")}`}>{count > 99 ? "99+" : count}</span>;
}

/** Naming a new room, in the shared dialog rather than a browser prompt. */
function NewRoomDialog({ onClose, onCreate, orgName }: {
  onClose: () => void; onCreate: (name: string, shared: boolean) => Promise<void>;
  /** The organization a room can be shared with, when the person is in one. */
  orgName?: string;
}) {
  const [name, setName] = useState("");
  const [shared, setShared] = useState(Boolean(orgName));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    try { await onCreate(name.trim(), shared); }
    catch (exception) { setError(exception); setBusy(false); }
  }
  return <Modal
    title="New room"
    description={shared
      ? `A room shared with ${orgName}: invite people into it, and each of you brings in your own agents.`
      : "A conversation of your own, that every one of your agents can be called into."}
    onClose={onClose}
    footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" onClick={() => void create()} disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create room"}</button>
    </>}
  >
    <ErrorNotice error={error} />
    <Field label="Room name" help="Mention @all or an agent by name inside the room to dispatch work.">
      <input value={name} autoFocus placeholder="release-train" onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && name.trim()) void create(); }} />
    </Field>
    {orgName && <Field label="Who is in it">
      <div className="stack">
        <label className="check-field"><input type="radio" name="room-kind" checked={shared} onChange={() => setShared(true)} /><span>Shared with <b>{orgName}</b></span></label>
        <label className="check-field"><input type="radio" name="room-kind" checked={!shared} onChange={() => setShared(false)} /><span>Just me</span></label>
      </div>
    </Field>}
  </Modal>;
}

/**
 * The agents page in miniature, floating beside the rail row it belongs to.
 *
 * The rail carries a name and a dot, which is all a list of conversations should carry.
 * Everything else you might want before you speak to an agent — is it working, on what
 * model, how full it is, when it was last seen — lives a page away, and a card that
 * appears where the pointer already is saves that trip without adding a column.
 *
 * Positioned fixed and measured after mounting: the rail scrolls, so a card laid out
 * inside it would be clipped by its own container.
 */
function AgentHoverCard({ agent, anchor, manage, hold, release }: {
  agent: Agent; anchor: DOMRect; hold: () => void; release: () => void;
  /** Absent for an agent this account does not own: there is no page to manage it on. */
  manage?: () => void;
}) {
  const card = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    const gap = 8;
    // Beside the row by preference, on its other side when there is no room there.
    const right = anchor.right + gap;
    const left = right + box.width > window.innerWidth - gap
      ? Math.max(gap, anchor.left - box.width - gap)
      : right;
    const top = Math.max(gap, Math.min(anchor.top - 6, window.innerHeight - box.height - gap));
    setPlace({ top, left });
  }, [anchor, agent.agent_id]);

  const telemetry = agent.telemetry ?? {};
  const used = Number(telemetry.capacity_used ?? 0);
  // Somebody else's agent in a shared room: it is theirs to run, and its load, its model
  // and its machine are not this account's to read. What the room knows, the card says.
  const theirs = !manage;
  return <div
    ref={card}
    className="agent-hovercard"
    role="dialog"
    aria-label={`${agent.name} details`}
    style={place ? { top: place.top, left: place.left } : { top: 0, left: 0, visibility: "hidden" }}
    onMouseEnter={hold}
    onMouseLeave={release}
  >
    <div className="row" style={{ flexWrap: "nowrap" }}>
      <AgentAvatar agent={agent} />
      <div className="row-name">
        <b className="ellipsis">{agent.name}</b>
        <Presence agent={agent} />
      </div>
    </div>
    <div className="muted small ellipsis-2">{agent.description || "No description"}</div>
    {theirs && <dl className="hovercard-facts">
      <dt>Owner</dt><dd className="ellipsis">{agent.owner?.display_name ?? "Another member"}</dd>
    </dl>}
    {!theirs && <dl className="hovercard-facts">
      <dt>Model</dt><dd><ModelChip telemetry={telemetry} /></dd>
      <dt>Sessions</dt><dd><div className="sessions">
        <b>{used} / {agent.capacity}</b>
        <span className="meter"><span style={{ width: `${Math.min(100, (used / Math.max(1, agent.capacity)) * 100)}%` }} /></span>
      </div></dd>
      <dt>Last seen</dt><dd className="muted" title={exactTime(agent.last_seen)}>{formatAgo(agent.last_seen)}</dd>
    </dl>}
    {!theirs && <div className="usage-stack">
      <UsageMeter compact label="CPU" percent={telemetry.cpu_percent} />
      <UsageMeter compact label="MEM" used={telemetry.rss_bytes} total={telemetry.memory_total_bytes} />
      <UsageMeter compact label="DISK" used={telemetry.disk_used_bytes} total={telemetry.disk_total_bytes} />
    </div>}
    {manage && <button className="btn-secondary btn-sm" onClick={manage}><Icon name="sliders" /> Manage</button>}
  </div>;
}

/**
 * The same card for a person: who they are, and what they are here.
 *
 * People have no presence — the console knows when an agent is connected, and nothing at
 * all about whether somebody is at their desk — so what it says is what is true: their
 * standing in the organization, whether the room is theirs, and which agents in it are.
 * Inventing an online dot for a person would be a worse answer than none.
 */
function PersonHoverCard({ person, agents, you, anchor, hold, release }: {
  person: RoomMember; agents: Agent[]; you: boolean; anchor: DOMRect;
  hold: () => void; release: () => void;
}) {
  const card = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    const gap = 8;
    const right = anchor.right + gap;
    const left = right + box.width > window.innerWidth - gap
      ? Math.max(gap, anchor.left - box.width - gap)
      : right;
    setPlace({ top: Math.max(gap, Math.min(anchor.top - 6, window.innerHeight - box.height - gap)), left });
  }, [anchor, person.user_id]);

  const theirs = agents.filter((agent) => agent.owner?.user_id === person.user_id || (you && !agent.owner));
  return <div
    ref={card}
    className="agent-hovercard"
    role="dialog"
    aria-label={`${person.display_name} details`}
    style={place ? { top: place.top, left: place.left } : { top: 0, left: 0, visibility: "hidden" }}
    onMouseEnter={hold}
    onMouseLeave={release}
  >
    <div className="row" style={{ flexWrap: "nowrap" }}>
      <Avatar name={person.display_name} />
      <div className="row-name">
        <b className="ellipsis">{person.display_name}</b>
        <span className="row">
          {you && <Badge tone="info">You</Badge>}
          {person.role === "admin" && <Badge tone="accent">Admin</Badge>}
          {person.is_owner && <Badge tone="neutral">Room owner</Badge>}
        </span>
      </div>
    </div>
    <dl className="hovercard-facts">
      <dt>In this room</dt><dd className="muted">{person.is_owner ? "Owner" : "Member"}</dd>
      <dt>Agents here</dt><dd className="muted">{theirs.length
        ? theirs.map((agent) => `@${agent.name}`).join(", ")
        : "None"}</dd>
    </dl>
  </div>;
}

/** How long the pointer rests before the card opens, and lingers before it closes. */
const HOVERCARD_OPEN_MS = 350;
const HOVERCARD_CLOSE_MS = 220;

/**
 * The hover card, wherever an agent is named.
 *
 * The card must be reachable, not just readable — the delay on the way out is what lets
 * the pointer cross the gap and press Manage, and hovering the card itself holds it open.
 *
 * `trigger` is a bag of handlers rather than a wrapper element, and takes its anchor from
 * whichever element the pointer entered. One agent is often written twice in the same
 * block — an avatar and a name — and both should open the same card without either of
 * them having to become a box of its own.
 */
function useAgentHover(agent?: Agent, manage?: (agentId: string) => void) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  useEffect(() => stop, []);
  const show = (element: Element, delay: number) => {
    const rect = element.getBoundingClientRect();
    stop();
    timer.current = setTimeout(() => setAnchor(rect), delay);
  };
  const hide = (delay: number) => { stop(); timer.current = setTimeout(() => setAnchor(null), delay); };
  const dismiss = () => { stop(); setAnchor(null); };
  const live = Boolean(agent && manage);
  return {
    dismiss,
    /** Spread onto anything that names the agent. Empty when there is no card to show. */
    trigger: live ? {
      onMouseEnter: (event: React.MouseEvent) => show(event.currentTarget, HOVERCARD_OPEN_MS),
      onMouseLeave: () => hide(HOVERCARD_CLOSE_MS),
      onFocus: (event: React.FocusEvent) => show(event.currentTarget, 0),
      onBlur: () => hide(HOVERCARD_CLOSE_MS),
      onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Escape") dismiss(); },
    } : {},
    card: live && anchor ? <AgentHoverCard
      agent={agent!}
      anchor={anchor}
      manage={() => { dismiss(); manage!(agent!.agent_id); }}
      hold={stop}
      release={() => hide(HOVERCARD_CLOSE_MS)}
    /> : null,
  };
}

/**
 * Every card a conversation opens: on an agent, on a person, from an avatar, an author
 * line, or a mention in the text.
 *
 * `useAgentHover` is per agent, and one stream names many of both — so this is per
 * stream and keyed by whoever is under the pointer. Anybody named in a room can be
 * looked at; what the card then says depends on what this account is entitled to know.
 */
type HoverSubject = { agent: Agent } | { person: RoomMember };

function useStreamHover({ own, agents, people, me, manage }: {
  /** This account's own agents: the ones whose card carries telemetry and Manage. */
  own: Agent[];
  /** Everyone answering in this conversation, this account's and other people's. */
  agents: Agent[];
  people: RoomMember[];
  me?: string;
  manage?: (agentId: string) => void;
}) {
  const [open, setOpen] = useState<{ subject: HoverSubject; anchor: DOMRect } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  useEffect(() => stop, []);
  const show = (subject: HoverSubject, element: Element, delay: number) => {
    const anchor = element.getBoundingClientRect();
    stop();
    timer.current = setTimeout(() => setOpen({ subject, anchor }), delay);
  };
  const hide = (delay: number) => { stop(); timer.current = setTimeout(() => setOpen(null), delay); };
  const dismiss = () => { stop(); setOpen(null); };

  const trigger = (subject: HoverSubject) => ({
    tabIndex: 0,
    onMouseEnter: (event: React.MouseEvent) => show(subject, event.currentTarget, HOVERCARD_OPEN_MS),
    onMouseLeave: () => hide(HOVERCARD_CLOSE_MS),
    onFocus: (event: React.FocusEvent) => show(subject, event.currentTarget, 0),
    onBlur: () => hide(HOVERCARD_CLOSE_MS),
    onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Escape") dismiss(); },
  });

  /** Whoever this post is by: the agent that wrote it, or the person who did. */
  function forPost(post: Post) {
    const agent = post.agent ?? post.face;
    if (agent && "agent_id" in agent) {
      const known = agents.find((item) => item.agent_id === agent.agent_id)
        ?? own.find((item) => item.agent_id === agent.agent_id);
      if (known) return trigger({ agent: known });
    }
    const person = post.message?.author_type === "user"
      ? people.find((item) => item.user_id === post.message?.author_id)
      : undefined;
    return person ? trigger({ person }) : undefined;
  }

  /** Whoever an `@name` in the text names. An agent of that name wins, as dispatch does. */
  function forName(name: string) {
    const agent = agents.find((item) => item.name.toLowerCase() === name.toLowerCase())
      ?? own.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (agent) return trigger({ agent });
    const person = people.find((item) => item.display_name.toLowerCase() === name.toLowerCase());
    return person ? trigger({ person }) : undefined;
  }

  const subject = open?.subject;
  const owned = subject && "agent" in subject
    && own.some((item) => item.agent_id === subject.agent.agent_id);
  return {
    forPost,
    forName,
    card: !open || !subject ? null
      : "agent" in subject
        ? <AgentHoverCard
            agent={subject.agent}
            anchor={open.anchor}
            manage={owned && manage ? () => { dismiss(); manage(subject.agent.agent_id); } : undefined}
            hold={stop}
            release={() => hide(HOVERCARD_CLOSE_MS)}
          />
        : <PersonHoverCard
            person={subject.person}
            agents={agents}
            you={subject.person.user_id === me}
            anchor={open.anchor}
            hold={stop}
            release={() => hide(HOVERCARD_CLOSE_MS)}
          />,
  };
}

/**
 * A second hand, for the things on screen that are counting up.
 *
 * One interval per stream rather than one per row: everything that shows an elapsed time
 * is showing the same clock, and a timer per message would tick a busy room to pieces.
 */
function useSecond(active: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((value) => value + 1), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return Date.now() / 1000;
}

/** How long ago something started, said the way a person waiting would say it. */
function since(at: number, nowSeconds: number) {
  return formatElapsed(Math.max(0, nowSeconds - at) * 1_000);
}

/** After this long with nothing at all from a run, silence is worth saying out loud. */
const QUIET_AFTER_SECONDS = 60;

/**
 * What a run is doing, while it does it.
 *
 * A prompt can go minutes without writing a word — it is reading files, running a build,
 * waiting on a network call — and until this, the only thing on screen was a spinner
 * that said "Working…" for four minutes and could not be told apart from a run that had
 * died. Three facts, each answering a question somebody waiting actually asks: how long
 * this has been going, what it is doing right now, and whether anything is still
 * happening. The newest step only: a scrolling list of every tool call is noise, and
 * "what is it doing now" is the question.
 */
function WorkingLine({ turn, name, online, clock }: {
  turn: Turn; name: string; online: boolean; clock: number;
}) {
  const quiet = clock - turn.activity > QUIET_AFTER_SECONDS;
  const stalled = !online;
  return <div className={`working-line${stalled ? " bad" : quiet ? " quiet" : ""}`}>
    <span className="working-head">
      {stalled ? <Icon name="warn" /> : <Spinner />}
      <b>{stalled ? `${name} disconnected while working` : "Working"}</b>
      <span className="muted">· {since(turn.created, clock)}</span>
    </span>
    {!stalled && turn.tool && <span className="working-step">
      <Icon name="spark" />
      <code className="mono">{turn.tool}</code>
      {turn.tool_at ? <span className="muted">· {since(turn.tool_at, clock)}</span> : null}
    </span>}
    <span className="muted small">
      {plural(turn.steps, "step")}
      {stalled
        ? " · the reply will not arrive unless it reconnects"
        : quiet ? ` · nothing for ${since(turn.activity, clock)}` : " · running"}
    </span>
  </div>;
}

/**
 * The same thing in one line, for a list of conversations.
 *
 * A room's list is where you look to see whether anything is happening at all, and it
 * knows this without opening anything: the control plane says which agents still hold a
 * message, and since when.
 */
function WorkingNote({ working, clock }: { working?: Message["working"]; clock: number }) {
  if (!working?.length) return null;
  return <div className="working-note">
    <Spinner />
    {working.map((one) => `${one.name} · ${since(one.since, clock)}`).join(" · ")}
  </div>;
}

/** The eyes the control plane puts on a message the moment an agent is given it. */
const WORKING_MARK = "\u{1F440}";

/**
 * What is on a message: what its agents put there, and what the room did.
 *
 * The eyes are the control plane's own — an agent has this message in hand — and come
 * off when it answers, so they are described as work rather than as a reaction. Every
 * other mark was chosen by whoever is behind it, an agent while it worked or a person
 * reading. Pressing one adds yours, or takes yours off if it is already there; nobody
 * can clear a mark they did not put on.
 */
function Reactions({ message, me, react }: {
  message: Message;
  me?: string;
  /** Add or remove the reader's own mark. Absent where a message cannot be reacted to. */
  react?: (message: Message, emoji: string, mine: boolean) => void;
}) {
  const [picking, setPicking] = useState(false);
  const marks = Object.entries(message.reactions ?? {}).filter(([, who]) => who.length);
  // A message that is only on its way from this browser has no id to react to yet.
  const open = react && message.message_id && !message.message_id.startsWith("pending-");
  if (!marks.length && !open) return null;
  return <div className="reactions">
    {marks.map(([emoji, who]) => {
      const names = who.map((one) => one.name).join(", ");
      const mine = Boolean(me && who.some((one) => one.id === me));
      const said = emoji === WORKING_MARK
        ? `${names} ${who.length === 1 ? "is" : "are"} working on this`
        : `${names} reacted ${emoji}`;
      return <button
        key={emoji}
        type="button"
        className={`reaction${mine ? " mine" : ""}`}
        title={open ? `${said} — press to ${mine ? "remove yours" : "add yours"}` : said}
        disabled={!open}
        onClick={() => open && react!(message, emoji, mine)}
      >
        <span aria-hidden="true">{emoji}</span>
        <span className="sr-only">{said}</span>
        {who.length > 1 && <b>{who.length}</b>}
      </button>;
    })}
    {open && <span className="reaction-add">
      <IconButton icon="smiley" label="React to this message" className="btn-sm" active={picking} onClick={() => setPicking(!picking)} />
      {picking && <EmojiPicker onPick={(emoji) => { setPicking(false); react!(message, emoji, false); }} onClose={() => setPicking(false)} />}
    </span>}
  </div>;
}

/** Add or remove the reader's own mark, and put the answer back in the stream. */
function useReactions(update: (message: Message) => void, onError: (error: unknown) => void) {
  return {
    react: (message: Message, emoji: string, mine: boolean) => {
      const path = `/messages/${message.message_id}/reactions`;
      const call = mine
        ? api.del<Message>(`${path}/${encodeURIComponent(emoji)}`)
        : api.post<Message>(path, { emoji });
      void call.then(update).catch(onError);
    },
  };
}

/** A rail row for an agent, with its card on hover. */
function AgentRailItem({ agent, active, unread, onChoose, manage }: {
  agent: Agent; active: boolean; unread: number; onChoose: () => void; manage: (agentId: string) => void;
}) {
  const hover = useAgentHover(agent, manage);
  const state = presenceOf(agent);
  return <>
    <button
      className={`rail-item ${active ? "active" : ""}`}
      onClick={() => { hover.dismiss(); onChoose(); }}
      {...hover.trigger}
    >
      {/* The face, with presence on its corner: two facts about one agent, in the space
          the dot used to have on its own. */}
      <span className="rail-avatar">
        <AgentAvatar agent={agent} size="xs" />
        <span className={`dot tone-${state.tone}${state.pulse ? " pulsing" : ""}`} aria-hidden="true" />
      </span>
      <span className="label">{agent.name}</span>
      {/* Said, not implied: a dot on an avatar is a hint, and a hint that only resolves
          on hover is no use to somebody scanning the list for the agent that is busy. */}
      {agent.working && <span className="rail-working">Working…</span>}
      <Unread count={unread} />
    </button>
    {hover.card}
  </>;
}

/**
 * Whether the viewport matches, tracked live.
 *
 * A breakpoint that only changes how something is *drawn* belongs in CSS; this one
 * changes what is mounted. The conversation beside the list is a second stream and a
 * second composer, and on a narrow screen there is room for neither — so there it goes
 * back to covering the pane, with the way back where it has always been.
 */
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(
    () => (typeof matchMedia === "function" ? matchMedia(query).matches : false),
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const list = matchMedia(query);
    const changed = () => setMatches(list.matches);
    changed();
    list.addEventListener("change", changed);
    return () => list.removeEventListener("change", changed);
  }, [query]);
  return matches;
}

/** Below this the panel would leave nothing worth reading beside it. */
const THREAD_PANEL_AT = "(min-width: 1100px)";
const THREAD_WIDTH_KEY = "zidane.chat.thread-width";
const THREAD_WIDTH = { min: 320, max: 760, default: 420 };
/**
 * The most of the row the panel may take — the same share the stylesheet caps it at, so
 * a drag stops where the layout stops rather than somewhere the grid then ignores.
 */
const THREAD_SHARE = 0.45;

function clampThread(width: number, shellWidth?: number) {
  const room = shellWidth ? Math.max(THREAD_WIDTH.min, shellWidth * THREAD_SHARE) : THREAD_WIDTH.max;
  return Math.round(Math.min(Math.max(width, THREAD_WIDTH.min), Math.min(THREAD_WIDTH.max, room)));
}

/** How wide the panel was left last time, in this browser. */
function readThreadWidth() {
  try {
    const stored = Number(localStorage.getItem(THREAD_WIDTH_KEY));
    return stored > 0 ? clampThread(stored) : THREAD_WIDTH.default;
  } catch { return THREAD_WIDTH.default; }
}

/**
 * The grip between the list and the conversation open beside it.
 *
 * How much of the screen a conversation deserves is not something the layout can know —
 * a long transcript wants width, a glance at the list wants it back — so it is dragged,
 * and remembered. It is a real separator to the keyboard too: the arrows move it, which
 * is the only way to reach it without a pointer.
 */
function ThreadResizer({ width, drag, nudge, commit }: {
  width: number;
  drag: (clientX: number) => void;
  nudge: (delta: number) => void;
  commit: () => void;
}) {
  function down(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (moving: PointerEvent) => drag(moving.clientX);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      commit();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }
  return <div
    className="chat-resizer"
    role="separator"
    aria-orientation="vertical"
    aria-label="Resize the conversation panel"
    aria-valuenow={width}
    aria-valuemin={THREAD_WIDTH.min}
    aria-valuemax={THREAD_WIDTH.max}
    tabIndex={0}
    onPointerDown={down}
    onKeyDown={(event) => {
      const step = event.shiftKey ? 64 : 16;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      nudge(event.key === "ArrowLeft" ? step : -step);
      commit();
    }}
  ><span /></div>;
}

/**
 * Chat: a rail of rooms and agents, and whatever is open beside it.
 *
 * A conversation is a thread from its first message. The main stream of a room or a
 * direct message is the list of those conversations, and everything said after the
 * opening line lives inside one — so replying continues a context instead of adding to
 * an endless transcript, and starting something else is a deliberate act.
 *
 * @param open Where to land, for a link from elsewhere in the app — a scheduled run's
 *   report is on its agent's stream, and the conversation that resumes it hangs off that.
 */
export function Chat({ manage, open }: {
  manage: (agentId: string) => void;
  open?: { agentId?: string; roomId?: string; threadId?: string };
}) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [target, setTarget] = useState<ChatTarget | null>(
    open?.roomId ? { kind: "room", id: open.roomId } : open?.agentId ? { kind: "agent", id: open.agentId } : null,
  );
  const [org, setOrg] = useState<MyOrg | null>(null);
  const [people, setPeople] = useState("");
  const [topic, setTopic] = useState(open?.threadId ?? "");
  // What the list column is showing: a room's or an agent's conversations, or the
  // inbox across all of them. Landing on the inbox unless the link said where to go —
  // what is new is the question somebody opens chat with.
  const [view, setView] = useState<"chat" | "inbox">(
    open?.roomId || open?.agentId || open?.threadId ? "chat" : "inbox",
  );
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [activity, setActivity] = useState<ChatActivity>({ rooms: [], agents: [] });
  const [seen, setSeen] = useState<Record<string, number>>(readSeen);
  const [error, setError] = useState<unknown>(null);
  // Wide enough for the conversation to sit beside its list rather than over it.
  const wide = useMediaQuery(THREAD_PANEL_AT);
  const shell = useRef<HTMLDivElement | null>(null);
  const [threadWidth, setThreadWidth] = useState(readThreadWidth);
  // The width during a drag: a pointer moves faster than a render, and what is written
  // to storage at the end of it must be where the grip actually finished.
  const dragged = useRef(threadWidth);
  const toast = useToast();
  const confirm = useConfirm(setError);
  const polled = useRef({ rooms: "", agents: "", activity: "" });
  // Only whether a new room can be shared, and with whom; read once, not polled.
  useEffect(() => { api.get<MyOrg>("/org").then(setOrg).catch(() => setOrg(null)); }, []);
  useEffect(() => {
    let live = true;
    const load = () => Promise.all([
      api.get<{items: Room[]}>("/rooms"),
      api.get<{items: Agent[]}>("/agents"),
      // One request for the whole rail's counters, rather than one per conversation.
      api.get<ChatActivity>("/chat/activity").catch((): ChatActivity => ({ rooms: [], agents: [] })),
    ])
      .then(([roomResult, agentResult, activityResult]) => {
        if (!live) return;
        // The roster is the whole page's input: a new array on every poll re-renders the
        // conversation beside it, transcript and all, for nothing.
        const fresh = {
          rooms: JSON.stringify(roomResult.items),
          agents: JSON.stringify(agentResult.items),
          activity: JSON.stringify(activityResult),
        };
        if (fresh.rooms !== polled.current.rooms) setRooms(roomResult.items);
        if (fresh.agents !== polled.current.agents) setAgents(agentResult.items);
        if (fresh.activity !== polled.current.activity) {
          setActivity(activityResult);
          // What this account has read elsewhere, folded in behind whatever this
          // browser already knows it read.
          setSeen((current) => {
            const merged = mergeSeen(current, activityResult.read);
            writeSeen(merged);
            return merged;
          });
        }
        polled.current = fresh;
        setError(null);
        setTarget((current) => {
          if (current) return current;
          const fallback = roomResult.items.find((item) => item.is_default) ?? roomResult.items[0];
          return fallback ? { kind: "room", id: fallback.room_id } : null;
        });
      })
      .catch((exception) => { if (live) setError(exception); });
    load();
    // Slow poll: the roster, its presence dots, and how much each conversation has moved.
    // A hidden tab polls nothing and catches up when it is looked at again.
    const timer = setInterval(() => { if (!document.hidden) load(); }, 5_000);
    const wake = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", wake);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, []);

  // What each conversation has had said in it, and what was read.
  const totals = useMemo(() => conversationTotals(activity), [activity]);
  // A rail row stands for its main stream and every conversation opened on it.
  const unread = (key: string) => scopeUnread(activity, totals, seen, key);
  const targetKey = target ? `${target.kind}:${target.id}` : "";

  /** Record a set of conversations as read — in this browser, and for the account. */
  const markRead = useCallback((keys: string[]) => {
    const marks: Record<string, number> = {};
    for (const key of keys) {
      // Nothing said and nothing read is nothing to record: a conversation at zero
      // would otherwise write a mark every time somebody glanced at it.
      if (!totals[key] || seen[key] === totals[key]) continue;
      marks[key] = totals[key];
    }
    if (!Object.keys(marks).length) return;
    const next = { ...readSeen(), ...seen, ...marks };
    writeSeen(next);
    pushSeen(marks);
    setSeen(next);
  }, [totals, seen]);

  // Looking at a room or an agent reads its main stream — the list of what has been
  // talked about — and keeps reading it while it stays open. What was said *inside* a
  // conversation is read by opening that conversation, below: a glance at a list of
  // twenty topics is not twenty conversations read. Opening a conversation from the
  // inbox reads that conversation alone; the stream it hangs off was never looked at.
  useEffect(() => {
    if (targetKey && view === "chat") markRead([targetKey]);
  }, [targetKey, view, markRead]);
  // The conversation open on the screen, wherever it was opened from.
  useEffect(() => {
    if (topic) markRead([`thread:${topic}`]);
  }, [topic, markRead]);

  // Everything unread, across every room and agent, ordered by what is waiting.
  const waiting = useMemo(() => inboxEntries(activity, totals, seen), [activity, totals, seen]);
  const waitingCount = waiting.reduce((sum, entry) => sum + entry.unread, 0);

  /** Follow a row out of the inbox, without leaving the inbox behind. */
  function openWaiting(entry: InboxEntry) {
    const next: ChatTarget | null = entry.roomId
      ? { kind: "room", id: entry.roomId }
      : entry.agentId ? { kind: "agent", id: entry.agentId } : null;
    if (next) setTarget(next);
    // A conversation opens beside the list it was found in; a main stream is a list of
    // its own, so that one is a move rather than an opening.
    if (entry.threadId) setTopic(entry.threadId);
    else { setTopic(""); setView("chat"); }
  }

  function sizeThread(next: number) {
    dragged.current = clampThread(next, shell.current?.getBoundingClientRect().width);
    setThreadWidth(dragged.current);
  }
  function rememberThreadWidth() {
    try { localStorage.setItem(THREAD_WIDTH_KEY, String(dragged.current)); } catch { /* a full quota is not worth an error */ }
  }

  function choose(next: ChatTarget) {
    setTarget(next);
    setView("chat");
    // Switching rooms or agents lands on that conversation's list, not on a topic from
    // the last one.
    setTopic("");
  }

  /** Stop showing a room that was deleted or left, and land somewhere that still exists. */
  function forgetRoom(room: Room) {
    setRooms((current) => current.filter((item) => item.room_id !== room.room_id));
    setTopic("");
    setTarget((current) => {
      if (!(current?.kind === "room" && current.id === room.room_id)) return current;
      const next = rooms.find((item) => item.is_default) ?? rooms.find((item) => item.room_id !== room.room_id);
      return next ? { kind: "room", id: next.room_id } : null;
    });
  }

  /** Delete a room, everything said in it, and every conversation opened inside it. */
  function deleteRoom(room: Room) {
    confirm.ask({
      title: "Delete this room?",
      name: `#${room.name}`,
      blurb: "Every conversation in it goes with it, for everyone. This cannot be undone.",
      confirm: "Delete room",
      run: async () => {
        await api.del(`/rooms/${room.room_id}`);
        setRooms((current) => current.filter((item) => item.room_id !== room.room_id));
        // Nothing to look at here any more: fall back to whatever the rail lists first.
        setTopic("");
        setTarget((current) => {
          if (!(current?.kind === "room" && current.id === room.room_id)) return current;
          const next = rooms.find((item) => item.is_default) ?? rooms.find((item) => item.room_id !== room.room_id);
          return next ? { kind: "room", id: next.room_id } : null;
        });
        // Its counter is gone too — a later room reusing the key would inherit the badge.
        const seenNext = { ...readSeen() };
        delete seenNext[`room:${room.room_id}`];
        writeSeen(seenNext);
        setSeen(seenNext);
        toast(<>Room <b>#{room.name}</b> deleted</>);
      },
    });
  }

  async function createRoom(name: string, shared: boolean) {
    const created = await api.post<Room>("/rooms", { name, shared });
    setRooms((current) => [...current, created]);
    choose({ kind: "room", id: created.room_id });
    setCreating(false);
    toast(<>Room <b>#{created.name}</b> created</>);
  }

  const filter = query.trim().toLowerCase();
  const shownRooms = rooms.filter((item) => !filter || item.name.toLowerCase().includes(filter));
  const shownAgents = agents.filter((item) => !filter || item.name.toLowerCase().includes(filter));
  const activeRoom = target?.kind === "room" ? rooms.find((item) => item.room_id === target.id) ?? null : null;
  const activeAgent = target?.kind === "agent" ? agents.find((item) => item.agent_id === target.id) ?? null : null;

  // Something to list, and a conversation sitting beside that list rather than over it.
  const inbox = view === "inbox";
  const scoped = Boolean(activeRoom || activeAgent);
  const aside = wide && Boolean(topic) && (scoped || inbox);
  // Narrow, with a conversation over the list it was opened from. On a phone that is
  // the whole screen's worth: the rail and the page's own title are a third of it, and
  // the conversation already says what it is and how to get back.
  const covering = Boolean(topic) && !aside;
  const conversation = (asPanel: boolean) => <TopicView
    key={topic}
    threadId={topic}
    agent={activeAgent ?? undefined}
    room={activeRoom ?? undefined}
    agents={agents}
    back={() => setTopic("")}
    manage={manage}
    panel={asPanel}
    // Beside the list, Manage is already in the list's own header a column away.
    action={!asPanel && activeAgent
      ? <button className="btn-secondary btn-sm" onClick={() => manage(activeAgent.agent_id)}>Manage</button>
      : undefined}
  />;

  return <section className={`page-full ${covering ? "chat-covering" : ""}`}>
    <PageHeader
      title="Chat"
      description="Talk to an agent directly or bring several together in a room. Every message starts a conversation of its own, with its own session, and replies stay inside it."
      actions={<button className="btn-secondary btn-sm" onClick={() => setCreating(true)}><Icon name="plus" /> New room</button>}
    />
    <ErrorNotice error={error} />
    <div
      className={`chat-shell ${aside ? "with-thread" : ""} ${covering ? "covering" : ""}`}
      ref={shell}
      style={aside ? { "--thread-width": `${threadWidth}px` } as React.CSSProperties : undefined}
    >
      <aside className="card chat-rail">
        {rooms.length + agents.length > SEARCHABLE_AT
          && <SearchField value={query} onChange={setQuery} placeholder="Search conversations" shortcut={false} />}
        {/* Above the rooms, because it is the question somebody arrives with: what
            moved while I was away, and which of it is mine to answer. */}
        <button
          className={`rail-item rail-inbox ${inbox ? "active" : ""}`}
          onClick={() => { setView("inbox"); setTopic(""); }}
        >
          <Icon name="inbox" /><span className="label">Inbox</span>
          <Unread count={waitingCount} />
        </button>
        <div className="rail-heading">
          <span>Rooms</span>
          <IconButton icon="plus" label="New room" onClick={() => setCreating(true)} className="btn-sm" />
        </div>
        {shownRooms.map((item) => <button key={item.room_id} className={`rail-item ${activeRoom?.room_id === item.room_id ? "active" : ""}`} onClick={() => choose({ kind: "room", id: item.room_id })}>
          <span className="hash">#</span><span className="label">{item.name}</span>
          {item.org_id && <span className="rail-shared" title={item.is_default
            ? `Everyone in the organization · ${plural(item.member_count ?? 1, "member")}`
            : `Shared · ${plural(item.member_count ?? 1, "member")}`} aria-label="Shared with your organization"><Icon name="agents" /></span>}
          <Unread count={unread(`room:${item.room_id}`)} />
        </button>)}
        {!shownRooms.length && <div className="rail-empty">{filter ? "No matching room." : "No rooms yet."}</div>}
        <div className="rail-heading"><span>Direct messages</span><span className="count">{shownAgents.length}</span></div>
        {shownAgents.map((item) => <AgentRailItem
          key={item.agent_id}
          agent={item}
          active={activeAgent?.agent_id === item.agent_id}
          unread={unread(`agent:${item.agent_id}`)}
          onChoose={() => choose({ kind: "agent", id: item.agent_id })}
          manage={manage}
        />)}
        {!shownAgents.length && <div className="rail-empty">{filter ? "No matching agent." : "No agents registered."}</div>}
      </aside>

      {inbox
        ? topic && !aside
          ? conversation(false)
          : <Inbox
              entries={waiting}
              rooms={rooms}
              agents={agents}
              openThreadId={aside ? topic : undefined}
              onOpen={openWaiting}
              onReadAll={() => markRead(waiting.map((entry) => entry.key))}
            />
        : scoped
        ? topic && !aside
          ? conversation(false)
          : <TopicList
              key={targetKey}
              scope={activeRoom ? { kind: "room", id: activeRoom.room_id } : { kind: "agent", id: activeAgent!.agent_id }}
              agent={activeAgent ?? undefined}
              room={activeRoom ?? undefined}
              agents={agents}
              manage={manage}
              onOpen={setTopic}
              openThreadId={aside ? topic : undefined}
              onDeleteRoom={activeRoom ? () => deleteRoom(activeRoom) : undefined}
              onPeople={activeRoom?.org_id ? () => setPeople(activeRoom.room_id) : undefined}
            />
        : topic
          ? conversation(false)
          : <div className="card chat-main"><div className="chat-blank">Pick a room or an agent on the left to start talking.</div></div>}

      {/* The conversation, open beside what it was opened from — the list stays there,
          so following a second one is a click rather than a trip back. */}
      {aside && <>
        <ThreadResizer
          width={threadWidth}
          drag={(clientX) => {
            const box = shell.current?.getBoundingClientRect();
            if (box) sizeThread(box.right - clientX);
          }}
          nudge={(delta) => sizeThread(dragged.current + delta)}
          commit={rememberThreadWidth}
        />
        {conversation(true)}
      </>}
    </div>
    {creating && <NewRoomDialog onClose={() => setCreating(false)} onCreate={createRoom}
      orgName={isActiveMember(org) ? org!.org!.name : undefined} />}
    {people && <RoomPeople
      roomId={people}
      ownAgents={agents}
      onClose={() => setPeople("")}
      changed={(detail) => setRooms((current) => current.map((item) => item.room_id === detail.room_id
        ? { ...item, member_count: detail.member_count, agent_ids: detail.agent_ids }
        : item))}
      left={() => {
        const room = rooms.find((item) => item.room_id === people);
        setPeople("");
        if (room) { forgetRoom(room); toast(<>You left <b>#{room.name}</b></>); }
      }}
    />}
    {confirm.dialog}
  </section>;
}

/**
 * The inbox: everything with something new in it, in one list.
 *
 * The rail answers "how much have I not read"; this answers "what do I read first",
 * which is the question somebody actually has when six conversations moved while they
 * were away. Rows come from every room and every agent at once, so finding the one that
 * matters is not a tour of the rail, and they are grouped by what is waiting on the
 * reader rather than by what arrived last: addressed to you, then broken, then being
 * worked on, then merely new.
 *
 * A row stays on screen for as long as this visit lasts, even once reading it has
 * cleared its count — a list that deletes the row under the pointer makes the next
 * click land on something else.
 */
const INBOX_TIERS: { tier: InboxTier; heading: string; blurb: string }[] = [
  { tier: "attention", heading: "Needs you", blurb: "Written to you, or something that failed" },
  { tier: "working", heading: "Being answered", blurb: "An agent is in there now" },
  { tier: "new", heading: "New", blurb: "" },
];

const INBOX_CAUSES: Record<InboxCause, string> = {
  mention: "Mentions you",
  failure: "Failed",
  working: "Working…",
  "": "",
};

function Inbox({ entries, rooms, agents, openThreadId, onOpen, onReadAll }: {
  entries: InboxEntry[];
  rooms: Room[];
  agents: Agent[];
  /** The conversation open beside this list, if one is. */
  openThreadId?: string;
  onOpen: (entry: InboxEntry) => void;
  onReadAll: () => void;
}) {
  // What this visit has shown, so reading a row does not make it vanish mid-click. The
  // ref lives as long as the inbox is on screen and is forgotten on the way out.
  const held = useRef<InboxEntry[]>([]);
  const live = new Set(entries.map((entry) => entry.key));
  held.current = [
    ...entries,
    ...held.current.filter((entry) => !live.has(entry.key)),
  ].sort((left, right) => INBOX_ORDER[left.tier] - INBOX_ORDER[right.tier] || right.at - left.at);
  const shown = held.current;
  const names = useMemo(() => ({
    rooms: Object.fromEntries(rooms.map((item) => [item.room_id, item.name])),
    agents: Object.fromEntries(agents.map((item) => [item.agent_id, item.name])),
  }), [rooms, agents]);
  /** Where a row came from: the room it is in, or the agent it is with. */
  const where = (entry: InboxEntry) => entry.roomId
    ? `#${names.rooms[entry.roomId] ?? "room"}`
    : names.agents[entry.agentId ?? ""] ?? "Agent";

  return <section className="card chat-main inbox">
    <ChatHeader
      title="Inbox"
      topic={shown.length
        ? <>{plural(entries.length, "conversation")} with something new <span className="dim">· most pressing first</span></>
        : <>Nothing new <span className="dim">· every conversation here has been read</span></>}
      actions={entries.length
        ? <button className="btn-secondary btn-sm" onClick={onReadAll}>Mark all read</button>
        : undefined}
    />
    {shown.length
      ? <div className="inbox-list">
          {INBOX_TIERS.map(({ tier, heading, blurb }) => {
            const rows = shown.filter((entry) => entry.tier === tier);
            if (!rows.length) return null;
            return <Fragment key={tier}>
              <div className={`inbox-heading ${tier}`}>
                <span>{heading}</span>
                {blurb && <span className="dim">{blurb}</span>}
                <span className="count">{rows.length}</span>
              </div>
              {rows.map((entry) => <InboxRow
                key={entry.key}
                entry={entry}
                where={where(entry)}
                read={!live.has(entry.key)}
                active={Boolean(openThreadId) && entry.threadId === openThreadId}
                onOpen={() => onOpen(entry)}
              />)}
            </Fragment>;
          })}
        </div>
      : <div className="chat-blank">
          Nothing is waiting. New replies, scheduled runs and anything addressed to you
          turn up here first.
        </div>}
  </section>;
}

const INBOX_ORDER: Record<InboxTier, number> = { attention: 0, working: 1, new: 2 };

/**
 * One row: what it is, where it came from, and why it is this far up the list.
 *
 * The title gets a line to itself — on a phone it is the only thing wide enough to
 * recognise a conversation by — and everything that qualifies it shares the next one.
 * The speaker is named only when naming them says something: in a direct conversation
 * with one agent, "jeff · jeff said" is the same word twice.
 */
function InboxRow({ entry, where, read, active, onOpen }: {
  entry: InboxEntry; where: string; read: boolean; active: boolean; onOpen: () => void;
}) {
  const cause = INBOX_CAUSES[entry.cause];
  const speaker = entry.newest?.author_name;
  return <button
    className={`inbox-row ${entry.tier} ${read ? "read" : ""} ${active ? "active" : ""}`}
    onClick={onOpen}
    aria-current={active ? "true" : undefined}
  >
    <span className="inbox-mark" aria-hidden="true" />
    <span className="inbox-body">
      <span className="inbox-line">
        <span className="inbox-title">{entry.title}</span>
        {cause && <span className={`inbox-cause ${entry.cause}`}>{cause}</span>}
      </span>
      <span className="inbox-line">
        <span className="inbox-where">{where}</span>
        {speaker && speaker !== where && <b className="inbox-who">{speaker}</b>}
        {entry.preview && <span className="inbox-preview">{entry.preview}</span>}
        {!read && <span className="unread">{entry.unread > 99 ? "99+" : entry.unread}</span>}
        <span className="inbox-when">{formatAgo(entry.at)}</span>
      </span>
    </span>
  </button>;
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
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);

  async function load() {
    try {
      setItems((await api.get<{items: Memory[]}>(`/agents/${agent.agent_id}/memories?query=${encodeURIComponent(query)}`)).items);
      setError(null);
    }
    catch (exception) { setError(exception); }
    finally { setLoaded(true); }
  }
  useEffect(() => { if (agent.online) void load(); }, [agent.agent_id, agent.online]);
  async function add() {
    try {
      await api.post(`/agents/${agent.agent_id}/memories`, { text, tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean), sensitivity });
      setText(""); setTags(""); await load();
      toast("Memory stored");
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
      toast(<>Saved “{article.name}” to account knowledge, shared with {agent.name}</>);
      setPromoting(null);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  function forget(item: Memory) {
    confirm.ask({
      title: "Forget this memory?",
      name: titleFromMemory(item.text),
      blurb: "The agent loses it immediately. This cannot be undone.",
      confirm: "Forget memory",
      run: async () => { await api.del(`/agents/${agent.agent_id}/memories/${item.id}`); await load(); toast("Memory forgotten"); },
    });
  }

  return <div className="stack">
    <SectionHeader
      title="Memory"
      description={`Durable notes ${agent.name} keeps for itself. Nothing here is shared with the account until it is promoted to a knowledge article.`}
    />
    <ErrorNotice error={error} />
    <Toolbar>
      <SearchField value={query} onChange={setQuery} placeholder="Search memory" shortcut={false} />
      <button className="btn-secondary" onClick={() => void load()} disabled={!agent.online}>Search</button>
    </Toolbar>
    {items.length > 0 ? <div className="memory-list">{items.map((item) => <div className="memory" key={item.id}>
      <div className="spread">
        <Badge tone={item.sensitivity === "normal" ? "neutral" : "warn"}>{item.sensitivity}</Badge>
        <div className="row">
          <button
            className="btn-secondary btn-sm"
            onClick={() => { setPromoting(item); setTitle(titleFromMemory(item.text)); }}
            title="Copy this into account knowledge, where other agents can be given it"
          >To knowledge</button>
          <OverflowMenu label="More actions for this memory">
            <MenuItem icon="trash" danger onClick={() => forget(item)}>Forget memory…</MenuItem>
          </OverflowMenu>
        </div>
      </div>
      <p>{item.text}</p>
      <div className="chip-list">{item.tags.length ? item.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>) : <span className="muted small">No tags</span>}</div>
      {promoting?.id === item.id && <div className="subcard promote-form">
        <Field label="Article title" help="The memory stays on the agent. The article is account-owned, and syncs to the agents it is shared with.">
          <input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} autoFocus />
        </Field>
        <div className="row">
          <button className="btn-primary" onClick={promote} disabled={busy || !title.trim()}>{busy ? "Saving…" : "Save to knowledge"}</button>
          <button className="btn-secondary" onClick={() => setPromoting(null)}>Cancel</button>
        </div>
      </div>}
    </div>)}</div>
      : <EmptyState
          icon="book"
          title={query.trim() ? "No matching memories" : "No memories yet"}
          blurb={query.trim() ? "Nothing this agent remembers matches that search." : loaded ? "The agent writes these for itself as it works; you can also add one here." : "Loading…"}
          compact
        />}
    <div className="subcard">
      <h3>Add memory</h3>
      <Field label="Text"><textarea className="prose" value={text} onChange={(event) => setText(event.target.value)} placeholder="Durable non-secret information" /></Field>
      <div className="row">
        <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="tags, comma-separated" aria-label="Tags" />
        <select value={sensitivity} onChange={(event) => setSensitivity(event.target.value)} aria-label="Sensitivity">
          <option>normal</option><option>private</option><option>restricted</option>
        </select>
        <button className="btn-primary" onClick={add} disabled={!agent.online || !text.trim()}>Store</button>
      </div>
    </div>
    {confirm.dialog}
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
    ]).then(([metricResult, logResult]) => { setMetrics(metricResult); setLogs(logResult.items); setError(null); }).catch(setError);
    load(); const timer = setInterval(load, 4000); return () => clearInterval(timer);
  }, [agent.agent_id]);
  const current = metrics.current ?? {};
  const signedIn = modelCatalogFromCapabilities(agent.capabilities).filter((provider) => provider.configured);
  const used = Number(current.capacity_used ?? 0);
  const capacity = Number(current.capacity ?? agent.capacity);
  return <div className="stack">
    <SectionHeader title="Monitor" description="What the agent reports about itself, every heartbeat." />
    <ErrorNotice error={error} />
    <div className="stat-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
      <div className="stat">
        <div className="stat-head"><small>Sessions</small><Icon name="agents" className="stat-icon" /></div>
        <b>{used} / {capacity}</b>
        <span className="meter"><span style={{ width: `${Math.min(100, (used / Math.max(1, capacity)) * 100)}%` }} /></span>
      </div>
      <div className="stat">
        <div className="stat-head"><small>Uptime</small><Icon name="clock" className="stat-icon" /></div>
        <b>{formatDuration(current.uptime_seconds)}</b>
        <div className="muted small" title={exactTime(current.observed_at)}>Heartbeat {formatAgo(current.observed_at)}</div>
      </div>
      <div className="stat">
        <div className="stat-head"><small>Model</small><Icon name="spark" className="stat-icon" /></div>
        <b><ModelChip telemetry={current} /></b>
        <div className="muted small">{signedIn.length ? `Signed in: ${signedIn.map((provider) => provider.name).join(", ")}` : "Not signed in"}</div>
      </div>
    </div>
    <div className="card usage-card">
      <SectionHeader
        title="Resource usage"
        description="Memory is the agent process against its cgroup limit; disk is the filesystem holding its working directory."
      />
      <UsageMeter label="CPU" percent={current.cpu_percent} />
      <UsageMeter label="Memory" used={current.rss_bytes} total={current.memory_total_bytes} />
      <UsageMeter label="Disk" used={current.disk_used_bytes} total={current.disk_total_bytes} />
      {Array.isArray(current.load_average) && <div className="muted small">Load average {current.load_average.map((value: number) => value.toFixed(2)).join(" · ")}</div>}
    </div>
    <div>
      <SectionHeader title="Agent log" description="The newest 100 lines the agent has sent, already redacted on its side." level={3} />
      <div className="log">{logs.length ? logs.map((item) => `${formatStamp(item.created)}  ${item.level.toUpperCase().padEnd(7)} ${item.message}`).join("\n") : "No agent logs received."}</div>
    </div>
  </div>;
}

/** How big a picture is kept, and what it is kept as. A face at 20px needs no more. */
const ICON_PIXELS = 128;

/**
 * Cut an uploaded picture down to a small square before it ever leaves the browser.
 *
 * A phone photo is several megabytes of a thing that will be drawn at twenty pixels.
 * Squaring it here means the server stores a face rather than a photograph, and the
 * centre crop is what a portrait wants anyway.
 */
function squareIcon(file: File): Promise<{ media_type: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new globalThis.Error("That file could not be read."));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new globalThis.Error("That file is not an image this browser can read."));
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = ICON_PIXELS;
        const context = canvas.getContext("2d");
        if (!context) { reject(new globalThis.Error("This browser cannot resize the image.")); return; }
        const side = Math.min(image.width, image.height);
        context.drawImage(
          image,
          (image.width - side) / 2, (image.height - side) / 2, side, side,
          0, 0, ICON_PIXELS, ICON_PIXELS,
        );
        // WebP where it is supported, PNG where it is not: the data URL says which.
        const encoded = canvas.toDataURL("image/webp", 0.9);
        const url = encoded.startsWith("data:image/webp") ? encoded : canvas.toDataURL("image/png");
        const [meta, data] = url.split(",");
        resolve({ media_type: meta.slice(5, meta.indexOf(";")), data });
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * An agent's face: an emoji, or a picture.
 *
 * Saved on its own rather than with the rest of the profile — it is a choice made by
 * clicking a picture, and a Save button between the choice and the result would only be
 * in the way. It is a control-plane record: the agent is never told, because how it is
 * drawn is no business of the thing being drawn.
 */
function AgentIconField({ agent, updated }: { agent: Agent; updated: (agent: Agent) => void }) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const file = useRef<HTMLInputElement | null>(null);
  const toast = useToast();

  async function apply(work: () => Promise<Agent>, said: string) {
    setBusy(true);
    try {
      setError(null);
      updated(await work());
      toast(said);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); setPicking(false); }
  }

  const setEmoji = (emoji: string) =>
    void apply(() => api.put<Agent>(`/agents/${agent.agent_id}/icon`, { kind: "emoji", emoji }), "Icon set");

  async function upload(chosen: File | undefined) {
    if (!chosen) return;
    if (file.current) file.current.value = "";
    setBusy(true);
    try {
      setError(null);
      const square = await squareIcon(chosen);
      updated(await api.put<Agent>(`/agents/${agent.agent_id}/icon`, { kind: "image", ...square }));
      toast("Icon uploaded");
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  return <div className="icon-field">
    <AgentAvatar agent={agent} size="lg" />
    <div className="icon-field-main">
      <b>Icon</b>
      <span className="muted small">An emoji or a picture, shown wherever {agent.name} is listed. A picture is squared off and kept at {ICON_PIXELS}px.</span>
      <ErrorNotice error={error} />
      <div className="row">
        <button className="btn-secondary btn-sm" onClick={() => setPicking((open) => !open)} disabled={busy}>
          <Icon name="smiley" /> {picking ? "Close" : "Emoji"}
        </button>
        <button className="btn-secondary btn-sm" onClick={() => file.current?.click()} disabled={busy}>
          <Icon name="upload" /> Upload
        </button>
        {agent.icon && <button
          className="btn-ghost btn-sm"
          disabled={busy}
          onClick={() => void apply(() => api.del<Agent>(`/agents/${agent.agent_id}/icon`), "Icon removed")}
        >Remove</button>}
      </div>
      {picking && <div className="icon-picker"><EmojiPicker onPick={setEmoji} onClose={() => setPicking(false)} /></div>}
      <input
        ref={file}
        type="file"
        className="hidden-input"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={(event) => void upload(event.target.files?.[0])}
      />
    </div>
  </div>;
}

function AgentOverview({ agent, updated, removed }: { agent: Agent; updated: (agent: Agent) => void; removed: () => void }) {
  const [name, setName] = useState(agent.name);
  const [description, setDescription] = useState(agent.description);
  const [capacity, setCapacity] = useState(agent.capacity);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);

  function remove() {
    const host = agent.hostname ? ` on ${agent.hostname}` : "";
    confirm.ask({
      title: "Remove agent?",
      name: agent.name,
      blurb: <>
        It leaves this account with its direct conversations and their history, its schedule
        reports, activity and telemetry. What it said in rooms stays. If it is still running{host}
        it is disconnected and will not come back on its own: uninstall it there, or register it
        again with a new key. What is on its own disk is not touched.
      </>,
      confirm: "Remove agent",
      run: async () => {
        await api.del(`/agents/${agent.agent_id}`);
        toast(<>Removed “{agent.name}”</>);
        removed();
      },
    });
  }

  // The advertised catalog is dozens of models; the profile page is where they belong.
  const visibleCapabilities: Record<string, unknown> = { ...agent.capabilities };
  const advertisedCatalog = Array.isArray(visibleCapabilities.model_catalog) ? visibleCapabilities.model_catalog : [];
  if (advertisedCatalog.length) {
    const modelCount = advertisedCatalog.reduce((total: number, provider: unknown) =>
      total + (typeof provider === "object" && provider && Array.isArray((provider as {models?: unknown[]}).models)
        ? (provider as {models: unknown[]}).models.length : 0), 0);
    visibleCapabilities.model_catalog = `${advertisedCatalog.length} providers / ${modelCount} models`;
  }

  useEffect(() => { setName(agent.name); setDescription(agent.description); setCapacity(agent.capacity); }, [agent.agent_id, agent.name, agent.description, agent.capacity]);
  const changed = name !== agent.name || description !== agent.description || capacity !== agent.capacity;

  async function save() {
    setBusy(true);
    try {
      setError(null);
      const result = await api.put<Agent & {update_status: string}>(`/agents/${agent.agent_id}`, { name, description, capacity });
      updated(result);
      toast(result.update_status === "pending" ? "Saved and sent to the running agent" : "Saved — it applies when the agent reconnects");
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  return <div className="stack">
    <SectionHeader
      title="Profile"
      description="Name, description, and parallel-session capacity are persisted by the agent itself."
      actions={<button className="btn-primary" onClick={save} disabled={busy || !changed || !name.trim() || capacity < 1}>{busy ? "Saving…" : "Save changes"}</button>}
    />
    <ErrorNotice error={error} />
    <AgentIconField agent={agent} updated={updated} />
    <div className="agent-form">
      <Field label="Name"><input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></Field>
      <Field label="Parallel session capacity" help="How many conversations it runs at once.">
        <input type="number" min={1} max={1000} value={capacity} onChange={(event) => setCapacity(Number(event.target.value))} />
      </Field>
      <Field label="Description" wide help="Shown wherever this agent is listed, and in its chat header.">
        <textarea className="prose" rows={3} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this agent is intended to do" />
      </Field>
    </div>
    <div className="split">
      <div>
        <SectionHeader title="Runtime identity" level={3} />
        <table className="kv-table"><tbody>
          <tr><td className="kv-key">Agent ID</td><td className="kv-val">{agent.agent_id}</td></tr>
          <tr><td className="kv-key">Version</td><td className="kv-val">
            <span className="row">{agent.agent_version || "—"}<UpdateBadge agent={agent} /></span>
          </td></tr>
          <tr><td className="kv-key">Host</td><td className="kv-val">
            {agent.hostname || "—"}{agent.platform ? <span className="muted small"> · {agent.platform}/{agent.arch}</span> : null}
          </td></tr>
          <tr><td className="kv-key">Last seen</td><td className="kv-val" title={exactTime(agent.last_seen)}>{formatAgo(agent.last_seen)}</td></tr>
        </tbody></table>
      </div>
      <div>
        <SectionHeader title="Capabilities" level={3} description="As the agent advertised them on its last connection." />
        <pre className="config-block">{JSON.stringify(visibleCapabilities, null, 2)}</pre>
      </div>
    </div>
    <div className="subcard danger-zone">
      <div>
        <h3>Remove this agent</h3>
        <p className="muted small">Takes it off the account, with its direct conversations. A running agent is disconnected and stays off.</p>
      </div>
      <button className="btn-danger" onClick={remove} disabled={busy || confirm.busy}><Icon name="trash" /> Remove agent</button>
    </div>
    {confirm.dialog}
  </div>;
}

/** Every secret value name declared by a config map this agent can see. */
function secretValueNames(maps: ConfigMap[], agentId: string): string[] {
  const names = new Set<string>();
  for (const map of maps) {
    if (!visibleToAgent(map, agentId)) continue;
    for (const value of map.secret_values) if (value.configured) names.add(value.key);
  }
  return [...names].sort();
}

export function AgentModels({ agent }: { agent: Agent }) {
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
  // The profile the form is editing, or "" while it is composing a new one. A saved
  // profile is mostly a model id and a reasoning level, and changing the model is the
  // ordinary reason to come to this page — deleting and retyping it lost the name, the
  // endpoint and which agent was using it.
  const [editing, setEditing] = useState("");
  const availableModels = selectedProvider?.models ?? [];
  const toast = useToast();
  const confirm = useConfirm(setError);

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
  useEffect(() => {
    const selection = defaultModelSelection(catalog);
    const provider = catalog.find((item) => item.id === selection.provider) ?? catalog[0];
    setProviderId(provider?.id ?? "");
    setAuthMethod(provider?.auth[0]?.type ?? "api_key");
    setAuthReady(Boolean(provider?.configured));
    setFlow(null);
    setProfile({ name: "", model: selection.model, base_url: "", api: "", thinking_level: "medium" });
    void load();
  }, [agent.agent_id]);
  useEffect(() => {
    if (!flow?.flow_id || ["succeeded", "failed", "cancelled"].includes(flow.status)) return;
    const refresh = () => api.get<LLMAuthFlow>(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}`)
      .then((result) => { setFlow(result); if (result.configured) setAuthReady(true); })
      .catch(setError);
    const timer = setInterval(refresh, 750);
    return () => clearInterval(timer);
  }, [agent.agent_id, flow?.flow_id, flow?.status]);

  function chooseProvider(nextId: string) {
    const provider = catalog.find((item) => item.id === nextId);
    setProviderId(nextId);
    setAuthMethod(provider?.auth[0]?.type ?? "api_key");
    setAuthReady(Boolean(provider?.configured));
    setFlow(null); setPromptValue("");
    setProfile((current) => ({ ...current, model: provider?.models[0]?.id ?? "" }));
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
    const value = promptValue || preferredLoginMethod(flow.prompt.options);
    try {
      await api.post(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}/input`, { prompt_id: flow.prompt.prompt_id, value });
      setPromptValue(""); setFlow({ ...flow, status: "running", prompt: undefined });
    }
    catch (exception) { setError(exception); }
  }
  function beginEditProfile(item: Profile) {
    setEditing(item.profile_id);
    setError(null);
    setProviderId(item.provider);
    setProfile({
      name: item.name,
      model: item.model,
      base_url: item.base_url ?? "",
      api: item.api ?? "",
      thinking_level: item.thinking_level,
    });
  }
  function cancelEditProfile() {
    setEditing("");
    setProfile((current) => ({ ...current, name: "" }));
  }
  async function saveProfile() {
    if (!selectedProvider) return;
    const edited = profiles.find((item) => item.profile_id === editing);
    const body = {
      ...profile,
      provider: selectedProvider.id,
      base_url: profile.base_url || null,
      api: profile.api || null,
      // A new profile is the one you came to use. An edited one keeps the standing it
      // had: changing the model of the agent's live profile must not quietly demote
      // it, and editing a standby must not quietly promote it over what is running.
      set_default: edited ? Boolean(edited.is_default) : true,
    };
    try {
      if (edited) {
        await api.put<Profile>(`/agents/${agent.agent_id}/llm-profiles/${edited.profile_id}`, body);
      } else {
        await api.post<Profile>(`/agents/${agent.agent_id}/llm-profiles`, body);
      }
      setEditing("");
      setProfile((current) => ({ ...current, name: "" }));
      await load();
      toast(edited
        ? (edited.is_default ? "Profile updated — the agent answers with it from its next prompt" : "Profile updated")
        : "LLM profile saved and in use");
    }
    catch (exception) { setError(exception); }
  }
  function removeProfile(item: Profile) {
    confirm.ask({
      title: "Delete LLM profile?", name: item.name, confirm: "Delete profile",
      blurb: "The agent stops offering it. Any credential it referenced stays where it is. This cannot be undone.",
      run: async () => { await api.del(`/agents/${agent.agent_id}/llm-profiles/${item.profile_id}`); await load(); toast("Profile deleted"); },
    });
  }

  const flowTone: Tone = flow?.status === "succeeded" ? "ok" : flow?.status === "failed" ? "danger" : "info";
  return <div className="stack">
    <SectionHeader
      title="Models"
      description={`The Pi provider and model ${agent.name} runs under. Providers and their capabilities come from the agent's own SDK.`}
      actions={<button className="btn-secondary" onClick={load}><Icon name="refresh" /> Refresh</button>}
    />
    <ErrorNotice error={error} />
    <ModelBlockNotice agent={agent} alternatives={Math.max(0, profiles.length - 1)} />

    <div className="llm-wizard">
      <div className="wizard-step">
        <div className="step-title"><span>1</span><div><h3>Choose provider</h3><p className="muted small">Everything below follows from this choice.</p></div></div>
        <Field label="LLM provider">
          <select value={providerId} onChange={(event) => chooseProvider(event.target.value)}>
            {catalog.map((provider) => <option key={provider.id} value={provider.id}>{provider.name} ({provider.id})</option>)}
          </select>
        </Field>
        {selectedProvider && !selectedProvider.reported
          && <Banner tone="warn">This is a fallback catalog. Update and reconnect the agent before authenticating.</Banner>}
      </div>

      <div className={`wizard-step ${!selectedProvider ? "locked" : ""}`}>
        <div className="step-title"><span>2</span><div><h3>Sign in</h3><p className="muted small">Use one of the methods {selectedProvider?.name ?? "the provider"} supports. Credentials are written by the agent and never stored here.</p></div></div>
        {selectedProvider && <>
          <Field label="Authentication method">
            <select value={authMethod} onChange={(event) => { setAuthMethod(event.target.value as "api_key" | "oauth"); setFlow(null); }} disabled={!selectedProvider.auth.length}>
              {selectedProvider.auth.map((method) => <option key={method.type} value={method.type}>
                {method.type === "api_key" ? "API key" : method.subscription ? "Subscription OAuth" : "OAuth"} — {method.name}
              </option>)}
            </select>
          </Field>
          {authMethod === "api_key" && <Field
            label="Secret value holding the API key"
            help={secretNames.length ? undefined : "Declare a secret value on a config map in Resources, and make that map visible to this agent."}
          >
            <select value={secretId} onChange={(event) => setSecretId(event.target.value)}>
              <option value="">Select a secret value</option>
              {secretNames.map((key) => <option key={key} value={key}>{key}</option>)}
            </select>
          </Field>}
          <div className="row">
            <button className="btn-primary" onClick={startAuthentication} disabled={!agent.online || !selectedProvider.reported || !selectedProvider.auth.length || (authMethod === "api_key" && !secretId)}>
              {connected ? "Sign in again" : "Start sign-in"}
            </button>
            {connected && <StatusBadge tone="ok" label={`Connected${selectedProvider.configuredAuthType ? ` · ${selectedProvider.configuredAuthType}` : ""}`} />}
          </div>
          {flow && <div className="auth-flow">
            <div className="spread">
              <b>Authentication</b>
              <StatusBadge tone={flowTone} label={flow.status.replace("_", " ")} pulse={flowTone === "info"} />
            </div>
            {flow.event?.type === "device_code" && <div className="device-code">
              <p>Open the provider sign-in page and enter this one-time code:</p>
              <code>{flow.event.user_code}</code>
              <a className="btn btn-primary" href={flow.event.verification_uri} target="_blank" rel="noreferrer">Open sign-in page</a>
            </div>}
            {flow.event?.type === "auth_url" && <div className="device-code">
              <p>{flow.event.instructions || "Complete sign-in in your browser."}</p>
              <a className="btn btn-primary" href={flow.event.url} target="_blank" rel="noreferrer">Open sign-in page</a>
            </div>}
            {["info", "progress"].includes(String(flow.event?.type)) && <p>{flow.event?.message}</p>}
            {flow.prompt && <div className="auth-prompt">
              <p>{flow.prompt.message}</p>
              {flow.prompt.type === "select"
                ? <>
                  <select
                    aria-label={flow.prompt.message}
                    value={promptValue || preferredLoginMethod(flow.prompt.options)}
                    onChange={(event) => setPromptValue(event.target.value)}
                  >{flow.prompt.options?.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
                  {/* Said once, where the choice is made: a browser login redirects to
                      a port on the agent's machine, which is not the one reading this. */}
                  {headlessLoginMethod(flow.prompt.options) && <p className="muted small">
                    A browser login sends the provider back to <code>localhost</code> on
                    the agent's own host, so it only completes if you are signed in there.
                    The headless method shows you a code to paste here instead.
                  </p>}
                </>
                : <input value={promptValue} aria-label={flow.prompt.message} placeholder={flow.prompt.placeholder || "Paste the authorization result"} onChange={(event) => setPromptValue(event.target.value)} />}
              <button className="btn-secondary" onClick={answerPrompt} disabled={flow.prompt.type !== "select" && !promptValue}>Continue</button>
            </div>}
            {flow.error && <p className="field-error">{flow.error}</p>}
            {!["succeeded", "failed", "cancelled"].includes(flow.status)
              && <button className="btn-danger btn-sm" onClick={() => api.del(`/agents/${agent.agent_id}/llm-auth/${flow.flow_id}`).then(() => setFlow({ ...flow, status: "cancelled" })).catch(setError)}>Cancel sign-in</button>}
          </div>}
        </>}
      </div>

      <div className={`wizard-step ${!connected ? "locked" : ""}`}>
        <div className="step-title"><span>3</span><div>
          <h3>{editing ? "Edit profile" : "Choose model"}</h3>
          <p className="muted small">{editing
            ? "Changing a saved profile. The agent picks it up on its next prompt; a conversation already running finishes on the model it started with."
            : "Model selection unlocks once provider sign-in succeeds."}</p>
        </div></div>
        {connected ? <>
          <div className="agent-form">
            <Field label="Profile name" wide>
              <input placeholder={`${selectedProvider?.name ?? "LLM"} profile`} value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} />
            </Field>
            <Field label="Model">
              <select value={profile.model} onChange={(event) => setProfile({ ...profile, model: event.target.value })}>
                {availableModels.map((model) => <option key={model.id} value={model.id}>{model.name} ({model.id})</option>)}
              </select>
            </Field>
            <Field label="Reasoning level">
              <select value={profile.thinking_level} onChange={(event) => setProfile({ ...profile, thinking_level: event.target.value })}>
                <option>off</option><option>minimal</option><option>low</option><option>medium</option><option>high</option><option>xhigh</option><option>max</option>
              </select>
            </Field>
          </div>
          <details>
            <summary className="muted small">Advanced custom endpoint</summary>
            <div className="row" style={{ marginTop: "var(--s2)" }}>
              <input placeholder="Custom base URL (optional)" aria-label="Custom base URL" value={profile.base_url} onChange={(event) => setProfile({ ...profile, base_url: event.target.value })} />
              <select value={profile.api} aria-label="Wire protocol" onChange={(event) => setProfile({ ...profile, api: event.target.value })}>
                <option value="">Built-in provider</option>
                <option>openai-responses</option><option>openai-completions</option>
                <option>anthropic-messages</option><option>google-generative-ai</option>
              </select>
            </div>
          </details>
          <div className="row">
            <button className="btn-primary" onClick={saveProfile} disabled={!profile.name.trim() || !profile.model}>
              {editing ? "Save changes" : "Save and use profile"}
            </button>
            {editing && <button className="btn-secondary" onClick={cancelEditProfile}>Cancel</button>}
          </div>
        </> : <EmptyState icon="lock" title="Sign in first" blurb="Complete provider sign-in to choose a model." compact />}
      </div>
    </div>

    <div>
      <SectionHeader title="Saved profiles" level={3} />
      {profiles.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Profile</th><th>Provider</th><th>Reasoning</th><th>Status</th><th /></tr></thead>
        <tbody>{profiles.map((item) => <tr key={item.profile_id} className={editing === item.profile_id ? "row-editing" : undefined}>
          <td><b>{item.name}</b>{editing === item.profile_id && <span className="muted small"> · editing</span>}</td>
          <td className="mono muted">{item.provider} / {item.model}</td>
          <td className="muted">{item.thinking_level}</td>
          <td>{item.is_default ? <StatusBadge tone="ok" label="In use" /> : <span className="muted small">Standby</span>}</td>
          <td className="row-actions"><div className="row">
            <button className="btn-secondary btn-sm" disabled={item.is_default} onClick={() => api.put(`/agents/${agent.agent_id}/llm-profile/${item.profile_id}`, {}).then(load).then(() => toast("Profile in use")).catch(setError)}>Use</button>
            <button className="btn-secondary btn-sm" onClick={() => beginEditProfile(item)}>Edit</button>
            <OverflowMenu label={`More actions for ${item.name}`}>
              <MenuItem icon="trash" danger disabled={item.is_default} onClick={() => removeProfile(item)}>Delete profile…</MenuItem>
            </OverflowMenu>
          </div></td>
        </tr>)}</tbody>
      </table></div>
        : <EmptyState icon="spark" title="No LLM profiles" blurb="Sign in above and save one to give this agent a model." compact />}
    </div>
    {confirm.dialog}
  </div>;
}

function AgentTransfer({ agent }: { agent: Agent }) {
  const [exportId, setExportId] = useState("");
  const [importMode, setImportMode] = useState("validate");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  async function importArchive(file?: File) {
    if (!file) return;
    setBusy(true);
    try {
      setError(null);
      const bytes = new Uint8Array(await file.arrayBuffer()); let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 32_768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
      await api.post(`/agents/${agent.agent_id}/imports`, { archive_base64: btoa(binary), mode: importMode });
      toast(`Archive ${importMode === "validate" ? "validated" : "imported"}`);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  return <div className="stack">
    <SectionHeader
      title="Migration"
      description={`A portable archive of ${agent.name}: identity metadata, soul, skills, memory, knowledge, scheduled tasks, and non-secret configuration.`}
    />
    <ErrorNotice error={error} />
    <div className="split">
      <div className="subcard">
        <h3>Export</h3>
        <p className="muted small">Ask the agent to build an archive, then download it when it is ready.</p>
        <div className="row">
          <button className="btn-secondary" disabled={busy} onClick={() => api.post<{export_id: string}>(`/agents/${agent.agent_id}/export`).then((result) => { setExportId(result.export_id); toast("Export requested"); }).catch(setError)}>
            <Icon name="upload" /> Create export
          </button>
          {exportId && <button className="btn-primary" onClick={() => download(`/agents/${agent.agent_id}/exports/${exportId}`, `${agent.name}.tar.gz`).catch(setError)}>
            <Icon name="download" /> Download
          </button>}
        </div>
      </div>
      <div className="subcard">
        <h3>Import</h3>
        <p className="muted small"><b>Validate</b> checks an archive without writing. <b>Merge</b> adds to what is there; <b>replace</b> overwrites portable state.</p>
        <div className="row">
          <select value={importMode} aria-label="Import mode" onChange={(event) => setImportMode(event.target.value)}>
            <option>validate</option><option>merge</option><option>replace</option>
          </select>
          <label className="btn btn-secondary">
            <Icon name="upload" /> Choose archive
            <input className="hidden" type="file" accept=".gz,.tgz" onChange={(event) => void importArchive(event.target.files?.[0])} />
          </label>
        </div>
      </div>
    </div>
  </div>;
}

const AGENT_SECTIONS: [string, string, IconName][] = [
  ["overview", "Profile", "user"],
  ["monitor", "Monitor", "pulse"],
  ["resources", "Resources", "stack"],
  ["connectors", "Connectors", "key"],
  ["discord", "Discord", "chat"],
  ["activity", "Activity", "signal"],
  ["schedule", "Schedule", "calendar"],
  ["memory", "Memory", "book"],
  ["models", "Models", "spark"],
  ["transfer", "Migration", "download"],
];

function AgentPage({ agentId, section, navigate }: { agentId: string; section: string; navigate: (route: string) => void }) {
  const [agent, setAgent] = useState<Agent | null>(null);
  const [error, setError] = useState<unknown>(null);
  const active = AGENT_SECTIONS.some(([key]) => key === section) ? section : "overview";
  const load = () => api.get<Agent>(`/agents/${agentId}`).then((result) => { setAgent(result); setError(null); }).catch(setError);
  useEffect(() => { void load(); const timer = setInterval(load, 4000); return () => clearInterval(timer); }, [agentId]);

  if (error && !agent) return <section className="page">
    <PageHeader title="Agent" back={{ label: "Agents", onClick: () => navigate("fleet") }} />
    <ErrorNotice error={error} retry={() => void load()} title="Unable to load this agent." />
  </section>;
  if (!agent) return <section className="page">
    <PageHeader title="Agent" back={{ label: "Agents", onClick: () => navigate("fleet") }} />
    <Card><SkeletonRows columns={1} rows={1} /></Card>
  </section>;

  const content = active === "overview" ? <AgentOverview agent={agent} updated={setAgent} removed={() => navigate("fleet")} />
    : active === "monitor" ? <AgentMonitor agent={agent} />
    : active === "resources" ? <AgentResources agent={agent} />
    : active === "connectors" ? <AgentConnectorsPanel
      agent={agent}
      available={agent.online && connectorsSupported(agent)}
      syncNote={<><b>Refresh</b> re-reads the agent; <b>Sync from account</b> brings across what the account shares with it.</>}
    />
    : active === "discord" ? <AgentDiscord key={agentId} agentId={agentId} />
    : active === "activity" ? <AgentActivity agentId={agent.agent_id} open={(roomId, threadId) => navigate(`chat/room/${roomId}${threadId ? `/${threadId}` : ""}`)} />
    : active === "schedule" ? <AgentSchedule agent={agent} resume={(threadId) => navigate(`chat/${agent.agent_id}/${threadId}`)} />
    : active === "memory" ? <AgentMemory agent={agent} />
    : active === "models" ? <AgentModels agent={agent} />
    : <AgentTransfer agent={agent} />;

  return <section className="page">
    <PageHeader
      title={<span className="titled-avatar"><AgentAvatar agent={agent} size="lg" />{agent.name}</span>}
      back={{ label: "Agents", onClick: () => navigate("fleet") }}
      meta={<><Presence agent={agent} /><CopyableId value={agent.agent_id} label="agent ID" /></>}
      description={agent.description || "No description yet — add one in Profile so the rest of the account knows what it is for."}
      actions={<>
        <button className="btn-secondary" onClick={() => navigate(`chat/${agent.agent_id}`)}><Icon name="chat" /> Open chat</button>
        <button className="btn-secondary btn-icon" onClick={() => void load()} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>
      </>}
    />
    <ErrorNotice error={error} />
    {/* Above the tabs, because it is true of the agent rather than of one of them,
        and the page it sends you to is one of the tabs. */}
    <ModelBlockNotice agent={agent} onFix={() => navigate(`agents/${agent.agent_id}/models`)} />
    <div className="agent-layout">
      <aside className="card agent-nav">
        {AGENT_SECTIONS.map(([key, label, icon]) => <button
          key={key}
          className={active === key ? "active" : ""}
          aria-current={active === key ? "page" : undefined}
          onClick={() => navigate(`agents/${agentId}/${key}`)}
        ><Icon name={icon} />{label}</button>)}
      </aside>
      <article className="card agent-content">{content}</article>
    </div>
  </section>;
}

/** Every registered agent, and how each one is doing. */
export function Fleet({ manage, chat }: { manage: (agentId: string) => void; chat: (agentId: string) => void }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(false);
  // Which agents have a sync in flight: a fleet-wide sync spins every row it touches,
  // and each stops on its own as that agent answers.
  const [syncing, setSyncing] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  // An action that failed is not a page that failed to load, and should not claim to be.
  const [actionError, setActionError] = useState<unknown>(null);
  const toast = useToast();
  const seen = useRef("");
  const load = () => api.get<{items: Agent[]}>("/agents")
    .then((result) => {
      const fresh = JSON.stringify(result.items);
      // Nothing moved: leave the table alone rather than rebuilding every row.
      if (fresh !== seen.current) { seen.current = fresh; setAgents(result.items); }
      setError(null);
    })
    .catch(setError)
    .finally(() => setLoaded(true));
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 4000);
    const wake = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", wake);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, []);

  /**
   * Push the account's resources at one agent or at all of them.
   *
   * The same request the agent's own Resources panel makes — this is the shortcut, not a
   * second implementation. It is here because the account is where skills and config maps
   * are edited, and afterwards the question is always "and now get it onto that agent".
   *
   * One agent is reported in full, because there is room to. Several are reported as a
   * count: nobody reads four sentences of added/updated/removed, and what they want to
   * know is whether any of it failed — which is said separately, and named.
   */
  async function sync(targets: Agent[]) {
    if (!targets.length || syncing.length) return;
    setSyncing(targets.map((agent) => agent.agent_id));
    setActionError(null);
    const outcomes = await Promise.all(targets.map(async (agent) => {
      try { return { agent, summary: await syncFromAccount(agent.agent_id) }; }
      catch (exception) { return { agent, failure: exception }; }
      // Each row stops spinning when its own agent answers, not when the slowest does.
      finally { setSyncing((current) => current.filter((id) => id !== agent.agent_id)); }
    }));
    const done = outcomes.filter((item) => "summary" in item);
    const failed = outcomes.filter((item) => "failure" in item);
    if (done.length === 1 && outcomes.length === 1) {
      toast(<><b>{done[0].agent.name}</b> synced. {done[0].summary}</>);
    } else if (done.length) {
      toast(`${plural(done.length, "agent")} synced from the account.`);
    }
    if (failed.length) {
      setActionError(new globalThis.Error(failed
        .map((item) => `${item.agent.name}: ${errorMessage(item.failure)}`)
        .join(" · ")));
    }
  }

  /** Why a sync is not on offer, in the words the agent page uses. */
  function syncBlocked(agent: Agent): string {
    if (!agent.online) return `${agent.name} is offline — a sync is applied by the agent itself.`;
    if (!storageSupported(agent)) return `${agent.name} is too old to accept an account sync. Update and reconnect it.`;
    return "";
  }

  const reachable = agents.filter((agent) => !syncBlocked(agent));

  const needle = query.trim().toLowerCase();
  const shown = agents.filter((agent) => !needle
    || agent.name.toLowerCase().includes(needle)
    || (agent.description ?? "").toLowerCase().includes(needle));
  const online = agents.filter((agent) => agent.online).length;

  return <section className="page-wide">
    <PageHeader
      title="Agents"
      description="Every agent registered to this account: its health, the model it runs, and the work it is doing."
      actions={<>
        <button
          className="btn-secondary"
          onClick={() => void sync(reachable)}
          disabled={!reachable.length || Boolean(syncing.length)}
          title={reachable.length
            ? `Sync the account's skills, config maps and knowledge to all ${plural(reachable.length, "reachable agent")}. ${SYNC_HELP}`
            : "No agent is online and current enough to accept a sync."}
        >
          {syncing.length > 1 ? <Spinner /> : <Icon name="download" />}
          {syncing.length > 1 ? "Syncing…" : "Sync all"}
        </button>
        <button className="btn-secondary btn-icon" onClick={() => void load()} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>
      </>}
    />
    <ErrorNotice error={error} retry={() => void load()} title="Unable to load agents." />
    {Boolean(actionError) && <Banner tone="danger" onDismiss={() => setActionError(null)}>{errorMessage(actionError)}</Banner>}

    {(agents.length > 0 || !loaded) && <Toolbar className="resource-toolbar" >
      <SearchField value={query} onChange={setQuery} placeholder="Search agents…" />
      <span className="grow" />
      <span className="muted small nowrap">{online} of {agents.length} online</span>
    </Toolbar>}

    <Card className="card-flush">
      {agents.length || !loaded
        ? <div className="table-wrap"><table className="data-table stackable">
          <thead><tr><th>Agent</th><th>Status</th><th>Model</th><th>Sessions</th><th>Usage</th><th>Last seen</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={7} /> : shown.map((agent) => {
              const telemetry = agent.telemetry ?? {};
              const used = Number(telemetry.capacity_used ?? 0);
              return <tr key={agent.agent_id}>
                <td>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <AgentAvatar agent={agent} size="sm" />
                    <div className="row-name">
                      <button className="name-link" onClick={() => manage(agent.agent_id)} title={`Open ${agent.name}`}>{agent.name}</button>
                      <div className="muted small ellipsis-2">{agent.description || "No description"}</div>
                    </div>
                  </div>
                </td>
                <td><div className="row"><Presence agent={agent} /><UpdateBadge agent={agent} /></div></td>
                <td><ModelChip telemetry={telemetry} /></td>
                <td><div className="sessions">
                  <b>{used} / {agent.capacity}</b>
                  <span className="meter"><span style={{ width: `${Math.min(100, (used / Math.max(1, agent.capacity)) * 100)}%` }} /></span>
                </div></td>
                <td><div className="usage-stack">
                  <UsageMeter compact label="CPU" percent={telemetry.cpu_percent} />
                  <UsageMeter compact label="MEM" used={telemetry.rss_bytes} total={telemetry.memory_total_bytes} />
                  <UsageMeter compact label="DISK" used={telemetry.disk_used_bytes} total={telemetry.disk_total_bytes} />
                </div></td>
                <td className="muted nowrap" title={exactTime(agent.last_seen)}>{formatAgo(agent.last_seen)}</td>
                <td className="row-actions"><div className="row">
                  <IconButton
                    icon="download"
                    label={`Sync account resources to ${agent.name}`}
                    title={syncBlocked(agent) || SYNC_HELP}
                    onClick={() => void sync([agent])}
                    busy={syncing.includes(agent.agent_id)}
                    disabled={Boolean(syncBlocked(agent)) || Boolean(syncing.length)}
                  />
                  <button className="btn-secondary btn-sm" onClick={() => manage(agent.agent_id)}>Manage</button>
                  <OverflowMenu label={`More actions for ${agent.name}`}>
                    <MenuItem icon="chat" onClick={() => chat(agent.agent_id)}>Open chat</MenuItem>
                    <MenuItem icon="calendar" onClick={() => manage(agent.agent_id)}>Open agent</MenuItem>
                  </OverflowMenu>
                </div></td>
              </tr>;
            })}
            {loaded && !shown.length && <tr><td colSpan={7}><div className="empty">No agent matches “{query.trim()}”.</div></td></tr>}
          </tbody>
        </table></div>
        : <EmptyState
            icon="agents"
            title="No agents registered"
            blurb="Generate a registration key on the Account page and start an agent with it. It appears here as soon as it connects."
          />}
    </Card>
  </section>;
}

/**
 * Who can import this.
 *
 * `all` is the resting state and stays neutral; anything narrower is a deliberate
 * restriction and is worth picking out of a column of otherwise identical badges.
 */
function VisibilityBadge({ item }: { item: Partial<Scope> }) {
  const { visibility } = scopeOf(item);
  const tone: Tone = visibility === "selected" ? "info" : visibility === "none" ? "warn" : "neutral";
  return <Badge
    tone={tone}
    title={visibility === "selected" ? "Only the agents chosen on this resource" : visibility === "none" ? "No agent can import this" : "Every agent in this account"}
  >{describeScope(item)}</Badge>;
}

/**
 * Who may import this resource.
 *
 * `category` is offered only when the caller passes one, so a config map — which has no
 * category — cannot be given a visibility that means nothing for it.
 */
/**
 * Share a whole category, for the skills that follow it.
 *
 * It says plainly how many skills that is, because the number is the point: a category
 * nothing follows can be narrowed all day and change nothing, and somebody who has just
 * done that deserves to be told rather than left believing it worked.
 */
function CategoryShare({ category, agents, done, cancel }: {
  category: SkillCategory; agents: Agent[]; done: (summary: string) => void; cancel: () => void;
}) {
  const [scope, setScope] = useState<Scope>({ visibility: category.visibility, agent_ids: category.agent_ids });
  // Off by default: it discards a visibility somebody set on a skill deliberately.
  const [adoptAll, setAdoptAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const holdouts = category.skills - category.following;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.put<{ following: number; adopted: number }>(
        `/skill-categories/${encodeURIComponent(category.name)}`,
        { ...scope, adopt_all: adoptAll },
      );
      const moved = result.adopted
        ? `${category.name}: ${plural(result.following, "skill")} now follow it, ${result.adopted} switched over`
        : `${category.name}: ${plural(result.following, "skill")} updated`;
      done(result.following ? moved : `${category.name} saved — no skill follows it yet`);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  return <Modal
    title={`Share the ${category.name} category`}
    description={category.following
      ? `${plural(category.following, "skill")} of ${category.skills} follow this category. The rest state their own visibility and are not affected.`
      : `None of the ${plural(category.skills, "skill")} in this category follow it yet — tick the box below, or set one to “Follow category”, for this to reach anything.`}
    onClose={cancel}
    footer={<>
      <button className="btn-secondary" onClick={cancel}>Cancel</button>
      <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </>}
  >
    <ErrorNotice error={error} />
    <VisibilityPicker agents={agents} scope={scope} setScope={(next) => setScope(next as Scope)} />
    {/* The bridge between the two levels. Sharing a category reaches only the skills
        that defer to it, which is what makes a per-skill setting worth having — but
        somebody who has just narrowed a category usually means all of it. */}
    {holdouts > 0 && <Field
      label="Skills with a visibility of their own"
      help={adoptAll
        ? `Saving will switch ${plural(holdouts, "skill")} to follow this category, replacing what is set on each one now. You can set any of them back afterwards.`
        : `Left alone: ${plural(holdouts, "skill")} with a visibility set on the skill itself.`}
    >
      <label className="selection-row">
        <input type="checkbox" checked={adoptAll} onChange={() => setAdoptAll(!adoptAll)} />
        <span><b>Apply to every skill in {category.name}</b><small>Make them all follow the category from now on</small></span>
      </label>
    </Field>}
  </Modal>;
}

/**
 * A skill's visibility, resolved.
 *
 * It shows where the skill actually reaches rather than the word "category", because
 * that is the question being asked — with a mark saying the answer is coming from
 * somewhere that can be changed in one place.
 */
function SkillVisibilityBadge({ item, categories }: { item: SkillLike; categories: CategoryScope[] }) {
  const { label, inherited, title } = describeSkillScope(item, categories);
  const resolved = resolveSkillScope(item, categories).visibility;
  const tone: Tone = resolved === "selected" ? "info" : resolved === "none" ? "warn" : "neutral";
  return <Badge tone={tone} title={title}>
    {inherited && <Icon name="stack" />}{label}
  </Badge>;
}

function VisibilityPicker({ agents, scope, setScope, category }: {
  agents: Agent[]; scope: SkillScope; setScope: (scope: SkillScope) => void; category?: string;
}) {
  return <Field
    label="Agent visibility"
    help={category !== undefined
      ? <>Only a visible skill can be imported into an agent or refreshed by an account sync. <b>Follow category</b> takes its answer from the category, so one change covers every skill that follows it; anything else set here outranks the category.</>
      : "Only a visible resource can be imported into an agent, used as one of its credentials, or refreshed by an account sync. Revoking visibility removes the imported copy on the agent's next sync."}
  >
    <select value={scope.visibility} onChange={(event) => setScope({ ...scope, visibility: event.target.value as SkillScope["visibility"] })}>
      <option value="all">All agents in this account</option>
      <option value="selected">Only the agents I choose</option>
      <option value="none">No agents</option>
      {category !== undefined && <option value="category" disabled={!category}>
        {category ? `Follow the ${category} category` : "Follow category — add a category: line first"}
      </option>}
    </select>
    {scope.visibility === "selected" && <div className="selection-list">
      {agents.map((item) => <label key={item.agent_id} className="selection-row">
        <input type="checkbox" checked={scope.agent_ids.includes(item.agent_id)} onChange={() => setScope(toggleAgent(scope, item.agent_id))} />
        <span><b>{item.name}</b><small>{item.online ? "online" : "offline"}</small></span>
      </label>)}
      {!agents.length && <div className="empty small">Register an agent before choosing one.</div>}
    </div>}
  </Field>;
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
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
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
    finally { setBusy(false); }
  }
  return <section className="page">
    <PageHeader
      title={initial ? `Edit ${initial.name}` : "New config map"}
      back={{ label: "Resources", onClick: cancel }}
      description="Ordinary values are stored and shown as-is. A secret value is stored encrypted, never shown again, and reaches an agent only over its own channel."
      actions={<>
        <button className="btn-secondary" onClick={cancel}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : initial ? "Save changes" : "Create config map"}</button>
      </>}
    />
    <ErrorNotice error={error} />
    <Card>
      <div className="form-grid">
        <Field label="Name" help={<>Letters, digits, <code>_</code>, <code>.</code> and <code>-</code> — this is the file name in git and on the agent.</>}>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="confluence" />
        </Field>
        <Field label="Title" help="A human-readable label for this map.">
          <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Confluence" />
        </Field>
      </div>
      <Field label="Description">
        <textarea className="prose" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this configures" />
      </Field>
      <VisibilityPicker agents={agents} scope={scope} setScope={(next) => setScope(next as Scope)} />
    </Card>

    <Card>
      <SectionHeader
        title="Values"
        description="Non-sensitive settings, exported to git as-is."
        actions={<button className="btn-secondary btn-sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}><Icon name="plus" /> Add value</button>}
      />
      <div className="table-wrap"><table className="data-table entry-table">
        <thead><tr><th>Key</th><th>Value</th><th /></tr></thead>
        <tbody>
          {entries.map((entry, index) => <tr key={index}>
            <td><input value={entry.key} aria-label="Key" onChange={(event) => update(index, { key: event.target.value })} placeholder="CONFLUENCE_URL" /></td>
            <td><textarea rows={1} value={entry.value} aria-label="Value" onChange={(event) => update(index, { value: event.target.value })} /></td>
            <td className="row-actions"><IconButton icon="trash" label={`Remove ${entry.key || "value"}`} onClick={() => setEntries((current) => current.filter((_, position) => position !== index))} /></td>
          </tr>)}
          {!entries.length && <tr><td colSpan={3}><div className="empty small">No values yet.</div></td></tr>}
        </tbody>
      </table></div>
    </Card>

    <Card>
      <SectionHeader
        title="Secret values"
        description={<>Only the <b>names</b> are exported to git. The values stay here, encrypted, and are never shown again.</>}
        actions={<button className="btn-secondary btn-sm" onClick={() => setSecrets((current) => [...current, { key: "", value: "" }])}><Icon name="plus" /> Add secret value</button>}
      />
      <div className="table-wrap"><table className="data-table entry-table">
        <thead><tr><th>Name</th><th>Value</th><th /></tr></thead>
        <tbody>
          {secrets.map((entry, index) => <tr key={index}>
            <td><input value={entry.key} aria-label="Secret name" onChange={(event) => updateSecret(index, { key: event.target.value })} placeholder="CONFLUENCE_TOKEN" /></td>
            <td><div className="value-row">
              <input
                type={revealed === index ? "text" : "password"} value={entry.value} aria-label="Secret value"
                onChange={(event) => updateSecret(index, { value: event.target.value })}
                placeholder={keptEntry(entry) ? "Unchanged" : "Not set"} autoComplete="new-password"
              />
              <IconButton icon="eye" label={revealed === index ? "Hide value" : "Show value"} onClick={() => setRevealed(revealed === index ? null : index)} />
            </div></td>
            <td className="row-actions"><IconButton icon="trash" label={`Remove ${entry.key || "secret value"}`} onClick={() => setSecrets((current) => current.filter((_, position) => position !== index))} /></td>
          </tr>)}
          {!secrets.length && <tr><td colSpan={3}><div className="empty small">None declared.</div></td></tr>}
        </tbody>
      </table></div>
    </Card>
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
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    try {
      if (initial) await api.put(`/knowledge/${initial.knowledge_id}`, body);
      else await api.post("/knowledge", body);
      done();
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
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

  return <section className="page">
    <PageHeader
      title={initial ? `Edit ${initial.name}` : "New article"}
      back={{ label: "Resources", onClick: cancel }}
      description="Markdown with frontmatter, exactly as it is stored in git. Images live beside the article and are referenced by name."
      actions={<>
        <button className="btn-secondary" onClick={cancel}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : initial ? "Save changes" : "Create article"}</button>
      </>}
    />
    <ErrorNotice error={error} />
    <Card>
      <Field label="Name">
        <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="How to configure an NFS server on CentOS 7" />
      </Field>
      <Field label="Description">
        <textarea className="prose" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this article covers" />
      </Field>
      <div className="form-grid">
        <Field label="Tags" help="Comma separated.">
          <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="CentOS, NFS, Linux" />
        </Field>
        <Field label="Filed under">
          <select value={parent} onChange={(event) => setParent(event.target.value)}>
            <option value="">Top level</option>
            {articles.filter((item) => !descendants.has(item.knowledge_id)).map((item) => <option key={item.knowledge_id} value={item.knowledge_id}>{item.name}</option>)}
          </select>
        </Field>
      </div>
      <VisibilityPicker agents={agents} scope={scope} setScope={(next) => setScope(next as Scope)} />
    </Card>

    <Card>
      <SectionHeader
        title="Content"
        description={<>Markdown. Reference an image as <code>![alt](image.png)</code>.</>}
        actions={<button className="btn-secondary btn-sm" onClick={() => setPreview(!preview)}><Icon name={preview ? "edit" : "eye"} /> {preview ? "Edit" : "Preview"}</button>}
      />
      {preview ? <div className="markdown-preview"><Markdown text={content} /></div>
        : <textarea className="code-editor" rows={18} aria-label="Article content" value={content} onChange={(event) => setContent(event.target.value)} placeholder="### Server&#10;&#10;Install nfs-utils." />}
    </Card>

    <Card>
      <SectionHeader
        title="Images"
        description={initial ? "Stored with the article and exported to git beside it." : "Save the article first, then add images."}
        actions={initial && <label className="btn btn-secondary btn-sm">
          <Icon name="plus" /> Add image
          <input className="hidden" type="file" accept="image/*" onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
        </label>}
      />
      {assets.length ? <div className="chip-list">{assets.map((asset) => <span className="chip" key={asset}>
        {asset}
        <button className="chip-remove" onClick={() => void removeAsset(asset)} aria-label={`Remove ${asset}`} title={`Remove ${asset}`}>✕</button>
      </span>)}</div> : <p className="muted small">No images.</p>}
    </Card>
  </section>;
}

/**
 * Reading a resource before touching it.
 *
 * A list used to open the form that changes a thing, which is the wrong door for the
 * common case: most of the time somebody wants to know what a skill says, what a config
 * map holds, or what an article covers. These three pages answer that, and hand over to
 * the editor with one button — the same shell, so the way back is where it was.
 */
function SkillViewer({ item, categories, edit, cancel }: { item: AccountSkillDetail; categories: CategoryScope[]; edit: () => void; cancel: () => void }) {
  return <section className="page">
    <PageHeader
      title={item.name}
      back={{ label: "Resources", onClick: cancel }}
      meta={<><SkillVisibilityBadge item={item} categories={categories} /><span className="muted small nowrap" title={exactTime(item.updated_at)}>{formatBytes(item.size_bytes)} · updated {formatAgo(item.updated_at)}</span></>}
      description={<>A reusable <code>SKILL.md</code> held by the account. Agents you share it with import a copy into their own skills directory.</>}
      actions={<button className="btn-primary" onClick={edit}><Icon name="edit" /> Edit skill</button>}
    />
    <Card><SkillView content={item.content} /></Card>
  </section>;
}

function ConfigMapViewer({ item, edit, cancel }: { item: ConfigMap; edit: () => void; cancel: () => void }) {
  return <section className="page">
    <PageHeader
      title={item.title || item.name}
      back={{ label: "Resources", onClick: cancel }}
      meta={<><VisibilityBadge item={item} /><span className="muted small nowrap" title={exactTime(item.updated_at)}>Updated {formatAgo(item.updated_at)}</span></>}
      description={item.description || "Shared configuration an agent applies to its environment."}
      actions={<button className="btn-primary" onClick={edit}><Icon name="edit" /> Edit config map</button>}
    />
    <Card>
      <div className="detail-grid">
        <Fact label="Name"><span className="mono ellipsis" title={item.name}>{item.name}</span></Fact>
        <Fact label="Title"><span className="ellipsis">{item.title || item.name}</span></Fact>
      </div>
    </Card>
    <Card>
      <ConfigView
        values={item.normal_values}
        secrets={item.secret_values.map((value) => ({ key: value.key, set: value.configured }))}
      />
    </Card>
  </section>;
}

function ConnectorViewer({ item, edit, cancel }: { item: Connector; edit: () => void; cancel: () => void }) {
  const source = item.source?.scope === "catalog"
    ? `Added from the ${item.source.template} template (${item.source.version || "unversioned"}). It was copied, not linked — nothing upstream changes it.`
    : "Written for this account.";
  return <section className="page">
    <PageHeader
      title={item.title || item.name}
      back={{ label: "Resources", onClick: cancel }}
      meta={<><VisibilityBadge item={item} /><span className="muted small nowrap" title={exactTime(item.updated_at)}>Updated {formatAgo(item.updated_at)}</span></>}
      description={item.description || "A skill and its credentials, bound together."}
      actions={<button className="btn-primary" onClick={edit}><Icon name="edit" /> Edit connector</button>}
    />
    <Card>
      <div className="detail-grid">
        <Fact label="Name"><span className="mono ellipsis" title={item.name}>{item.name}</span></Fact>
        <Fact label="Invoked as"><span className="mono">${item.name}</span></Fact>
        <Fact label="Origin">{source}</Fact>
        <Fact label="Health check">{item.verify
          ? <>{(item.verify as {http?: unknown}).http ? "An HTTP probe" : "A command"} runs on each agent that has it. Only an agent holding the credential can say whether it works — see that agent's Resources tab.</>
          : "None declared."}</Fact>
        {item.expires?.at && <Fact label="Credential expires"><span title={exactTime(Date.parse(item.expires.at))}>{new Date(item.expires.at).toLocaleDateString()}</span></Fact>}
      </div>
    </Card>
    <Card>
      <ConfigView
        values={item.normal_values}
        secrets={item.secret_values.map((value) => ({ key: value.key, set: Boolean(value.configured) }))}
      />
    </Card>
    {item.content && <Card>
      <SectionHeader title="Instructions" description="What an agent is told when this connector is used." />
      <pre className="code-block">{item.content}</pre>
    </Card>}
  </section>;
}

/**
 * Change a connector the account already holds.
 *
 * Adding one goes through the catalog, which fills a template in; this is what comes
 * after — rotating a credential, adding a value a template did not declare, correcting
 * a probe, widening who can see it. Without it the only way to change a connector was
 * to delete it and add it again, which means retyping every credential on it.
 *
 * The same rule as a config map for secrets: a stored value is never returned, so a
 * configured row starts blank and is sent as `null`, which keeps what is there. Typing
 * into one replaces it.
 */
function ConnectorEditor({ initial, agents, done, cancel }: {
  initial: Connector; agents: Agent[]; done: () => void; cancel: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [title, setTitle] = useState(initial.title ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [content, setContent] = useState(initial.content ?? "");
  const [entries, setEntries] = useState<ConfigEntry[]>(
    Object.entries(initial.normal_values ?? {}).map(([key, value]) => ({ key, value: String(value) })),
  );
  const [secrets, setSecrets] = useState<SecretEntry[]>(
    (initial.secret_values ?? []).map((item) => ({ key: item.key, value: "", stored: item.configured ? item.key : undefined })),
  );
  // What the template this came from declares, so an optional value it never filled in
  // is offered by name instead of having to be typed from memory. Nothing empty is
  // stored, so an offer that is ignored costs nothing.
  const [declared, setDeclared] = useState<TemplateInput[]>([]);
  // The probe is edited as JSON. It is a small document with a shape that varies by
  // kind, and a form per kind would be a provider branch by another name — the thing
  // the catalog exists to avoid.
  const [verify, setVerify] = useState(initial.verify ? JSON.stringify(initial.verify, null, 2) : "");
  const [expiresAt, setExpiresAt] = useState(initial.expires?.at?.slice(0, 10) ?? "");
  const [scope, setScope] = useState<Scope>({ visibility: initial.visibility, agent_ids: initial.agent_ids });
  const [revealed, setRevealed] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  /**
   * Offer every value the template declares, filled in or not.
   *
   * An optional value that was left blank when the connector was added is not stored —
   * storing it would claim a name in the one-owner namespace on behalf of a feature
   * nobody is using. So the row is not here to edit, and the only way to add an SSH key
   * to a GitHub connector was to know that it is spelled `GH_SSH_KEY` and type it. The
   * template already knows, and it knows the label and the help text as well.
   */
  const template = initial.source?.scope === "catalog" ? initial.source.template : undefined;
  useEffect(() => {
    if (!template) return;
    let live = true;
    void (async () => {
      try {
        const found = await api.get<ConnectorTemplate>(`/connector-catalog/${template}`);
        if (!live) return;
        setDeclared(found.inputs ?? []);
        // Seeded blank and appended in the template's own order, after whatever is
        // already set. Nothing here replaces a stored value.
        setEntries((current) => [
          ...current,
          ...(found.inputs ?? [])
            .filter((input) => !input.secret && !current.some((entry) => entry.key === input.key))
            .map((input) => ({ key: input.key, value: "" })),
        ]);
        setSecrets((current) => [
          ...current,
          ...(found.inputs ?? [])
            .filter((input) => input.secret && !current.some((entry) => entry.key === input.key))
            .map((input) => ({ key: input.key, value: "" })),
        ]);
      } catch {
        // A template this build no longer ships is not an error worth showing: the
        // connector is a copy and stands on its own. It just gets no offered rows.
      }
    })();
    return () => { live = false; };
  }, [template]);

  const hintFor = (key: string) => declared.find((input) => input.key === key);

  function update(index: number, patch: Partial<ConfigEntry>) {
    setEntries((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry));
  }
  function updateSecret(index: number, patch: Partial<SecretEntry>) {
    setSecrets((current) => current.map((entry, position) => position === index ? { ...entry, ...patch } : entry));
  }

  async function save() {
    setError(null);
    const filled = entries.map((entry) => ({ key: entry.key.trim(), value: entry.value })).filter((entry) => entry.key || entry.value);
    const filledSecrets = secrets.map((entry) => ({ ...entry, key: entry.key.trim() })).filter((entry) => entry.key || entry.value);
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    if (!content.trim()) { setError(new Error("A connector needs instructions — this is what an agent is told when it is used.")); return; }
    if (filled.some((entry) => !entry.key) || filledSecrets.some((entry) => !entry.key)) {
      setError(new Error("Every value needs a name."));
      return;
    }
    // An offered row nobody filled in is not stored: an empty value would claim a name
    // in the one-owner namespace for a feature that is not in use, and on the agent it
    // would set the variable to the empty string. Anything already on the connector
    // stays, so an existing blank or declared-but-unset value is not swept away here.
    const clean = filled.filter((entry) => entry.value.trim() || entry.key in (initial.normal_values ?? {}));
    const stored = new Set((initial.secret_values ?? []).map((item) => item.key));
    const cleanSecrets = filledSecrets.filter((entry) => entry.value || stored.has(entry.key));
    const names = [...clean.map((entry) => entry.key), ...cleanSecrets.map((entry) => entry.key)];
    if (new Set(names).size !== names.length) {
      setError(new Error("Value names must be unique — a name cannot be both an ordinary and a secret value."));
      return;
    }
    let probe: Record<string, unknown> | null = null;
    if (verify.trim()) {
      try { probe = JSON.parse(verify); } catch { setError(new Error("The health check is not valid JSON.")); return; }
    }
    // Keep whatever else the expiry carries — `warn_days` is set by the template and
    // is not on this form, so re-sending only `at` would quietly drop it.
    const rest: Record<string, unknown> = { ...(initial.expires ?? {}) };
    delete rest.at;
    setBusy(true);
    try {
      await api.put(`/connectors/${initial.connector_id}`, {
        name: name.trim(),
        title: title.trim() || name.trim(),
        description: description.trim(),
        content,
        normal_values: Object.fromEntries(clean.map((entry) => [entry.key, entry.value])),
        secret_values: Object.fromEntries(cleanSecrets.map((entry) => [entry.key, keptEntry(entry) ? null : entry.value])),
        verify: probe,
        expires: expiresAt ? { ...rest, at: new Date(expiresAt).toISOString() } : (Object.keys(rest).length ? rest : null),
        ...scope,
      });
      done();
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  return <section className="page">
    <PageHeader
      title={`Edit ${initial.name}`}
      back={{ label: "Connectors", onClick: cancel }}
      description="Changes reach an agent on its next sync. A renamed value stops being set on every agent that has this connector, so anything naming the old one stops working."
      actions={<>
        <button className="btn-secondary" onClick={cancel}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
      </>}
    />
    <ErrorNotice error={error} />
    <Card>
      <div className="form-grid">
        <Field label="Name" help={<>Letters, digits, <code>_</code>, <code>.</code> and <code>-</code>. It is the folder on the agent, and how a session invokes it: <code>${name || initial.name}</code>.</>}>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Title" help="A human-readable label.">
          <input value={title} onChange={(event) => setTitle(event.target.value)} />
        </Field>
      </div>
      <Field label="Description">
        <textarea className="prose" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <VisibilityPicker agents={agents} scope={scope} setScope={(next) => setScope(next as Scope)} />
    </Card>

    <Card>
      <SectionHeader
        title="Values"
        description="Settings the instructions and the health check read by name. Stored and shown as-is."
        actions={<button className="btn-secondary btn-sm" onClick={() => setEntries((current) => [...current, { key: "", value: "" }])}><Icon name="plus" /> Add value</button>}
      />
      <div className="table-wrap"><table className="data-table entry-table">
        <thead><tr><th>Name</th><th>Value</th><th /></tr></thead>
        <tbody>
          {entries.map((entry, index) => <tr key={index}>
            <td>
              <input value={entry.key} aria-label="Value name" onChange={(event) => update(index, { key: event.target.value })} placeholder="GH_SSH_HOST" />
              {hintFor(entry.key) && <div className="muted small">{hintFor(entry.key)!.label || entry.key}{hintFor(entry.key)!.required ? "" : " (optional)"}</div>}
            </td>
            <td>
              <textarea rows={1} value={entry.value} aria-label="Value" onChange={(event) => update(index, { value: event.target.value })} placeholder={hintFor(entry.key)?.example ?? ""} />
              {hintFor(entry.key)?.help && <div className="muted small">{hintFor(entry.key)!.help}</div>}
            </td>
            <td className="row-actions"><IconButton icon="trash" label={`Remove ${entry.key || "value"}`} onClick={() => setEntries((current) => current.filter((_, position) => position !== index))} /></td>
          </tr>)}
          {!entries.length && <tr><td colSpan={3}><div className="empty small">No values yet.</div></td></tr>}
        </tbody>
      </table></div>
    </Card>

    <Card>
      <SectionHeader
        title="Credentials"
        description={<>Stored encrypted and never shown again. Leave one blank to keep what is already there. A value with newlines in it — a private key — pastes into these boxes intact.</>}
        actions={<button className="btn-secondary btn-sm" onClick={() => setSecrets((current) => [...current, { key: "", value: "" }])}><Icon name="plus" /> Add credential</button>}
      />
      <div className="table-wrap"><table className="data-table entry-table">
        <thead><tr><th>Name</th><th>Value</th><th /></tr></thead>
        <tbody>
          {secrets.map((entry, index) => <tr key={index}>
            <td>
              <input value={entry.key} aria-label="Credential name" onChange={(event) => updateSecret(index, { key: event.target.value })} placeholder="GH_SSH_KEY" />
              {hintFor(entry.key) && <div className="muted small">{hintFor(entry.key)!.label || entry.key}{hintFor(entry.key)!.required ? "" : " (optional)"}</div>}
            </td>
            <td><div className="value-row">
              {/* A textarea, not an input: an input strips the newlines out of a pasted
                  private key without saying so. Revealing swaps the masking class, not
                  the element, so what was typed survives the toggle. */}
              <textarea
                className={revealed === index ? "" : "masked"}
                rows={revealed === index ? 6 : 1}
                value={entry.value}
                aria-label="Credential value"
                onChange={(event) => updateSecret(index, { value: event.target.value })}
                placeholder={keptEntry(entry) ? "Unchanged" : "Not set"}
                spellCheck={false}
              />
              <IconButton icon="eye" label={revealed === index ? "Hide value" : "Show value"} onClick={() => setRevealed(revealed === index ? null : index)} />
            </div>
            {hintFor(entry.key)?.help && <div className="muted small">{hintFor(entry.key)!.help}</div>}</td>
            <td className="row-actions"><IconButton icon="trash" label={`Remove ${entry.key || "credential"}`} onClick={() => setSecrets((current) => current.filter((_, position) => position !== index))} /></td>
          </tr>)}
          {!secrets.length && <tr><td colSpan={3}><div className="empty small">None declared.</div></td></tr>}
        </tbody>
      </table></div>
    </Card>

    <Card>
      <SectionHeader
        title="Health check"
        description={<>What runs, unattended, to say whether the credential still works. JSON: an <code>http</code> probe, or a <code>shell</code> one for a credential with no endpoint. Empty means no check.</>}
      />
      <Field label="Probe" help={<>A <code>${"{"}NAME{"}"}</code> here must be a value that is always set: the check refuses to run until every one of them resolves, and reports <b>Not checked</b> instead.</>}>
        <textarea rows={8} value={verify} onChange={(event) => setVerify(event.target.value)} spellCheck={false} placeholder="{}" />
      </Field>
      <Field label="Credential expires" help="Most credentials do not announce this, so it is whatever was typed when one was pasted. It is reported beside the health check, never folded into it.">
        <input type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
      </Field>
    </Card>

    <Card>
      <SectionHeader title="Instructions" description="The SKILL.md an agent reads when this connector is used." />
      <textarea rows={18} value={content} onChange={(event) => setContent(event.target.value)} spellCheck={false} />
    </Card>
  </section>;
}

function ArticleViewer({ item, articles, edit, cancel }: { item: Article; articles: Article[]; edit: () => void; cancel: () => void }) {
  const parent = articles.find((other) => other.knowledge_id === item.parent_id);
  return <section className="page">
    <PageHeader
      title={item.name}
      back={{ label: "Resources", onClick: cancel }}
      meta={<><VisibilityBadge item={item} /><span className="muted small nowrap" title={exactTime(item.updated_at)}>Updated {formatAgo(item.updated_at)}</span></>}
      description={parent ? `Filed under ${parent.name}.` : "A top-level article, searchable by every agent it is shared with."}
      actions={<button className="btn-primary" onClick={edit}><Icon name="edit" /> Edit article</button>}
    />
    <Card><ArticleView description={item.description} tags={item.tags} assets={item.assets} content={item.content} /></Card>
  </section>;
}

function SkillEditor({ initial, seed, agents, done, cancel }: { initial?: AccountSkillDetail; seed?: { name: string; content: string }; agents: Agent[]; done: () => void; cancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? seed?.name ?? "");
  // A template lands here rather than saving itself, so what it generated is read and
  // edited before it is written — and the save path stays the one every skill takes.
  const [content, setContent] = useState(initial?.content ?? seed?.content ?? "---\nname: new-skill\ndescription: Describe when this skill should be used.\n---\n\n# New skill\n\nAdd the skill instructions here.\n");
  const [scope, setScope] = useState<SkillScope>(initial ? { visibility: initial.visibility, agent_ids: initial.agent_ids } : DEFAULT_SCOPE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Read back out of what is being typed, so adding a `category:` line offers the
  // option immediately and removing one is caught before it is saved.
  const category = categoryOf(content);
  async function save() {
    setError(null);
    if (!name.trim()) { setError(new Error("Name is required.")); return; }
    if (!content.trim()) { setError(new Error("A skill needs content.")); return; }
    if (scope.visibility === "category" && !category) {
      setError(new Error("This skill follows its category, but its frontmatter declares none — add a `category:` line, or give the skill a visibility of its own."));
      return;
    }
    setBusy(true);
    try {
      const body = { name: name.trim(), content, ...scope };
      if (initial) await api.put(`/skills/${initial.skill_id}`, body); else await api.post("/skills", body);
      done();
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }
  return <section className="page">
    <PageHeader
      title={initial ? `Edit ${initial.name}` : "New skill"}
      back={{ label: "Resources", onClick: cancel }}
      description={<>A reusable <code>SKILL.md</code> held by the account. Agents you share it with can import a copy into their own skills directory.</>}
      actions={<>
        <button className="btn-secondary" onClick={cancel}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : initial ? "Save changes" : "Create skill"}</button>
      </>}
    />
    <ErrorNotice error={error} />
    <Card>
      <div className="form-grid">
        <Field label="Skill name" help="Lower-case and hyphenated, like a directory name.">
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="incident-response" />
        </Field>
        <VisibilityPicker agents={agents} scope={scope} setScope={setScope} category={category} />
      </div>
      <Field label="SKILL.md">
        <textarea className="code-editor" rows={24} value={content} onChange={(event) => setContent(event.target.value)} />
      </Field>
    </Card>
  </section>;
}

/** The knowledge tree, indented by parent. */
function KnowledgeRows({ articles, parent, depth, view, edit, remove }: { articles: Article[]; parent: string | null; depth: number; view: (item: Article) => void; edit: (item: Article) => void; remove: (item: Article) => void }) {
  const children = articles.filter((item) => (item.parent_id ?? null) === parent);
  return <>{children.map((item) => <Fragment key={item.knowledge_id}>
    <tr>
      <td><ResourceName name={item.name} description={item.description} depth={depth} onOpen={() => view(item)} /></td>
      <td>{item.tags.length ? <div className="chip-list">{item.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div> : <span className="muted">—</span>}</td>
      <td className="muted">{item.assets.length || "—"}</td>
      <td><VisibilityBadge item={item} /></td>
      <td className="muted nowrap" title={exactTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
      <td className="row-actions"><RowActions view={() => view(item)} edit={() => edit(item)} remove={() => remove(item)} label={item.name} /></td>
    </tr>
    <KnowledgeRows articles={articles} parent={item.knowledge_id} depth={depth + 1} view={view} edit={edit} remove={remove} />
  </Fragment>)}</>;
}

/**
 * A resource's name, which is the thing the row is scanned for.
 *
 * Clickable, and it opens the reading view rather than the form: looking is the common
 * errand, and Edit is one button away from there. The description under it is only
 * rendered when the resource actually has one.
 */
function ResourceName({ name, secondary, description, depth, onOpen }: {
  name: string; secondary?: string; description?: string; depth?: number; onOpen: () => void;
}) {
  return <div className="row-name" style={depth ? { paddingLeft: `${depth * 18}px` } : undefined}>
    <button className="name-link" onClick={onOpen} title={`Open ${name}`}>{name}</button>
    {secondary && <div className="muted small mono">{secondary}</div>}
    {description && <div className="muted small ellipsis-2">{description}</div>}
  </div>;
}

/** Read and change stay in reach; delete goes behind the overflow, as everywhere else. */
function RowActions({ view, edit, remove, label }: { view: () => void; edit?: () => void; remove: () => void; label: string }) {
  return <div className="row">
    <button className="btn-secondary btn-sm" onClick={view}>View</button>
    {edit && <button className="btn-secondary btn-sm" onClick={edit}>Edit</button>}
    <OverflowMenu label={`More actions for ${label}`}>
      <MenuItem icon="trash" danger onClick={remove}>Delete…</MenuItem>
    </OverflowMenu>
  </div>;
}

const RESOURCE_COPY = {
  skills: {
    label: "Skills",
    blurb: "Reusable instructions and workflows available to agents, as account-level SKILL.md files.",
    create: "New skill",
    emptyTitle: "No skills yet",
    emptyBlurb: "A skill gives every agent that imports it the same reusable capability.",
    icon: "stack",
  },
  config: {
    label: "Config maps",
    blurb: "Shared configuration an agent applies to its environment. Secret values are stored encrypted and never displayed again.",
    create: "New config map",
    emptyTitle: "No config maps yet",
    emptyBlurb: "A config map shares settings and credential names across your agents.",
    icon: "sliders",
  },
  connectors: {
    label: "Connectors",
    blurb: "A skill and its credentials bound together, with a health check that says whether the credential still works. Start from one that ships with Zidane.",
    create: "Add connector",
    emptyTitle: "Connect your first tool",
    emptyBlurb: "Give your agents access to GitHub, Jira, Confluence, internal APIs, and other services. Each one brings its own instructions and a health check that says whether the credential still works.",
    icon: "key",
  },
  knowledge: {
    label: "Knowledge",
    blurb: "Reference content agents can search. An article can be filed under another, and carries its own images.",
    create: "New article",
    emptyTitle: "No knowledge yet",
    emptyBlurb: "Write an article, or pull a branch that already has some.",
    icon: "book",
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

/**
 * Connectors, as a place of their own.
 *
 * Not a tab inside Resources, because a connector is not like the things there. A skill,
 * a config map and an article are documents the account authors and versions on a git
 * branch; a connector holds a live credential, is assembled from a catalog template
 * rather than written, has a health check, and deliberately never goes near the
 * repository. Filing it with them made all four look like the same kind of thing.
 */
export function AccountConnectors() {
  const [items, setItems] = useState<Connector[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [picking, setPicking] = useState(false);
  const [fromTemplate, setFromTemplate] = useState<ConnectorTemplate | null>(null);
  const [viewing, setViewing] = useState<Connector | null>(null);
  const [editing, setEditing] = useState<Connector | null>(null);
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);

  async function load() {
    setBusy(true);
    try {
      setError(null);
      const [result, agentResult] = await Promise.all([
        api.get<{items: Connector[]}>("/connectors"),
        api.get<{items: Agent[]}>("/agents"),
      ]);
      setItems(result.items); setAgents(agentResult.items);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); setLoaded(true); }
  }
  useEffect(() => { void load(); }, []);

  /**
   * The listing leaves out the instructions to stay cheap, and the viewer and the
   * editor both need them — so both open with the same fetch. Reading a connector from
   * the list used to show an empty Instructions section for exactly this reason.
   */
  async function detail(item: Connector) {
    return api.get<Connector>(`/connectors/${item.connector_id}`);
  }
  async function beginView(item: Connector) {
    try { setError(null); setViewing(await detail(item)); } catch (exception) { setError(exception); }
  }
  async function beginEdit(item: Connector) {
    try { setError(null); setViewing(null); setEditing(await detail(item)); } catch (exception) { setError(exception); }
  }

  function remove(item: Connector) {
    confirm.ask({
      title: "Delete connector?", name: item.title || item.name, confirm: "Delete connector",
      blurb: "Its credentials go with it, and agents lose it — and the values it supplied — on their next sync. This cannot be undone.",
      run: async () => { await api.del(`/connectors/${item.connector_id}`); toast(<>Connector \u201c{item.name}\u201d deleted</>); await load(); },
    });
  }

  if (fromTemplate) return <ConnectorFromTemplate
    template={fromTemplate}
    agents={agents}
    done={(name) => { setFromTemplate(null); setPicking(false); toast(<>Connector \u201c{name}\u201d added</>); void load(); }}
    cancel={() => setFromTemplate(null)}
  />;
  if (editing) return <ConnectorEditor
    initial={editing}
    agents={agents}
    done={() => { const changed = editing; setEditing(null); toast(<>Connector \u201c{changed.name}\u201d saved</>); void load(); }}
    cancel={() => setEditing(null)}
  />;
  if (viewing) return <ConnectorViewer
    item={viewing}
    edit={() => void beginEdit(viewing)}
    cancel={() => setViewing(null)}
  />;

  const needle = query.trim().toLowerCase();
  const shown = items.filter((item) => !needle
    || [item.name, item.title, item.description].some((field) => (field ?? "").toLowerCase().includes(needle)));
  const addButton = (className: string) =>
    <button className={className} onClick={() => setPicking(true)}><Icon name="plus" /> Add connector</button>;

  return <section className="page-wide">
    <PageHeader
      title="Connectors"
      description="How your agents reach GitHub, Jira, Confluence and APIs of your own. Each carries its instructions, its credentials, and a health check that says whether the credential still works."
      actions={<>
        <button className="btn-secondary btn-icon" onClick={load} disabled={busy} title="Refresh" aria-label="Refresh">
          {busy ? <Spinner /> : <Icon name="refresh" />}
        </button>
        {addButton("btn-primary")}
      </>}
    />
    <ErrorNotice error={error} retry={load} title="Unable to load connectors." />
    {confirm.dialog}

    {picking && <ConnectorPicker
      onPick={(template) => { setPicking(false); setFromTemplate(template); }}
      onClose={() => setPicking(false)}
    />}

    <Card className="resource-card">
      {items.length > 0 && <Toolbar className="resource-toolbar">
        <SearchField value={query} onChange={setQuery} placeholder="Search connectors…" />
        <span className="grow" />
        {needle && <span className="muted small nowrap">{shown.length} of {items.length}</span>}
      </Toolbar>}

      {items.length || !loaded
        ? <div className="table-wrap"><table className="data-table stackable">
          <thead><tr><th>Name</th><th>Values</th><th>Credentials</th><th>Health check</th><th>Visibility</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={7} /> : shown.map((item) => <tr key={item.connector_id}>
              <td><div className="connector-row-name">
                {/* The template it came from where there is one, and the name
                    otherwise — a hand-written connector called `jenkins` is as much a
                    Jenkins connector as one copied from the catalog. */}
                {hasServiceMark(item.source?.template || item.name) && <span
                  className={`connector-row-mark mark-${markKey(item.source?.template || item.name)}`}
                  aria-hidden="true"
                ><ServiceMark template={item.source?.template || item.name} /></span>}
                <ResourceName
                  name={item.title || item.name}
                  secondary={item.title !== item.name ? item.name : undefined}
                  description={item.description}
                  onOpen={() => void beginView(item)}
                />
              </div></td>
              <td>{Object.keys(item.normal_values).length
                ? <div className="chip-list">{Object.keys(item.normal_values).sort().map((key) => <span className="chip" key={key}>{key}</span>)}</div>
                : <span className="muted">None</span>}</td>
              <td>{item.secret_values.length
                ? <div className="chip-list">{item.secret_values.map((value) => <span className="chip" key={value.key} title={value.configured ? "A value is stored" : "Declared, no value set"}>
                    <Icon name={value.configured ? "lock" : "minus"} />{value.key}
                  </span>)}</div>
                : <span className="muted">None</span>}</td>
              {/* The account says what would run; only an agent holding the credential
                  can say whether it works, so the result lives on that agent's page. */}
              <td className="muted small">{item.verify ? ((item.verify as {http?: unknown}).http ? "HTTP probe" : "Command") : "None"}</td>
              <td><VisibilityBadge item={item} /></td>
              <td className="muted nowrap" title={exactTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
              <td className="row-actions"><RowActions view={() => void beginView(item)} edit={() => void beginEdit(item)} remove={() => remove(item)} label={item.name} /></td>
            </tr>)}
            {loaded && !shown.length && <tr><td colSpan={7}><div className="empty">Nothing matches this search.</div></td></tr>}
          </tbody>
        </table></div>
        : <EmptyState
          icon="key"
          title="Connect your first tool"
          blurb="Give your agents access to GitHub, Jira, Confluence, internal APIs, and other services. Each one brings its own instructions and a health check that says whether the credential still works."
          action={addButton("btn-primary btn-sm")}
        />}
    </Card>
  </section>;
}

export function Resources() {
  const [section, setSection] = useState<"skills" | "config" | "connectors" | "knowledge">("skills");
  const [skills, setSkills] = useState<AccountSkill[]>([]);
  const [maps, setMaps] = useState<ConfigMap[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [categories, setCategories] = useState<SkillCategory[]>([]);
  const [category, setCategory] = useState("any");
  const [sharingCategory, setSharingCategory] = useState<SkillCategory | null>(null);
  const [repository, setRepository] = useState<SkillRepository | null>(null);
  const [editingSkill, setEditingSkill] = useState<AccountSkillDetail | "new" | null>(null);
  // Which template is being started, and what it generated. The seed only ever reaches a
  // "new" editor, so re-editing an existing skill can never pick it up.
  const [skillTemplate, setSkillTemplate] = useState<SkillTemplate | "pick" | null>(null);
  const [skillSeed, setSkillSeed] = useState<{ name: string; content: string } | null>(null);
  const [editingMap, setEditingMap] = useState<ConfigMap | "new" | null>(null);
  const [editingArticle, setEditingArticle] = useState<Article | "new" | null>(null);
  // What is being read. A viewer hands its own item to the editor, so opening the form
  // from one costs no second request.
  const [viewingSkill, setViewingSkill] = useState<AccountSkillDetail | null>(null);
  const [viewingMap, setViewingMap] = useState<ConfigMap | null>(null);
  const [viewingArticle, setViewingArticle] = useState<Article | null>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"any" | Visibility>("any");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);

  async function load() {
    setBusy(true);
    try {
      setError(null);
      const [skillResult, mapResult, knowledgeResult, agentResult, categoryResult] = await Promise.all([
        api.get<{items: AccountSkill[]}>("/skills"),
        api.get<{items: ConfigMap[]}>("/config-maps"),
        api.get<{items: Article[]}>("/knowledge"),
        api.get<{items: Agent[]}>("/agents"),
        api.get<{items: SkillCategory[]}>("/skill-categories"),
      ]);
      setSkills(skillResult.items); setMaps(mapResult.items);
      setArticles(knowledgeResult.items); setAgents(agentResult.items);
      setCategories(categoryResult.items);
    } catch (exception) { setError(exception); }
    finally { setBusy(false); setLoaded(true); }
  }
  useEffect(() => { void load(); }, []);

  // The listing omits content and assets to stay cheap; both the viewer and the editor
  // need them, so each opens with the same fetch.
  async function skillDetail(item: AccountSkill) { return api.get<AccountSkillDetail>(`/skills/${item.skill_id}`); }
  async function articleDetail(item: Article) { return api.get<Article>(`/knowledge/${item.knowledge_id}`); }
  async function beginEditSkill(item: AccountSkill) { try { setError(null); setEditingSkill(await skillDetail(item)); } catch (exception) { setError(exception); } }
  async function beginEditArticle(item: Article) { try { setError(null); setEditingArticle(await articleDetail(item)); } catch (exception) { setError(exception); } }
  async function beginViewSkill(item: AccountSkill) { try { setError(null); setViewingSkill(await skillDetail(item)); } catch (exception) { setError(exception); } }
  async function beginViewArticle(item: Article) { try { setError(null); setViewingArticle(await articleDetail(item)); } catch (exception) { setError(exception); } }

  function removeSkill(item: AccountSkill) {
    confirm.ask({
      title: "Delete skill?", name: item.name, confirm: "Delete skill",
      blurb: "Agents may no longer be able to use it after their next sync. Copies already imported are not removed. This cannot be undone.",
      run: async () => { await api.del(`/skills/${item.skill_id}`); toast(<>Skill “{item.name}” deleted</>); await load(); },
    });
  }
  /**
   * Delete every skill the list is currently showing.
   *
   * Scoped to what is on screen rather than to the collection, because the list is
   * filtered and a button that ignored the filter would delete things the person had
   * just narrowed away — and the count they are agreeing to is the one they can see.
   *
   * There is no bulk route, so this is one request per skill, six at a time. A failure
   * part-way leaves the rest deleted, which is why it reports how many actually went
   * rather than announcing success.
   */
  function removeShownSkills() {
    const doomed = shownSkills;
    confirm.ask({
      title: filtering ? "Delete the skills shown?" : "Delete every skill?",
      name: plural(doomed.length, "skill"),
      confirm: `Delete ${doomed.length}`,
      blurb: <>
        {filtering
          ? <>Only the skills matching the current filter are deleted; the rest are untouched. </>
          : <>Every skill on this account is deleted. </>}
        Agents may no longer be able to use them after their next sync. Copies already imported are
        not removed. This cannot be undone.
      </>,
      run: async () => {
        let done = 0;
        const queue = [...doomed];
        const worker = async () => {
          for (let item = queue.pop(); item; item = queue.pop()) {
            await api.del(`/skills/${item.skill_id}`);
            done += 1;
          }
        };
        try {
          await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
        } finally {
          // Whatever happened, the list has to catch up with it — half a delete is still
          // a delete, and leaving the rows on screen invites a second attempt.
          toast(done === doomed.length
            ? <>{plural(done, "skill")} deleted</>
            : <>{done} of {doomed.length} skills deleted</>);
          await load();
        }
      },
    });
  }
  function removeMap(item: ConfigMap) {
    confirm.ask({
      title: "Delete config map?", name: item.title || item.name, confirm: "Delete config map",
      blurb: "Its values, including the encrypted ones, go with it. Agents lose it on their next sync. This cannot be undone.",
      run: async () => { await api.del(`/config-maps/${item.config_map_id}`); toast(<>Config map “{item.name}” deleted</>); await load(); },
    });
  }
  function removeArticle(item: Article) {
    const nested = articles.filter((other) => other.parent_id === item.knowledge_id).length;
    confirm.ask({
      title: "Delete knowledge article?", name: item.name, confirm: "Delete article",
      blurb: `${nested ? `Everything filed under it goes too — ${plural(nested, "article")}. ` : ""}Agents lose it on their next sync. This cannot be undone.`,
      run: async () => { await api.del(`/knowledge/${item.knowledge_id}`); toast(<>“{item.name}” deleted</>); await load(); },
    });
  }

  function saved(what: string) {
    setEditingSkill(null); setEditingMap(null); setEditingArticle(null);
    setViewingSkill(null); setViewingMap(null); setViewingArticle(null);
    toast(what); void load();
  }
  if (skillTemplate === "knowledge-repo") return <KnowledgeRepoForm
    done={(seed) => { setSkillTemplate(null); setSkillSeed(seed); setEditingSkill("new"); }}
    cancel={() => setSkillTemplate(null)}
  />;
  if (editingSkill) return <SkillEditor initial={editingSkill === "new" ? undefined : editingSkill} seed={editingSkill === "new" ? skillSeed ?? undefined : undefined} agents={agents} done={() => { setSkillSeed(null); saved(editingSkill === "new" ? "Skill created" : "Skill updated"); }} cancel={() => { setSkillSeed(null); setEditingSkill(null); }} />;
  if (editingMap) return <ConfigMapEditor initial={editingMap === "new" ? undefined : editingMap} agents={agents} done={() => saved(editingMap === "new" ? "Config map created" : "Config map updated")} cancel={() => setEditingMap(null)} />;
  if (editingArticle) return <KnowledgeEditor initial={editingArticle === "new" ? undefined : editingArticle} articles={articles} agents={agents} done={() => saved(editingArticle === "new" ? "Article created" : "Article updated")} cancel={() => setEditingArticle(null)} />;
  // Reading comes after editing: opening the form from a viewer leaves the viewer behind
  // it, so cancelling a change returns to what was being read rather than to the list.
  if (viewingSkill) return <SkillViewer item={viewingSkill} categories={categories} edit={() => setEditingSkill(viewingSkill)} cancel={() => setViewingSkill(null)} />;
  if (viewingMap) return <ConfigMapViewer item={viewingMap} edit={() => setEditingMap(viewingMap)} cancel={() => setViewingMap(null)} />;
  if (viewingArticle) return <ArticleViewer item={viewingArticle} articles={articles} edit={() => setEditingArticle(viewingArticle)} cancel={() => setViewingArticle(null)} />;

  const needle = query.trim().toLowerCase();
  const hit = (...fields: (string | undefined)[]) =>
    !needle || fields.some((field) => (field ?? "").toLowerCase().includes(needle));
  const inScope = (item: Partial<Scope>) => scope === "any" || scopeOf(item).visibility === scope;
  // A skill is filtered by where it actually reaches, not by the word it stores: asking
  // for "No agents" should find one that reaches nothing because its category says so.
  const inSkillScope = (item: AccountSkill) =>
    scope === "any" || resolveSkillScope(item, categories).visibility === scope;
  const inCategory = (item: AccountSkill) =>
    category === "any" || (category === "none" ? !item.category : item.category === category);
  const shownSkills = skills.filter((item) => hit(item.name, item.category) && inSkillScope(item) && inCategory(item));
  const shownMaps = maps.filter((item) => hit(item.name, item.title, item.description) && inScope(item));
  const shownArticles = articles.filter((item) => hit(item.name, item.description, item.tags.join(" ")) && inScope(item));
  // A filtered tree cannot be drawn as one — a match whose parent was filtered out has
  // nothing to hang from — so a filter flattens the list and says so by indenting nothing.
  const filtering = Boolean(needle) || scope !== "any" || (section === "skills" && category !== "any");

  const sections = [["skills", "Skills", skills.length], ["config", "Config maps", maps.length], ["knowledge", "Knowledge", articles.length]] as const;
  const copy = RESOURCE_COPY[section];
  const create = () => (section === "skills" ? setSkillTemplate("pick") : section === "config" ? setEditingMap("new") : setEditingArticle("new"));
  const shown = section === "skills" ? shownSkills.length : section === "config" ? shownMaps.length : shownArticles.length;
  const total = section === "skills" ? skills.length : section === "config" ? maps.length : articles.length;
  const sync = [repository?.last_export, repository?.last_import]
    .filter(Boolean)
    .sort((left, right) => (right?.at ?? 0) - (left?.at ?? 0))[0];
  const newButton = (className: string) => <button className={className} onClick={create}><Icon name="plus" /> {copy.create}</button>;

  const chosenCategory = categories.find((item) => item.name === category);
  const toolbar = <Toolbar className="resource-toolbar">
    <SearchField value={query} onChange={setQuery} placeholder={`Search ${copy.label.toLowerCase()}…`} />
    {section === "skills" && categories.length > 0 && <FilterSelect label="Category" value={category} onChange={setCategory}>
      <option value="any">All</option>
      {categories.map((item) => <option key={item.name} value={item.name}>{item.name} ({item.skills})</option>)}
      <option value="none">Uncategorised</option>
    </FilterSelect>}
    {/* Sharing is offered for the category being looked at, because that is the one
        somebody means. It changes only the skills that follow it. */}
    {chosenCategory && <button className="btn-secondary btn-sm" onClick={() => setSharingCategory(chosenCategory)}>
      <Icon name="agents" /> Share {chosenCategory.name}…
    </button>}
    <FilterSelect label="Visibility" value={scope} onChange={(next) => setScope(next as "any" | Visibility)}>
      <option value="any">All</option>
      <option value="all">All agents</option>
      <option value="selected">Selected agents</option>
      <option value="none">No agents</option>
    </FilterSelect>
    <span className="grow" />
    {filtering && <span className="muted small nowrap">{shown} of {total}</span>}
    {sync && <span className="muted small nowrap" title={`${exactTime(sync.at)} · ${sync.branch}`}>Last synced {formatAgo(sync.at)}</span>}
  </Toolbar>;

  return <section className="page-wide">
    <PageHeader
      title="Resources"
      description="The skills, configuration, and knowledge available to your agents. An imported resource stays as it is until that agent syncs again."
      actions={<>
        <GitIntegration skills={skills.length} maps={maps.length} articles={articles.length} reload={load} onStatus={setRepository} />
        <button className="btn-secondary btn-icon" onClick={load} disabled={busy} title="Refresh" aria-label="Refresh">
          {busy ? <Spinner /> : <Icon name="refresh" />}
        </button>
        {newButton("btn-primary")}
      </>}
    />

    <ErrorNotice error={error} retry={load} title="Unable to load resources." />

    {skillTemplate === "pick" && <SkillTemplatePicker
      onPick={(template) => (template === "blank" ? (setSkillTemplate(null), setEditingSkill("new")) : setSkillTemplate(template))}
      onClose={() => setSkillTemplate(null)}
    />}

    {sharingCategory && <CategoryShare
      category={sharingCategory}
      agents={agents}
      done={(summary) => { setSharingCategory(null); toast(summary); void load(); }}
      cancel={() => setSharingCategory(null)}
    />}

    <Tabs items={sections} value={section} onChange={(next) => { setSection(next); setQuery(""); }} label="Resource kind" />

    <Card className="resource-card">
      <SectionHeader
        title={copy.label}
        description={copy.blurb}
        actions={section === "skills" && shownSkills.length > 0 && <OverflowMenu label="More actions for skills">
          <MenuItem icon="trash" danger onClick={removeShownSkills}>
            {filtering ? `Delete the ${shownSkills.length} shown…` : "Delete all skills…"}
          </MenuItem>
        </OverflowMenu>}
      />
      {(total > 0 || filtering) && toolbar}

      {section === "skills" && (skills.length || !loaded
        ? <div className="table-wrap"><table className="data-table stackable">
          <thead><tr><th>Name</th><th>Category</th><th>Visibility</th><th className="size-column">Size</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={6} /> : shownSkills.map((item) => <tr key={item.skill_id}>
              <td><ResourceName name={item.name} onOpen={() => void beginViewSkill(item)} /></td>
              <td>{item.category
                ? <button className="chip" onClick={() => setCategory(item.category)} title={`Show only ${item.category}`}>{item.category}</button>
                : <span className="muted">—</span>}</td>
              <td><SkillVisibilityBadge item={item} categories={categories} /></td>
              <td className="muted nowrap size-column" title={exactBytes(item.size_bytes)}>{formatBytes(item.size_bytes)}</td>
              <td className="muted nowrap" title={exactTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
              <td className="row-actions"><RowActions view={() => void beginViewSkill(item)} edit={() => void beginEditSkill(item)} remove={() => removeSkill(item)} label={item.name} /></td>
            </tr>)}
            {loaded && !shownSkills.length && <tr><td colSpan={6}><div className="empty">Nothing matches this search.</div></td></tr>}
          </tbody>
        </table></div>
        : <EmptyState icon={copy.icon} title={copy.emptyTitle} blurb={copy.emptyBlurb} action={newButton("btn-primary btn-sm")} />)}

      {section === "config" && (maps.length || !loaded
        ? <div className="table-wrap"><table className="data-table stackable">
          <thead><tr><th>Name</th><th>Values</th><th>Secret values</th><th>Visibility</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={6} /> : shownMaps.map((item) => <tr key={item.config_map_id}>
              <td><ResourceName name={item.title || item.name} secondary={item.title !== item.name ? item.name : undefined} description={item.description} onOpen={() => setViewingMap(item)} /></td>
              <td>{Object.keys(item.normal_values).length ? <div className="chip-list">{Object.keys(item.normal_values).sort().map((key) => <span className="chip" key={key}>{key}</span>)}</div> : <span className="muted">None</span>}</td>
              <td>{item.secret_values.length
                ? <div className="chip-list">{item.secret_values.map((value) => <span className="chip" key={value.key} title={value.configured ? "A value is stored" : "Declared, no value set"}>
                    <Icon name={value.configured ? "lock" : "minus"} />{value.key}
                  </span>)}</div>
                : <span className="muted">None</span>}</td>
              <td><VisibilityBadge item={item} /></td>
              <td className="muted nowrap" title={exactTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
              <td className="row-actions"><RowActions view={() => setViewingMap(item)} edit={() => setEditingMap(item)} remove={() => removeMap(item)} label={item.name} /></td>
            </tr>)}
            {loaded && !shownMaps.length && <tr><td colSpan={6}><div className="empty">Nothing matches this search.</div></td></tr>}
          </tbody>
        </table></div>
        : <EmptyState icon={copy.icon} title={copy.emptyTitle} blurb={copy.emptyBlurb} action={newButton("btn-primary btn-sm")} />)}

      {section === "knowledge" && (articles.length || !loaded
        ? <div className="table-wrap"><table className="data-table stackable">
          <thead><tr><th>Article</th><th>Tags</th><th>Images</th><th>Visibility</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={6} /> : filtering
              ? shownArticles.map((item) => <tr key={item.knowledge_id}>
                <td><ResourceName name={item.name} description={item.description} onOpen={() => void beginViewArticle(item)} /></td>
                <td>{item.tags.length ? <div className="chip-list">{item.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div> : <span className="muted">—</span>}</td>
                <td className="muted">{item.assets.length || "—"}</td>
                <td><VisibilityBadge item={item} /></td>
                <td className="muted nowrap" title={exactTime(item.updated_at)}>{formatAgo(item.updated_at)}</td>
                <td className="row-actions"><RowActions view={() => void beginViewArticle(item)} edit={() => void beginEditArticle(item)} remove={() => removeArticle(item)} label={item.name} /></td>
              </tr>)
              : <KnowledgeRows articles={articles} parent={null} depth={0} view={(item) => void beginViewArticle(item)} edit={(item) => void beginEditArticle(item)} remove={removeArticle} />}
            {loaded && filtering && !shownArticles.length && <tr><td colSpan={6}><div className="empty">Nothing matches this search.</div></td></tr>}
          </tbody>
        </table></div>
        : <EmptyState icon={copy.icon} title={copy.emptyTitle} blurb={copy.emptyBlurb} action={newButton("btn-primary btn-sm")} />)}
    </Card>
    {confirm.dialog}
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
  const [naming, setNaming] = useState<string | null>(null);
  const [keys, setKeys] = useState<AgentKey[]>([]);
  const [keyName, setKeyName] = useState("agent-registration");
  const [rawKey, setRawKey] = useState("");
  const [creating, setCreating] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);

  async function load() {
    try {
      const [current, keyResult] = await Promise.all([
        api.get<any>("/users/me"),
        api.get<{items: AgentKey[]}>("/agent-keys"),
      ]);
      setMe(current);
      setKeys(keyResult.items);
      setError(null);
    } catch (exception) { setError(exception); }
    finally { setLoaded(true); }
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
  async function rename() {
    if (!naming?.trim()) return;
    try {
      setMe(await api.patch<any>("/users/me", { display_name: naming.trim() }));
      forgetMe(); setNaming(null); toast("Name updated");
    } catch (exception) { setError(exception); }
  }
  function revoke(item: AgentKey) {
    confirm.ask({
      title: "Revoke registration key?",
      name: `${item.name} · ${item.prefix}…`,
      confirm: "Revoke key",
      blurb: "Agents using it can no longer register, and every session already derived from it stops working. This cannot be undone.",
      run: async () => { await api.del(`/agent-keys/${item.key_id}`); toast(<>Key “{item.name}” revoked</>); await load(); },
    });
  }
  useEffect(() => { void load(); }, []);

  const active = keys.filter((item) => !item.revoked).length;
  const generate = (className: string) => <button className={className} onClick={() => setCreating(true)}><Icon name="plus" /> Generate key</button>;

  return <section className="page-wide">
    <PageHeader
      title="Account"
      description="Your email identity and the registration keys agents use to join this account."
      actions={<button className="btn-secondary btn-icon" onClick={load} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>}
    />
    <ErrorNotice error={error} retry={load} title="Unable to load your account." />

    <Card>
      <SectionHeader title="Account details" />
      {me ? <div className="detail-grid">
        <Detail label="Name">{naming === null
          ? <span className="row"><span className="ellipsis">{me.display_name}</span><button className="btn-ghost btn-sm" onClick={() => setNaming(me.display_name)}>Change</button></span>
          : <span className="row">
              <input value={naming} maxLength={80} aria-label="Your name" autoFocus onChange={(event) => setNaming(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") void rename(); if (event.key === "Escape") setNaming(null); }} />
              <button className="btn-primary btn-sm" onClick={() => void rename()} disabled={!naming.trim()}>Save</button>
            </span>}</Detail>
        <Detail label="Email"><span className="ellipsis" title={me.email}>{me.email}</span></Detail>
        <Detail label="User ID"><CopyableId value={me.user_id} label="user ID" /></Detail>
        <Detail label="Member since"><span title={exactTime(me.created)}>{formatDay(me.created)}</span></Detail>
        <Detail label="Active registration keys">{active}</Detail>
      </div> : <SkeletonRows columns={0} rows={0} /> }
      {!me && !loaded && <div className="skeleton-list"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>}
    </Card>

    <Card>
      <SectionHeader
        title="Agent registration keys"
        description="A registration key lets an agent join this account and exchange the key for short-lived session credentials. Revoking one invalidates every session derived from it."
        actions={generate("btn-primary btn-sm")}
      />

      {keys.length > 0 || !loaded
        ? <div className="table-wrap"><table className="data-table stackable">
          <thead><tr><th>Name</th><th>Key prefix</th><th>Created</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!loaded ? <SkeletonRows columns={5} rows={2} /> : keys.map((item) => <tr key={item.key_id}>
              <td><b>{item.name}</b></td>
              <td><code className="mono muted">{item.prefix}…</code></td>
              <td className="muted nowrap" title={exactTime(item.created_at)}>{formatStamp(item.created_at)}</td>
              <td>{item.revoked
                ? <StatusBadge tone="neutral" label="Revoked" />
                : <StatusBadge tone="ok" label="Active" />}</td>
              <td className="row-actions"><div className="row"><OverflowMenu label={`Actions for ${item.name}`}>
                <MenuItem icon="copy" onClick={() => void navigator.clipboard?.writeText(item.prefix).then(() => toast("Prefix copied"))}>Copy prefix</MenuItem>
                {!item.revoked && <MenuItem icon="trash" danger onClick={() => revoke(item)}>Revoke key…</MenuItem>}
              </OverflowMenu></div></td>
            </tr>)}
          </tbody>
        </table></div>
        : <EmptyState
            icon="key"
            title="No registration keys"
            blurb="Generate a registration key to connect your first agent."
            action={generate("btn-primary btn-sm")}
          />}
    </Card>

    {creating && <Modal
      title="Generate registration key"
      description="Shown once, in full, on the next screen."
      width="sm"
      onClose={() => setCreating(false)}
      footer={<>
        <button className="btn-secondary" onClick={() => setCreating(false)}>Cancel</button>
        <button className="btn-primary" onClick={createKey} disabled={busy || !keyName.trim()}>{busy ? "Generating…" : "Generate key"}</button>
      </>}
    >
      <Field label="Name" help="A label for you — it is not part of the credential.">
        <input
          value={keyName}
          onChange={(event) => setKeyName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && keyName.trim()) void createKey(); }}
          placeholder="agent-registration"
          autoFocus
        />
      </Field>
    </Modal>}

    {rawKey && <Modal
      title="Registration key created"
      onClose={() => setRawKey("")}
      footer={<button className="btn-primary" onClick={() => setRawKey("")}>Done</button>}
    >
      <p className="muted small">Set it as <code className="mono">ZIDANE_AGENT_API_KEY</code> when starting the agent.</p>
      <div className="secret-row">
        <code className="mono secret">{rawKey}</code>
        <CopyButton value={rawKey} label="registration key" text="Copy key" size="md" />
      </div>
      <Banner tone="warn">This key is shown once. Store it somewhere secure — closing this dialog is the last you will see of it.</Banner>
    </Modal>}

    {confirm.dialog}
  </section>;
}

const NAV: [string, string, IconName][] = [
  ["fleet", "Agents", "agents"],
  ["chat", "Chat", "chat"],
  ["state", "Resources", "stack"],
  // Its own place rather than a tab inside Resources: a connector is the only
  // account resource that holds a live credential, and the only one that does not
  // travel through the skill repository.
  ["connectors", "Connectors", "key"],
  ["schedule", "Schedule", "calendar"],
  ["organization", "Organization", "org"],
  ["account", "Account", "user"],
];

export function App() {
  const [authenticated, setAuthenticated] = useState(isAuthenticated());
  const [theme, setTheme] = useTheme();
  // Subscribed here rather than where times are drawn: the formatters read the zone from
  // a module, so nothing below would know to render again. This is the one place that
  // re-renders all of them.
  useTimezone();
  // Registered from the shell, above the sign-in gate: a console that is not signed in
  // is still the one being installed, and still the one that needs updating.
  const { updateReady, applyUpdate, installable, install } = usePwa();
  const [page, setPage] = useState(() => location.hash.replace(/^#\/?/, "") || "fleet");
  useEffect(() => {
    const changed = () => setPage(location.hash.replace(/^#\/?/, "") || "fleet");
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  function navigate(route: string) { setPage(route); location.hash = route; }
  if (!authenticated) return <Login ready={() => setAuthenticated(true)} />;

  const agentRoute = /^agents\/([^/]+)\/([^/]+)$/.exec(page);
  // A deep link into one conversation, and optionally one thread inside it. A room's is
  // read first: `chat/room/{id}` would otherwise read as an agent called "room".
  const roomRoute = /^chat\/room\/([^/]+)(?:\/([^/]+))?$/.exec(page);
  const chatRoute = roomRoute ? null : /^chat\/([^/]+)(?:\/([^/]+))?$/.exec(page);
  // Where an invite link lands, after signing in if that was needed first.
  const joinRoute = /^join\/(.+)$/.exec(page);
  const manage = (agentId: string) => navigate(`agents/${agentId}/overview`);
  const pages: Record<string, JSX.Element> = {
    fleet: <Fleet manage={manage} chat={(agentId) => navigate(`chat/${agentId}`)} />,
    chat: <Chat manage={manage} />,
    state: <Resources />,
    connectors: <AccountConnectors />,
    schedule: <AccountSchedule manage={(agentId) => navigate(`agents/${agentId}/schedule`)} resume={(agentId, threadId) => navigate(`chat/${agentId}/${threadId}`)} />,
    organization: <Organization />,
    account: <Account />,
  };
  const content = agentRoute ? <AgentPage agentId={agentRoute[1]} section={agentRoute[2]} navigate={navigate} />
    // Keyed by the route so following a second link re-opens the panel rather than
    // leaving the first thread on screen.
    : chatRoute ? <Chat key={page} manage={manage} open={{ agentId: chatRoute[1], threadId: chatRoute[2] }} />
    : roomRoute ? <Chat key={page} manage={manage} open={{ roomId: roomRoute[1], threadId: roomRoute[2] }} />
    : joinRoute ? <JoinOrganization code={decodeURIComponent(joinRoute[1])} done={() => navigate("organization")} />
    : pages[page] ?? pages.fleet;

  return <div className="app">
    <nav className="sidebar" aria-label="Sections">
      <div className="brand">zi<span>dane</span></div>
      {NAV.map(([key, label, icon]) => {
        const active = page === key || (key === "fleet" && Boolean(agentRoute)) || (key === "chat" && Boolean(chatRoute || roomRoute))
          || (key === "organization" && Boolean(joinRoute));
        return <button
          key={key}
          className={`nav-link ${active ? "active" : ""}`}
          aria-current={active ? "page" : undefined}
          onClick={() => navigate(key)}
        ><Icon name={icon} />{label}</button>;
      })}
      <div className="sidebar-footer">
        <ThemeToggle theme={theme} onChange={setTheme} />
        <TimezoneSelect />
        {/* Only where the browser has offered: an install button that cannot install
            is worse than none. Safari never offers — there it is Share, Add to Home
            Screen, and no page can ask on its behalf. */}
        {installable && <button onClick={() => void install()}><Icon name="download" />Install app</button>}
        <button onClick={() => logout().then(() => { forgetMe(); setAuthenticated(false); })}><Icon name="back" />Sign out</button>
      </div>
    </nav>
    <main className="main">{content}</main>
    {/* An installed console keeps running the code it launched with until it is told
        to reload, so being out of date is said rather than waited out. */}
    {updateReady && <div className="app-update" role="status">
      <span>A new version of the console is ready.</span>
      <button className="btn-sm" onClick={applyUpdate}>Reload</button>
    </div>}
  </div>;
}

// Guarded so the module can be imported by a test without mounting the whole console.
const host = document.getElementById("root");
if (host) createRoot(host).render(<ToastProvider><App /></ToastProvider>);
