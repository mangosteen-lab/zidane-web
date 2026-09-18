/** Mention completion for the chat composer. */

export const MENTION_LIMIT = 8;

export type MentionToken = { query: string; start: number };

/** The `@name` under the caret, or null when the caret is not inside one. */
export function mentionToken(value: string, caret: number): MentionToken | null {
  const upto = value.slice(0, caret);
  const at = upto.lastIndexOf("@");
  // A mention has to start a word, so `user@host` is not one.
  if (at < 0 || (at > 0 && !/\s/.test(upto[at - 1]))) return null;
  const query = upto.slice(at + 1);
  return /\s/.test(query) ? null : { query, start: at };
}

/** Names that complete the token, `all` first because it is the broadcast target. */
export function mentionMatches(token: MentionToken | null, names: string[]): string[] {
  if (!token) return [];
  const query = token.query.toLowerCase();
  return ["all", ...names]
    .filter((name) => name.toLowerCase().startsWith(query))
    .slice(0, MENTION_LIMIT);
}

/** Replace the token under the caret with `@name`, and say where the caret lands. */
export function applyMention(
  value: string,
  token: MentionToken,
  caret: number,
  name: string,
): { text: string; caret: number } {
  const tail = value.slice(caret);
  // Completing mid-sentence must not double the separator that is already there.
  const spacer = /^\s/.test(tail) ? "" : " ";
  return {
    text: `${value.slice(0, token.start)}@${name}${spacer}${tail}`,
    caret: token.start + name.length + 1 + spacer.length,
  };
}

/** One run of message text, marked when it is a mention that would actually dispatch. */
export type Run = { text: string; mention: string | null };

/**
 * Split message text into runs, marking the `@name` mentions that name somebody real —
 * an agent in the room, or, in a shared room, a person in it.
 *
 * Matched the way `mentioned_agents` matches on the backend — case-insensitive, and
 * bounded by a non-word, non-hyphen character on both sides — so a mention of an agent
 * highlighted in a room is one the dispatcher will act on. A name can contain spaces,
 * which is why this needs the roster rather than a `@\w+` pattern, and why the longest
 * name wins: with "Cem" and "Cem Kaner" both known, `@Cem Kaner` is the one that was
 * meant.
 */
export function splitMentions(text: string, names: string[]): Run[] {
  const source = String(text ?? "");
  const candidates = [...new Set(["all", ...names])]
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);
  if (!candidates.length) return [{ text: source, mention: null }];
  const pattern = new RegExp(
    `(?<![\\w-])@(${candidates.map(escapeForRegExp).join("|")})(?![\\w-])`,
    "gi",
  );
  const runs: Run[] = [];
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    if (match.index > cursor) runs.push({ text: source.slice(cursor, match.index), mention: null });
    // The roster's spelling, not the writer's: `@cem kaner` highlights as the agent.
    runs.push({ text: match[0], mention: candidates.find((name) => name.toLowerCase() === match[1].toLowerCase()) ?? match[1] });
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) runs.push({ text: source.slice(cursor), mention: null });
  return runs.length ? runs : [{ text: source, mention: null }];
}

function escapeForRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
