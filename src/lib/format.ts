/**
 * How the console writes times, sizes, and durations.
 *
 * One module, because these were three copies before — `formatTime` existed in
 * `main.tsx`, `agentSchedule.tsx` and `agentStorage.tsx`, each drifting a little — and a
 * date that reads one way on the Schedule page and another on Resources is the fastest
 * way to make one product look like three.
 *
 * The house style: a date a person reads (`Aug 28, 2026`), a stamp with a clock time
 * (`Aug 28 · 4:50 PM`), and how long ago while that is the more useful answer. Seconds
 * are never shown — they are noise in every place this app displays a time — and the
 * exact instant belongs in a `title`, which `exactTime` is for.
 */

import { timeZone } from "./timezone";

/** Timestamps arrive in seconds from the control plane and in milliseconds from task windows. */
function toDate(value: number): Date {
  return new Date(value * (value < 10_000_000_000 ? 1000 : 1));
}

export const EM_DASH = "—";

/** The full instant, for a tooltip on something already shown in short form. */
export function exactTime(value?: number | null): string {
  return value ? toDate(value).toLocaleString([], { timeZone: timeZone() }) : EM_DASH;
}

/** `Aug 28, 2026` — a date a person reads, rather than a locale's numeric stamp. */
export function formatDay(value?: number | null): string {
  if (!value) return EM_DASH;
  return toDate(value).toLocaleDateString([], { timeZone: timeZone(), month: "short", day: "numeric", year: "numeric" });
}

/**
 * `Aug 28 · 4:50 PM`, with the year only when it is not this one.
 *
 * The year is what a stamp can usually drop: almost everything on screen happened in
 * the last few weeks, and a column of repeated `, 2026` is four characters of nothing.
 */
export function formatStamp(value?: number | null): string {
  if (!value) return EM_DASH;
  const at = toDate(value);
  const zone = timeZone();
  // Which year it is has to be asked in the same zone the date is written in, or a
  // December evening in Auckland drops the year a browser in London still needs.
  const yearIn = (date: Date) => date.toLocaleDateString("en", { timeZone: zone, year: "numeric" });
  const sameYear = yearIn(at) === yearIn(new Date());
  const day = at.toLocaleDateString([], { timeZone: zone, month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  return `${day} · ${at.toLocaleTimeString([], { timeZone: zone, hour: "numeric", minute: "2-digit" })}`;
}

/** Just the clock: `4:50 PM`. */
export function clockTime(value?: number | null): string {
  return value ? toDate(value).toLocaleTimeString([], { timeZone: timeZone(), hour: "numeric", minute: "2-digit" }) : EM_DASH;
}

/**
 * How long ago, while that is the useful answer.
 *
 * A week out, "37 days ago" is arithmetic nobody asked for and the date is what someone
 * is actually looking for, so it switches back to one.
 */
export function formatAgo(value?: number | null): string {
  if (!value) return EM_DASH;
  const at = toDate(value).getTime();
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

/** An uptime or a window: `3d 4h`, `4h 12m`, `12m`. */
export function formatDuration(seconds?: number | null): string {
  if (!seconds || seconds < 0) return EM_DASH;
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** How long a run took, from its millisecond duration: `840ms`, `4.2s`, `1m 9s`. */
export function formatElapsed(ms?: number | null): string {
  if (ms === undefined || ms === null || ms < 0) return EM_DASH;
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1_000)}s`;
}

/**
 * `6.7 KB` — the size a file listing shows.
 *
 * Binary multiples with the short unit names every developer console uses. The exact
 * byte count is worth keeping in a tooltip; nobody scans a column of `6,867 bytes`.
 */
export function formatBytes(value?: number | null): string {
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** unit).toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

/** `6,867 bytes`, for the tooltip beside the rounded one. */
export function exactBytes(value?: number | null): string {
  return `${(value ?? 0).toLocaleString()} bytes`;
}

/** `1 task` / `3 tasks`, so a count and its noun never disagree. */
export function plural(count: number, singular: string, many = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : many}`;
}
