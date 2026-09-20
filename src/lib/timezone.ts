/**
 * Which timezone the console reads times in.
 *
 * Every timestamp here is an instant — seconds from the control plane — so the zone is
 * purely how it is written down, and nothing on the server or the agent changes with it.
 * The one place that is not merely cosmetic is a cron expression: the agent evaluates
 * those in UTC, always, so the expression stays UTC and the zone only adds the local
 * reading beside it.
 *
 * Like the theme, the width of the conversation panel and unread counts, the choice
 * belongs to a browser rather than to an account — the laptop and the wall display in
 * the same office do not want the same answer, and somebody travelling does not want
 * their history to move. The default follows the machine, which is what almost everyone
 * wants and what the app did before this existed.
 */

import { useSyncExternalStore } from "react";

export const TIMEZONE_KEY = "zidane.timezone";

/** `""` is a real answer: follow the browser, the way an unset preference always did. */
export type TimezonePreference = string;

function valid(zone: string): boolean {
  if (!zone) return true;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch { return false; }
}

function read(): TimezonePreference {
  try {
    const stored = localStorage.getItem(TIMEZONE_KEY) ?? "";
    return valid(stored) ? stored : "";
  } catch { return ""; }
}

let preference = read();
const listeners = new Set<() => void>();

/** The zone to format in, or undefined to let `toLocale*` use the browser's. */
export function timeZone(): string | undefined {
  return preference || undefined;
}

/** What the browser would do on its own, named — for the default option's label. */
export function browserZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

/** The zone in force, resolved: never empty, so it can always be displayed. */
export function activeZone(): string {
  return preference || browserZone();
}

export function setTimezone(next: TimezonePreference): void {
  preference = valid(next) ? next : "";
  try { localStorage.setItem(TIMEZONE_KEY, preference); } catch { /* private window */ }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Re-render when the zone changes.
 *
 * The formatters read the module value directly rather than taking it as an argument —
 * they are called from a few hundred places — so something has to tell React that every
 * rendered time is now stale. `App` subscribes, which re-renders the tree.
 */
export function useTimezone(): TimezonePreference {
  return useSyncExternalStore(subscribe, () => preference, () => "");
}

/** Minutes east of UTC for an instant in a zone, which is what shifts a wall clock. */
export function zoneOffset(at: number, zone?: string): number {
  const target = zone || browserZone();
  // `en-CA` gives ISO-ordered parts, so reassembling them needs no month table.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: target, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(at));
  const field = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  // Hour 24 is how `hour12: false` writes midnight in some engines.
  const asUtc = Date.UTC(field("year"), field("month") - 1, field("day"), field("hour") % 24, field("minute"), field("second"));
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60_000);
}

/** `UTC+08:00`, or `UTC` on the nose. */
export function offsetLabel(at: number, zone?: string): string {
  const minutes = zoneOffset(at, zone);
  if (!minutes) return "UTC";
  const sign = minutes < 0 ? "-" : "+";
  const size = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(size / 60)).padStart(2, "0")}:${String(size % 60).padStart(2, "0")}`;
}

/**
 * Every zone the browser knows, or a short list where it does not know how to say.
 *
 * `supportedValuesOf` is the only way to ask, and it is recent enough that a fallback is
 * still worth carrying — an unlisted zone typed into storage by hand still works, since
 * it is validated rather than looked up.
 */
export function zoneNames(): string[] {
  try {
    const all = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
    if (all?.length) return all;
  } catch { /* fall through */ }
  return [
    "UTC", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York",
    "America/Sao_Paulo", "Europe/London", "Europe/Berlin", "Europe/Moscow", "Asia/Dubai",
    "Asia/Kolkata", "Asia/Shanghai", "Asia/Tokyo", "Australia/Sydney", "Pacific/Auckland",
  ];
}
