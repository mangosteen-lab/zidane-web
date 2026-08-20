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
