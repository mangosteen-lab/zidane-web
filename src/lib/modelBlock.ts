/**
 * What the model provider last said about an agent, as the console says it.
 *
 * A refused prompt is already an event card in the conversation that asked, which
 * answers "why did it not reply?" for whoever is reading that thread. It does not
 * answer "can this agent work at all?" — and the rail, the chat header, the hover card
 * and the fleet table were all answering that question with **Online**, because online
 * is what the socket said.
 *
 * Two kinds of refusal, and the difference is the whole design:
 *
 * - **It will pass.** A rate limit or an overloaded provider ends by itself, often at a
 *   stated time. Amber, with the wait shown, because nothing is broken and nobody has
 *   to do anything.
 * - **It will not.** Quota and a refused credential need a person — money or a sign-in.
 *   Red, because an agent in this state cannot answer anything and will not recover on
 *   its own, which is as close to unhealthy as an online agent gets.
 *
 * The server only reports a refusal while it is still evidence about now: a stated wait
 * that has lapsed, or a silence long enough that the last attempt proves nothing, is
 * dropped there rather than here. So anything this module is handed is current.
 */

import { formatDuration } from "./format";

export type ModelBlockReason = "rate_limit" | "quota" | "overloaded" | "auth";

export type ModelBlock = {
  reason: ModelBlockReason | string;
  /** When the provider refused. */
  since: number;
  /** When the provider said it would serve again, when it said so at all. */
  until?: number | null;
  /** The provider's own words, already redacted on the agent. */
  detail?: string;
};

export type ModelBlockState = {
  tone: "warn" | "danger";
  /** Short enough for a badge beside a name. */
  label: string;
  /** One sentence on what it means, and one on what to do about it. */
  title: string;
  /** Whether this ends on its own, which is what separates amber from red. */
  passes: boolean;
};

const DESCRIPTIONS: Record<string, { label: string; passes: boolean; title: string }> = {
  rate_limit: {
    label: "Rate limited",
    passes: true,
    title: "The model provider is refusing this agent's requests for now. It will answer again when the limit resets — nothing here needs fixing.",
  },
  overloaded: {
    label: "Provider busy",
    passes: true,
    title: "The model provider is turning requests away because it is overloaded, not because anything here is wrong. Asking again shortly usually works.",
  },
  quota: {
    label: "Out of quota",
    passes: false,
    title: "The account behind this agent's model is out of quota or credit. Waiting will not help: the provider's plan has to be topped up or raised before it can answer.",
  },
  auth: {
    label: "Sign-in needed",
    passes: false,
    title: "The model provider refused this agent's credential. It cannot answer until somebody signs in again, or sets the API key its profile names, on its Models page.",
  },
};

/** How much longer the provider asked for, as a badge says it: `14m`, `2h 5m`. */
export function remainingWait(block: ModelBlock | null | undefined, now = Date.now()): string {
  const until = block?.until;
  if (!until || until <= now) return "";
  // Rounded up: a badge that says `0m` for the last fifty seconds reads as broken.
  return formatDuration(Math.max(60, Math.ceil((until - now) / 1000)));
}

/**
 * The state to draw, or nothing when the agent's model is not in anyone's way.
 *
 * An unknown reason is deliberately nothing rather than a generic warning: the server
 * only sends the four it has copy for, and a badge saying something went wrong without
 * saying what is a badge nobody can act on.
 */
export function modelBlockState(
  block: ModelBlock | null | undefined,
  now = Date.now(),
): ModelBlockState | null {
  if (!block) return null;
  const described = DESCRIPTIONS[block.reason];
  if (!described) return null;
  const wait = remainingWait(block, now);
  return {
    tone: described.passes ? "warn" : "danger",
    label: wait ? `${described.label} · ${wait}` : described.label,
    title: described.title,
    passes: described.passes,
  };
}

/**
 * The sentence to put under the badge where there is room for one.
 *
 * It names the agent's own situation rather than the category: whether anything else
 * is configured to answer with decides whether this is an inconvenience or an outage,
 * and only the page holding the profile list knows that.
 */
export function modelBlockAdvice(
  state: ModelBlockState,
  alternatives: number,
): string {
  if (alternatives > 0) {
    return state.passes
      ? `Another model profile is configured, so you can switch to it instead of waiting.`
      : `Another model profile is configured. Make it the default to keep this agent working.`;
  }
  return state.passes
    ? `No other model profile is configured, so this agent cannot answer until the limit resets.`
    : `No other model profile is configured, so this agent cannot answer anything until this is fixed.`;
}
