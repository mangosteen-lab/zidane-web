/** Presentation helpers for the chat panel.
 *
 * The stream is a flat transcript, not alternating bubbles, so it needs to decide
 * where a block of messages starts: a new author, a long pause, or a new day.
 */

export const AVATAR_TONES = 6;
/** Messages closer together than this, from one author, share a block. */
export const GROUP_WINDOW_SECONDS = 300;

/** One or two initials for an avatar. */
export function initials(name: string): string {
  const words = name.trim().split(/[\s._·-]+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/** Stable per-name tone, so an agent keeps the same colour across sessions. */
export function avatarTone(name: string): number {
  let hash = 0;
  for (const character of name) hash = (Math.imul(hash, 31) + character.codePointAt(0)!) >>> 0;
  return hash % AVATAR_TONES;
}

/** True when `current` continues the block `previous` started. */
export function sameBlock(
  previous: { author: string; time: number } | undefined,
  current: { author: string; time: number },
): boolean {
  if (!previous || previous.author !== current.author) return false;
  const gap = current.time - previous.time;
  return gap >= 0 && gap < GROUP_WINDOW_SECONDS;
}

/** True when `current` falls on a later calendar day than `previous`. */
export function opensNewDay(previous: number | undefined, current: number): boolean {
  if (previous === undefined) return true;
  return new Date(previous * 1000).toDateString() !== new Date(current * 1000).toDateString();
}

export function clockTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** `Today`, `Yesterday`, or a written date, for the divider between days. */
export function dayLabel(seconds: number, now: number = Date.now()): string {
  const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const day = new Date(seconds * 1000);
  const today = new Date(now);
  const distance = Math.round((midnight(today) - midnight(day)) / 86_400_000);
  if (distance === 0) return "Today";
  if (distance === 1) return "Yesterday";
  return day.toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(day.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

/**
 * What the newest unread message in a conversation is, for a reader deciding whether to
 * open it. `kind` is set only on a message the control plane generated.
 */
export type ConversationFacts = {
  newest: {
    author_type: string;
    author_name: string;
    text: string;
    kind: string | null;
    outcome: string | null;
    created: number;
  } | null;
  /** Written to this person by name. `@all` is a dispatch to the agents, not a mention. */
  mention: boolean;
};

/** One unread conversation, as the inbox lists it. */
export type ConversationActivity = ConversationFacts & {
  thread_id: string;
  room_id: string | null;
  agent_id: string | null;
  title: string;
  status: "live" | "compacted";
  messages: number;
  last_message_at: number;
  /** An agent is answering in it right now. */
  working: boolean;
};

/**
 * What `/chat/activity` answers: a running total per conversation, and when it moved.
 *
 * A room's and an agent's total is its main stream alone — every conversation opened on
 * it counts its own, and `threads` lists the ones that are unread. `read` is what this
 * account has read, on whichever machine it read it.
 */
export type ChatActivity = {
  rooms: (ConversationFacts & { room_id: string; messages: number; last_message_at: number | null })[];
  agents: (ConversationFacts & { agent_id: string; messages: number; last_message_at: number | null })[];
  threads?: ConversationActivity[];
  read?: Record<string, number>;
};

/**
 * Every conversation's incoming total, under one key space.
 *
 * A room and an agent could share an id without the prefix, and read state is stored
 * under these same keys — so they have to be unambiguous. The same key space is what
 * the server stores its marks under, so the two can be compared without translation.
 */
export function conversationTotals(activity: ChatActivity): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const room of activity.rooms ?? []) totals[`room:${room.room_id}`] = room.messages;
  for (const agent of activity.agents ?? []) totals[`agent:${agent.agent_id}`] = agent.messages;
  for (const thread of activity.threads ?? []) totals[`thread:${thread.thread_id}`] = thread.messages;
  return totals;
}

/**
 * Read state from two places, reconciled.
 *
 * Marks only ever go up — the server writes them with `$max` for the same reason — so
 * the larger of what this browser remembers and what the account has read is the
 * answer. A tab that has been open since before another machine read something is
 * stale, not authoritative, and this is what stops it putting the badge back.
 */
export function mergeSeen(
  local: Record<string, number>,
  remote: Record<string, number> | undefined,
): Record<string, number> {
  const merged = { ...local };
  for (const [key, count] of Object.entries(remote ?? {})) {
    merged[key] = Math.max(merged[key] ?? 0, count);
  }
  return merged;
}

/**
 * The badge on a rail row: everything unread in a room or a direct message.
 *
 * Its own main stream, plus every conversation opened on it — opening the list of
 * topics reads the list, and the replies inside those conversations are still waiting.
 */
export function scopeUnread(
  activity: ChatActivity,
  totals: Record<string, number>,
  seen: Record<string, number>,
  key: string,
): number {
  const [kind, id] = splitKey(key);
  const inside = (activity.threads ?? [])
    .filter((thread) => (kind === "room" ? thread.room_id === id : thread.agent_id === id && !thread.room_id))
    .reduce((sum, thread) => sum + unreadCount(totals, seen, `thread:${thread.thread_id}`), 0);
  return unreadCount(totals, seen, key) + inside;
}

/** `room:abc` → `["room", "abc"]`; an id can contain nothing that needs escaping. */
function splitKey(key: string): [string, string] {
  const cut = key.indexOf(":");
  return cut < 0 ? [key, ""] : [key.slice(0, cut), key.slice(cut + 1)];
}

/**
 * How much of a conversation has not been read.
 *
 * Clamped at nothing: a conversation whose history was deleted has a total lower than
 * the count that was read, and a negative badge is worse than no badge. A conversation
 * never opened counts as entirely unread, which is what makes a new agent announce
 * itself rather than sit silently at zero.
 */
export function unreadCount(
  totals: Record<string, number>,
  seen: Record<string, number>,
  key: string,
): number {
  return Math.max(0, (totals[key] ?? 0) - (seen[key] ?? 0));
}

/* ------------------------------------------------------------------ the inbox
 *
 * A count tells somebody how much they have not read; it does not tell them what to
 * read first. Twenty new messages across six conversations is a number, and the thing
 * that actually wants an answer — a scheduled run that failed, somebody writing to them
 * by name — is somewhere inside it.
 *
 * So the inbox is one list across every room and every agent, ordered by what is
 * waiting on the reader rather than by what arrived last. Tiering is here, with the
 * rest of the arithmetic, because it is a decision about the data: the server reports
 * facts and nothing more, and what those facts mean is one rule in one place.
 */

/** What a row is doing at the top, the middle, or the bottom of the list. */
export type InboxTier = "attention" | "working" | "new";

/** Why it is in that tier. The words belong to the view; the judgement belongs here. */
export type InboxCause = "mention" | "failure" | "working" | "";

export type InboxEntry = ConversationFacts & {
  /** What marks it read. */
  key: string;
  /** The conversation to open; empty for a room's or an agent's main stream. */
  threadId: string;
  roomId: string | null;
  agentId: string | null;
  /** The conversation's own title, or the first line of what landed on a main stream. */
  title: string;
  /**
   * The line under the title: what was said, never the title again.
   *
   * A conversation has a title of its own, so the newest message is new information. A
   * main stream has no title but the message, so the title takes its first line and
   * this takes what is left — an event's headline and its detail, rather than its
   * headline twice.
   */
  preview: string;
  unread: number;
  at: number;
  tier: InboxTier;
  cause: InboxCause;
};

const TIER_ORDER: Record<InboxTier, number> = { attention: 0, working: 1, new: 2 };

/**
 * Why this conversation is worth opening before the next one.
 *
 * Waiting on a person — addressed to them, or broken — outranks being worked on, which
 * outranks merely new. Inside a tier the newest comes first: once two rows both need
 * somebody, which of them is more urgent is not something a rule here can know.
 *
 * A row that is both addressed to somebody and a failure is labelled a mention, since
 * that is the half of it that names who should act.
 */
export function classify(facts: ConversationFacts, working: boolean): { tier: InboxTier; cause: InboxCause } {
  if (facts.mention) return { tier: "attention", cause: "mention" };
  // Only an event the control plane generated: an agent writing the word "error" is
  // talking, and a conversation is not a failure because it discussed one.
  if (facts.newest?.kind && facts.newest.outcome === "error") {
    return { tier: "attention", cause: "failure" };
  }
  if (working) return { tier: "working", cause: "working" };
  return { tier: "new", cause: "" };
}

/**
 * Everything with something unread in it, most pressing first.
 *
 * A conversation and a main stream are both rows here: an event with no conversation —
 * a scheduled run's report, a connector going down — lands on a stream, and leaving
 * those out would hide exactly the rows this list exists for.
 */
export function inboxEntries(
  activity: ChatActivity,
  totals: Record<string, number>,
  seen: Record<string, number>,
): InboxEntry[] {
  const entries: InboxEntry[] = [];
  const add = (
    key: string,
    threadId: string,
    roomId: string | null,
    agentId: string | null,
    title: string,
    at: number | null,
    facts: ConversationFacts,
    working: boolean,
  ) => {
    const unread = unreadCount(totals, seen, key);
    if (!unread) return;
    const [headline, ...rest] = (facts.newest?.text ?? "").split("\n");
    entries.push({
      key, threadId, roomId, agentId, unread, ...facts,
      title: title || headline || "New message",
      preview: (title ? facts.newest?.text ?? "" : rest.join(" ")).trim(),
      at: at ?? facts.newest?.created ?? 0,
      ...classify(facts, working),
    });
  };
  for (const room of activity.rooms ?? []) {
    add(`room:${room.room_id}`, "", room.room_id, null, "", room.last_message_at, room, false);
  }
  for (const agent of activity.agents ?? []) {
    add(`agent:${agent.agent_id}`, "", null, agent.agent_id, "", agent.last_message_at, agent, false);
  }
  for (const thread of activity.threads ?? []) {
    add(
      `thread:${thread.thread_id}`, thread.thread_id, thread.room_id, thread.agent_id,
      thread.title, thread.last_message_at, thread, thread.working,
    );
  }
  return entries.sort((left, right) =>
    TIER_ORDER[left.tier] - TIER_ORDER[right.tier] || right.at - left.at);
}

/* --------------------------------------------------- $skills and \built-ins
 *
 * A message may open with `$skill args…`, which tells the agent to do the work with
 * that skill, or with `\watch`/`\unwatch`, which drive the agent's own follow-up
 * machinery rather than naming a skill. The agent is what resolves either — it owns the
 * skills and knows which are installed — so everything here is presentation: completing
 * the name while it is typed, and showing it as a command once it has been sent.
 *
 * The sigil says which list to look in, and the two never overlap: `$watch` is a skill
 * called `watch`, `\watch` is the built-in. Deliberately strict about where either may
 * appear: only as the first thing in a message, which is the same rule the agent
 * applies. A dollar or a backslash anywhere else is ordinary text.
 */

/** What the sigil at the front of a command means. */
export type CommandSigil = "$" | "\\";

/**
 * The commands every agent has, whatever skills it carries.
 *
 * The agent is what resolves them — `commands.mjs` owns the behaviour and the defaults —
 * and this is only so the composer can offer the names. An agent that grows another one
 * simply is not completed here until this list catches up, which is the right way round:
 * a console that guesses at behaviour would be worse than one that offers less.
 */
export const BUILT_IN_COMMANDS: { name: string; description: string }[] = [
  { name: "watch", description: "Check back every few minutes until it is done — \\watch [minutes] <what>" },
  { name: "unwatch", description: "Stop the check-back running on this conversation" },
  { name: "checkout", description: "Clone a repository into this conversation — \\checkout <url> [ref]" },
  { name: "summarize_skill", description: "Save what this conversation worked out as a reusable skill — \\summarize_skill [name]" },
  { name: "summarize_knowledge", description: "Write this conversation up as an article the agent can search — \\summarize_knowledge [title]" },
];

/** `PR_Fill`, `pr-fill`, and `pr fill` are one name; matching uses this form. */
export function commandKey(value: string): string {
  return String(value ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
}

/**
 * The command being typed at the caret, or null.
 *
 * Only while the caret sits at the end of a leading `$word` or `\word` — once there is a
 * space after it the name is settled and the completion menu has nothing left to offer.
 * The sigil comes back with the name, because it decides which list is being completed.
 */
export function commandToken(value: string, caret: number): { sigil: CommandSigil; name: string } | null {
  const before = String(value ?? "").slice(0, caret);
  const match = /^[ \t]*([$\\])([A-Za-z][A-Za-z0-9._-]*)?$/.exec(before);
  return match ? { sigil: match[1] as CommandSigil, name: match[2] ?? "" } : null;
}

/** A sent message's command and the rest of what was written, or null for ordinary text. */
export function splitCommand(text: string): { sigil: CommandSigil; name: string; rest: string } | null {
  const match = /^[ \t]*([$\\])([A-Za-z][A-Za-z0-9._-]*)[ \t]*([\s\S]*)$/.exec(String(text ?? ""));
  return match ? { sigil: match[1] as CommandSigil, name: match[2], rest: match[3].trim() } : null;
}
