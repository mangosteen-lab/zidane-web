/**
 * Connectors, as the console reads them.
 *
 * A connector is a skill and a config map bound into one folder, plus the two things
 * that pairing never had: a health check and an expiry. The shapes here mirror what the
 * backend stores; the value of a secret is never among them.
 */

import type { Scope } from "./scope";

/** The subset of the UI's tones a connector can be in. Named here so this module
    stays below the component layer rather than importing back up into it. */
export type ConnectorTone = "ok" | "warn" | "danger" | "neutral";

export type VerifyKind = "http" | "shell";
export type CheckState = "pass" | "fail" | "unconfigured";
export type ExpiryState = "ok" | "warn" | "expired" | "unknown";

/** A declared secret: the name, and whether something resolves it. Never the value. */
export type SecretValue = { key: string; configured?: boolean; resolved?: boolean };

export type Connector = Scope & {
  connector_id: string;
  name: string;
  title: string;
  description: string;
  normal_values: Record<string, string>;
  secret_values: SecretValue[];
  verify: Record<string, unknown> | null;
  expires: { at?: string | null; warn_days?: number } | null;
  source?: { scope: string; template?: string; version?: string; id?: string } | null;
  content?: string;
  created_at: number;
  updated_at: number;
};

/** One connector on an agent, which is the only place a health check has an answer. */
export type AgentConnector = {
  connector_id: string;
  id?: string;
  name: string;
  title: string;
  description: string;
  normal_keys: string[];
  secret_values: SecretValue[];
  verify: ({ kind?: VerifyKind } & Record<string, unknown>) | null;
  expiry: { state: ExpiryState; days_left: number | null; at: string | null };
  status: {
    state: CheckState;
    detail: string;
    status_code: number | null;
    checked_at: string | null;
    changed: boolean;
  };
  content?: string;
  updated_at: number;
};

/** One field a template asks the person to fill in. */
export type TemplateInput = {
  key: string;
  label?: string;
  help?: string;
  example?: string;
  pattern?: string;
  default?: string;
  required?: boolean;
  secret?: boolean;
  /**
   * Whether the value has newlines in it — a private key, a known_hosts line or two.
   *
   * An `<input>` strips the line breaks out of a paste without saying so, so a key
   * pasted into one arrives as a single line and is not a key any more. The template
   * declares this rather than the console guessing from the field name.
   */
  multiline?: boolean;
};

export type ConnectorTemplate = {
  template: string;
  version: string;
  title: string;
  description: string;
  /** Where the picker files it. Declared by the template, so a new one needs no code. */
  category?: string;
  recommended?: boolean;
  inputs: TemplateInput[];
  verify_kind: VerifyKind | null;
  asks_expiry: boolean;
  requires?: { commands?: string[]; install?: string };
  content?: string;
};

/**
 * How a health check reads.
 *
 * Three states, not two. `unconfigured` is deliberately quiet — a connector nobody
 * finished adding is not a problem to chase, and drawing it in red would teach people
 * that red means nothing.
 */
export function describeCheck(status: AgentConnector["status"] | undefined): {
  tone: "ok" | "bad" | "none";
  label: string;
} {
  if (!status || status.state === "unconfigured") return { tone: "none", label: "Not checked" };
  return status.state === "pass"
    ? { tone: "ok", label: "Working" }
    : { tone: "bad", label: "Not working" };
}

/** How an expiry reads, given it is usually only what somebody typed when pasting a token. */
export function describeExpiry(expiry: AgentConnector["expiry"] | undefined): {
  tone: "ok" | "bad" | "none";
  label: string;
} | null {
  if (!expiry || expiry.state === "unknown") return null;
  if (expiry.state === "expired") return { tone: "bad", label: "Expired" };
  if (expiry.state === "warn") {
    const days = expiry.days_left ?? 0;
    return { tone: "bad", label: days <= 0 ? "Expires today" : `Expires in ${days}d` };
  }
  return { tone: "ok", label: "In date" };
}

/**
 * One sentence about a connector, from the two facts that decide it.
 *
 * The list used to show the check and the expiry in separate columns and leave the
 * reader to combine them, which is how a connector whose token expires on Friday read
 * as "Working". The check is the stronger signal — it is a thing that happened, not a
 * date somebody typed — so it wins, and the expiry only speaks when the check has
 * nothing to say against it.
 */
