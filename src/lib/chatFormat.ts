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
