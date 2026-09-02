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

/** What `/chat/activity` answers: a running total per conversation, and when it moved. */
export type ChatActivity = {
  rooms: { room_id: string; messages: number; last_message_at: number | null }[];
  agents: { agent_id: string; messages: number; last_message_at: number | null }[];
};

/**
 * Every conversation's incoming total, under one key space.
 *
 * A room and an agent could share an id without the prefix, and the browser stores read
 * state under these same keys — so they have to be unambiguous.
 */
export function conversationTotals(activity: ChatActivity): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const room of activity.rooms ?? []) totals[`room:${room.room_id}`] = room.messages;
  for (const agent of activity.agents ?? []) totals[`agent:${agent.agent_id}`] = agent.messages;
  return totals;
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