export function connectorState(item: Pick<AgentConnector, "status" | "expiry" | "verify" | "secret_values">): {
  tone: ConnectorTone; label: string; detail: string;
} {
  const expiry = describeExpiry(item.expiry);
  if (item.status?.state === "fail") {
    return { tone: "danger", label: "Not working", detail: item.status.detail || "The last health check failed." };
  }
  if (item.status?.state === "pass") {
    return expiry?.tone === "bad"
      ? { tone: "warn", label: expiry.label, detail: "The credential works, but it is about to stop." }
      : { tone: "ok", label: "Ready", detail: item.status.detail || "The last health check passed." };
  }
  // Nothing has been checked. Whether that is a gap or simply a connector with no probe
  // is the difference between something to fix and something that is fine as it is.
  const missing = (item.secret_values ?? []).filter((value) => !value.resolved).map((value) => value.key);
  if (missing.length) {
    return {
      tone: "warn",
      label: "Not configured",
      detail: `Nothing on this agent supplies ${missing.join(", ")}.`,
    };
  }
  return item.verify
    ? { tone: "neutral", label: "Not checked", detail: "It has not been checked on this agent yet." }
    : { tone: "neutral", label: "No check", detail: "This connector declares no health check." };
}

/** The value names a connector owns — one namespace, so one owner each. */
export function valueNames(item: Pick<Connector, "normal_values" | "secret_values">): string[] {
  return [
    ...Object.keys(item.normal_values ?? {}),
    ...(item.secret_values ?? []).map((value) => value.key),
  ].sort();
}

/**
 * Which of a template's inputs are not yet answered.
 *
 * A field with a default counts as answered: the template supplied one because it is
 * right for most people, and making them retype it is not a check on anything.
 */
export function missingInputs(
  inputs: TemplateInput[],
  values: Record<string, string>,
): TemplateInput[] {
  return inputs.filter(
    (input) => input.required && !(values[input.key] ?? input.default ?? "").trim(),
  );
}

/** The first input whose answer does not match the shape the template declared. */
export function malformedInput(
  inputs: TemplateInput[],
  values: Record<string, string>,
): TemplateInput | null {
  for (const input of inputs) {
    const value = (values[input.key] ?? input.default ?? "").trim();
    if (!value || !input.pattern) continue;
    let expression: RegExp;
    // A template is data. A pattern that will not compile is the template's bug, and it
    // must not take the setup form down with it.
    try {
      expression = new RegExp(`^(?:${input.pattern})$`);
    } catch {
      continue;
    }
    if (!expression.test(value)) return input;
  }
  return null;
}

/** What to call a field in a message to somebody who is looking at the form. */
export function inputLabel(input: TemplateInput): string {
  return input.label || input.key;
}

/** Starting answers for a template's form: whatever it supplies as a default. */
export function initialValues(inputs: TemplateInput[]): Record<string, string> {
  return Object.fromEntries(inputs.map((input) => [input.key, input.default ?? ""]));
}


/**
 * The order categories appear in, and what anything unrecognised falls back to.
 *
 * A template declares its own category, so a new one lands somewhere sensible without
 * the console being taught about it: a name listed here is placed, and anything else is
 * gathered at the end rather than being dropped or inventing a section of its own.
 */
export const CATEGORY_ORDER = [
  "Development",
  "Project Management",
  "Knowledge",
  "Generic / API",
] as const;

export const RECOMMENDED = "Recommended";
export const OTHER = "More connectors";

/** The service icon for a template: its own, then its category's, then a fallback. */
const TEMPLATE_ICONS: Record<string, string> = {
  "git-ssh": "key",
  github: "git",
  jenkins: "play",
  jira: "check",
  confluence: "book",
  "http-bearer": "external",
};

const CATEGORY_ICONS: Record<string, string> = {
  Development: "git",
  "Project Management": "check",
  Knowledge: "book",
  "Generic / API": "external",
};

export function iconFor(template: ConnectorTemplate): string {
  return TEMPLATE_ICONS[template.template] ?? CATEGORY_ICONS[template.category ?? ""] ?? "key";
}

export type TemplateGroup = { category: string; items: ConnectorTemplate[] };

/**
 * Group templates for the picker.
 *
 * Recommended leads, and a recommended template appears there *instead of* in its own
 * category rather than twice — a picker that lists the same thing in two places makes
 * the reader wonder what the difference is.
 *
 * While a search is running the grouping is dropped: with four results on screen,
 * section headings are furniture between the reader and the thing they are looking for.
 */
export function groupTemplates(
  templates: ConnectorTemplate[],
  query = "",
): TemplateGroup[] {
  const needle = query.trim().toLowerCase();
  const matching = needle
    ? templates.filter((item) =>
      [item.title, item.description, item.template, item.category]
        .some((field) => (field ?? "").toLowerCase().includes(needle)))
    : templates;
  if (needle) return matching.length ? [{ category: "", items: matching }] : [];

  const groups: TemplateGroup[] = [];
  const featured = matching.filter((item) => item.recommended);
  if (featured.length) groups.push({ category: RECOMMENDED, items: featured });
  const rest = matching.filter((item) => !item.recommended);
  for (const category of CATEGORY_ORDER) {
    const items = rest.filter((item) => item.category === category);
    if (items.length) groups.push({ category, items });
  }
  const leftover = rest.filter(
    (item) => !CATEGORY_ORDER.includes((item.category ?? "") as (typeof CATEGORY_ORDER)[number]),
  );
  if (leftover.length) groups.push({ category: OTHER, items: leftover });
  return groups;
}
