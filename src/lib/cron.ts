/**
 * Just enough cron to give the schedule field live feedback.
 *
 * The agent is the authority — it parses the expression again before storing it, and it
 * is what computes `next_run_at`. This exists so someone typing `0 2 * * *` can see
 * "at 02:00 UTC" before they save, rather than discovering the typo tomorrow morning.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTHS, offset: 1 },
  { name: "day of week", min: 0, max: 6, names: DAYS, offset: 0 },
];

export type CronDescription = { ok: true; text: string } | { ok: false; error: string };

export function describeCron(expression: string): CronDescription {
  const parts = String(expression ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (parts.length !== 5) return { ok: false, error: "Five fields: minute hour day-of-month month day-of-week" };
  const fields: number[][] = [];
  for (let index = 0; index < 5; index += 1) {
    try { fields.push(parseField(parts[index], FIELDS[index])); }
    catch (error) { return { ok: false, error: String((error as Error).message) }; }
  }
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = fields;
  const everyMinute = minutes.length === 60;
  const everyHour = hours.length === 24;
  const pad = (value: number) => String(value).padStart(2, "0");
  let when: string;
  if (everyMinute && everyHour) when = "Every minute";
  else if (!everyMinute && !everyHour && minutes.length * hours.length <= 24) {
    when = `At ${hours.flatMap((hour) => minutes.map((minute) => `${pad(hour)}:${pad(minute)}`)).join(", ")} UTC`;
  } else if (everyHour) when = `At minute ${minutes.join(", ")} of every hour`;
  else when = `At minute ${minutes.join(", ")} past hour ${hours.join(", ")} UTC`;

  const extra: string[] = [];
  if (daysOfWeek.length !== 7) extra.push(`on ${daysOfWeek.map((day) => DAYS[day]).join(", ")}`);
  if (daysOfMonth.length !== 31) extra.push(`on day ${daysOfMonth.join(", ")} of the month`);
  if (months.length !== 12) extra.push(`in ${months.map((month) => MONTHS[month - 1]).join(", ")}`);
  // Standard cron: two restricted day fields are a union, so say so rather than imply "and".
  const joined = daysOfWeek.length !== 7 && daysOfMonth.length !== 31 ? extra.join(" or ") : extra.join(" ");
  return { ok: true, text: [when, joined].filter(Boolean).join(" ") };
}

function parseField(part: string, field: (typeof FIELDS)[number]): number[] {
  const values = new Set<number>();
  for (const item of part.split(",")) {
    const [range, stepText] = item.split("/");
    if (stepText !== undefined && !/^\d+$/.test(stepText)) throw new Error(`Invalid step in the ${field.name} field`);
    const step = stepText === undefined ? 1 : Number(stepText);
    if (step < 1) throw new Error(`Step must be at least 1 in the ${field.name} field`);
    let from: number;
    let to: number;
    if (range === "*") { from = field.min; to = field.max; }
    else {
      const bounds = range.split("-");
      if (bounds.length > 2 || bounds.some((bound) => bound === "")) throw new Error(`Invalid ${field.name} field: ${item}`);
      from = boundary(bounds[0], field);
      to = bounds.length === 2 ? boundary(bounds[1], field) : from;
      if (bounds.length === 1 && stepText !== undefined) to = field.max;
    }
    if (from > to) throw new Error(`The ${field.name} range runs backwards: ${item}`);
    for (let value = from; value <= to; value += step) values.add(value);
  }
  if (!values.size) throw new Error(`The ${field.name} field matches nothing`);
  return [...values].sort((left, right) => left - right);
}

function boundary(text: string, field: (typeof FIELDS)[number]): number {
  let value: number;
  if (/^\d+$/.test(text)) value = Number(text);
  else {
    const index = field.names?.findIndex((name) => name.toLowerCase() === text) ?? -1;
    if (index < 0) throw new Error(`Invalid ${field.name} value: ${text}`);
    value = index + (field.offset ?? 0);
  }
  if (field.name === "day of week" && value === 7) value = 0;
  if (value < field.min || value > field.max) throw new Error(`${field.name} must be between ${field.min} and ${field.max}`);
  return value;
}

/** A local datetime-local input value from an epoch-millisecond timestamp, and back. */
export function toLocalInput(at?: number | null): string {
  if (!at) return "";
  const date = new Date(at);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(at - offset).toISOString().slice(0, 16);
}

export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/**
 * Filter a skill list by name.
 *
 * Case- and separator-insensitive, so "release notes" finds `release-notes` — the naming
 * convention differs between hand-placed skills and imported ones, and nobody should have
 * to remember which is which to search.
 */
export function filterSkills(skills: string[], query: string): string[] {
  const needle = query.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (!needle) return skills;
  return skills.filter((skill) => skill.toLowerCase().replace(/[\s_-]+/g, "").includes(needle));
}

/** How long until the next firing, which is what anyone reads a schedule list for. */
export function relativeTime(at?: number | null): string {
  if (!at) return "Never";
  const seconds = Math.round((at - Date.now()) / 1000);
  if (seconds < 0) return "Due now";
  if (seconds < 90) return `in ${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `in ${hours} h`;
  return `in ${Math.round(hours / 24)} days`;
}
