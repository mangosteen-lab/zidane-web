import { ReactNode, useState } from "react";
import { Markdown } from "../lib/markdown";
import { Icon } from "./icons";
import { SectionHeader } from "./ui";

/**
 * Reading a resource, rather than editing it.
 *
 * The account and an agent hold the same three kinds — a `SKILL.md`, a config map, an
 * article — and until now the only way to look at one was to open the form that changes
 * it, which is a poor place to read from and a bad place to be by accident. These are
 * the read-only halves, shell-free: the account renders them on a page of their own and
 * an agent inside its resources card, and both put the same Edit button above them.
 */

/** A `key: value` line from a skill's frontmatter, for the facts table above the body. */
export type Frontmatter = { fields: [string, string][]; body: string };

/**
 * Split a skill's frontmatter from what it says.
 *
 * Deliberately shallow — `name:`, `description:` and `id:`, plus one level inside a
 * `metadata:` mapping, which is where a skill files what it records about itself. The
 * nested entries are listed as themselves and the empty parent is dropped, because a
 * row reading "metadata —" tells nobody anything while hiding the two lines that do.
 * Anything deeper stays in the raw view, one button away, exactly as it is stored.
 */
export function splitFrontmatter(content: string): Frontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  if (!match) return { fields: [], body: content };
  const fields: [string, string][] = [];
  const unquote = (value: string) => value.replace(/^["']|["']$/g, "");
  let nesting = false;
  for (const line of match[1].split(/\r?\n/)) {
    const nested = /^\s+([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (nesting && nested) {
      fields.push([nested[1], unquote(nested[2])]);
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    nesting = !pair[2].trim();
    // A key with nothing after it opens a mapping; it is a heading, not a value.
    if (!nesting) fields.push([pair[1], unquote(pair[2])]);
  }
  return { fields, body: content.slice(match[0].length) };
}

/**
 * The category a skill declares, or "" for one that declares none.
 *
 * The file is the only place a category lives, so the editor reads it back out of what
 * is being typed rather than keeping a field beside it that could disagree.
 */
export function categoryOf(content: string): string {
  const found = splitFrontmatter(content).fields.find(([key]) => key === "category");
  return (found?.[1] ?? "").trim().slice(0, 120);
}

/** A label and a value, in the read-only lists below. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="detail-field">
    <small>{label}</small>
    <div className="detail-value">{children}</div>
  </div>;
}

/**
 * A skill as it reads.
 *
 * Markdown by default, because that is what the model is given and what a person came
 * to check; the raw file is a click away for anyone who needs to see the frontmatter as
 * it is written, or to copy it.
 */
export function SkillView({ content }: { content: string }) {
  const [raw, setRaw] = useState(false);
  const { fields, body } = splitFrontmatter(content);
  return <div className="stack">
    <SectionHeader
      title="SKILL.md"
      level={3}
      description={raw ? "The file exactly as it is stored." : "The instructions as an agent reads them."}
      actions={<button className="btn-secondary btn-sm" onClick={() => setRaw(!raw)}>
        <Icon name={raw ? "eye" : "book"} /> {raw ? "Rendered" : "Raw file"}
      </button>}
    />
    {raw
      ? <div className="code-block"><pre><code>{content}</code></pre></div>
      : <>
        {fields.length > 0 && <div className="detail-grid detail-grid-top">
          {fields.map(([key, value]) => <Fact key={key} label={key}>
            {/* Wrapped, not clipped: a description is the field most worth reading in
                full, and it is the one most likely to be long. */}
            <span className={key === "id" ? "mono" : undefined}>{value || "—"}</span>
          </Fact>)}
        </div>}
        <div className="markdown-preview"><Markdown text={body} /></div>
      </>}
  </div>;
}

/**
 * One config map's values. A secret is a name and whether anything is behind it.
 *
 * Both sides are optional and default to nothing: this renders a payload from two
 * different services, and a missing field should read as "no values" rather than take
 * the page down with it.
 */
export function ConfigView({ values, secrets }: {
  values?: Record<string, string>;
  /** `set` is "a value is stored" on the account, "resolved from the environment" on an agent. */
  secrets?: { key: string; set: boolean }[];
}) {
  const keys = Object.keys(values ?? {}).sort();
  return <div className="stack">
    <SectionHeader title="Values" level={3} description="Stored and applied as they are." />
    {keys.length ? <div className="table-wrap"><table className="data-table entry-table">
      <thead><tr><th>Key</th><th>Value</th></tr></thead>
      <tbody>{keys.map((key) => <tr key={key}>
        <td className="mono nowrap key-column">{key}</td>
        <td className="value-column"><pre className="value-readonly">{values![key]}</pre></td>
      </tr>)}</tbody>
    </table></div> : <p className="muted small">No values.</p>}

    <SectionHeader
      title="Secret values"
      level={3}
      description="Names only — a stored value is never returned to the browser."
    />
    {secrets?.length ? <div className="chip-list">{secrets.map((secret) => <span
      className="chip"
      key={secret.key}
      title={secret.set ? "A value is stored" : "Declared, no value set"}
    ><Icon name={secret.set ? "lock" : "minus"} />{secret.key}</span>)}</div>
      : <p className="muted small">None declared.</p>}
  </div>;
}

/** An article as an agent finds it: what it is about, then what it says. */
export function ArticleView({ description, tags, assets, content }: {
  description?: string; tags?: string[]; assets?: string[]; content: string;
}) {
  return <div className="stack">
    {description && <p className="page-description">{description}</p>}
    {Boolean(tags?.length) && <div className="chip-list">{tags!.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div>}
    <div className="markdown-preview"><Markdown text={content} /></div>
    {Boolean(assets?.length) && <>
      <SectionHeader title="Images" level={3} description="Stored beside the article and referenced by name." />
      <div className="chip-list">{assets!.map((asset) => <span className="chip" key={asset}>{asset}</span>)}</div>
    </>}
  </div>;
}
