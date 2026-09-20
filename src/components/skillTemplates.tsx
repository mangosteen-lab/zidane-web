/**
 * Starting a skill from a template.
 *
 * A template here is a seed, not a link: it generates a `SKILL.md` and hands it to the
 * ordinary skill editor, which still owns validation, visibility and the save. So what
 * comes out is an account skill like any other, editable before it is ever written and
 * never touched from here again — and nothing new talks to the API.
 *
 * Visibility is deliberately not asked for on this screen. The editor asks for it one
 * step later, next to the content it applies to, and asking twice would be asking
 * somebody to decide it before they have seen what they are sharing.
 */

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Connector } from "../lib/connectors";
import {
  type RepoRef,
  buildKnowledgeSkill,
  parseRepo,
  slugify,
  suggestDescription,
  suggestName,
  withUniqueDirs,
} from "../lib/knowledgeRepo";
import { IconButton } from "./controls";
import { Icon, type IconName } from "./icons";
import { Banner, Card, ErrorNotice, Field, Modal, PageHeader } from "./ui";

/** What the picker offers. `blank` is the editor as it has always been. */
export type SkillTemplate = "blank" | "knowledge-repo";

const TEMPLATES: Array<{ id: SkillTemplate; icon: IconName; title: string; blurb: string }> = [
  {
    id: "blank",
    icon: "edit",
    title: "Blank skill",
    blurb: "Start from an empty SKILL.md and write the instructions yourself.",
  },
  {
    id: "knowledge-repo",
    icon: "book",
    title: "External knowledge repository",
    blurb: "Point an agent at notes you keep in GitHub or GitLab. Caches them on the agent and searches them with ripgrep.",
  },
];

/**
 * Which kind of skill to start.
 *
 * Blank leads and is focused, so `New skill → Enter` still reaches the empty editor for
 * anybody who already knows what they are writing; the templates are beside it rather
 * than behind a menu, which is the only way anybody finds out they exist.
 */
export function SkillTemplatePicker({ onPick, onClose }: {
  onPick: (template: SkillTemplate) => void;
  onClose: () => void;
}) {
  return <Modal
    title="New skill"
    description="Write one from scratch, or start from a template that fills in the parts that are easy to get wrong."
    onClose={onClose}
    width="md"
    bodyClassName="connector-picker"
  >
    <div className="connector-group-items">
      {TEMPLATES.map((template, index) => <button
        key={template.id}
        type="button"
        className="connector-card"
        autoFocus={index === 0}
        onClick={() => onPick(template.id)}
      >
        <span className="connector-card-icon" aria-hidden="true"><Icon name={template.icon} /></span>
        <span className="connector-card-text">
          <span className="connector-card-name">{template.title}</span>
          <span className="connector-card-blurb">{template.blurb}</span>
        </span>
        <span className="connector-card-go" aria-hidden="true"><Icon name="chevron" /></span>
      </button>)}
    </div>
  </Modal>;
}

type Row = { key: number; url: string };

/** The connector that supplies a token for each kind of host. */
const CONNECTOR_FOR: Record<string, { template: string; label: string }> = {
  github: { template: "github", label: "GitHub" },
  gitlab: { template: "gitlab", label: "GitLab" },
  other: { template: "git-ssh", label: "Git over SSH" },
};

/**
 * The external-knowledge-repository template.
 *
 * Most of what this screen is for is the two checks at the bottom: that a pasted URL is
 * a repository at all, and that a private one has a connector behind it. Both fail
 * otherwise on the agent, hours later, as a clone error in a conversation about
 * something else.
 */
export function KnowledgeRepoForm({ done, cancel }: {
  done: (seed: { name: string; content: string }) => void;
  cancel: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([{ key: 0, url: "" }]);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [descriptionTouched, setDescriptionTouched] = useState(false);
  const [access, setAccess] = useState<"public" | "private">("private");
  const [history, setHistory] = useState<"shallow" | "full">("shallow");
  const [connectors, setConnectors] = useState<Connector[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  // Duplicates are dropped rather than reported: pasting the same repository twice is a
  // slip, not a decision, and the row still shows what it resolved to.
  const seen = new Set<string>();
  const repos: RepoRef[] = [];
  for (const row of rows) {
    const parsed = parseRepo(row.url);
    if (!parsed || seen.has(parsed.path)) continue;
    seen.add(parsed.path);
    repos.push(parsed);
  }
  const resolved = withUniqueDirs(repos);
  const paths = resolved.map((repo) => repo.path).join(",");

  useEffect(() => {
    if (!nameTouched) setName(suggestName(resolved));
    if (!descriptionTouched) setDescription(suggestDescription(resolved));
    // Only when the set of repositories actually changes — otherwise typing in the name
    // field would re-derive the name from under the person typing it.
  }, [paths, nameTouched, descriptionTouched]);

  useEffect(() => {
    if (access !== "private" || connectors) return;
    void (async () => {
      try {
        setConnectors((await api.get<{ items: Connector[] }>("/connectors")).items ?? []);
      } catch {
        // A connector check that cannot run is not worth an error on this screen: the
        // skill is still correct, and the clone failure it would have warned about is
        // reported by the agent anyway.
        setConnectors([]);
      }
    })();
  }, [access, connectors]);

  const held = new Set((connectors ?? []).map((item) => item.source?.template).filter(Boolean));
  const missing = access === "private" && connectors
    ? [...new Set(resolved.map((repo) => CONNECTOR_FOR[repo.provider].template))]
      .filter((template) => !held.has(template))
      .map((template) => Object.values(CONNECTOR_FOR).find((item) => item.template === template)?.label ?? template)
    : [];

  function rowError(row: Row): string | null {
    if (!row.url.trim()) return null;
    if (!parseRepo(row.url)) return "That is not a repository URL. Paste the page, the clone URL, or the git@ form.";
    return null;
  }

  const slug = slugify(name);
  const nameError = name && slug !== name
    ? <>A skill name is lower case and hyphenated — <button className="btn-link" type="button" onClick={() => { setNameTouched(true); setName(slug); }}>use <code>{slug}</code></button>.</>
    : null;
  const ready = resolved.length > 0
    && !rows.some((row) => rowError(row))
    && Boolean(slug) && !nameError
    && Boolean(description.trim());

  function update(key: number, url: string) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, url } : row)));
  }

  function generate() {
    try {
      setError(null);
      done({
        name: slug,
        content: buildKnowledgeSkill({ name: slug, description: description.trim(), repos: resolved, access, history }),
      });
    } catch (exception) {
      setError(exception);
    }
  }

  return <section className="page">
    <PageHeader
      title="External knowledge repository"
      back={{ label: "Resources", onClick: cancel }}
      description={<>Notes you keep in git, cached on the agent and searched with <code>ripgrep</code>. This writes the <code>SKILL.md</code>; you can edit it before it is saved.</>}
      actions={<>
        <button className="btn-secondary" onClick={cancel}>Cancel</button>
        <button className="btn-primary" onClick={generate} disabled={!ready}>Generate skill</button>
      </>}
    />
    <ErrorNotice error={error} />

    <Card>
      <Field
        label="Repositories"
        help="Paste the repository page, the clone URL, or the git@ form — all three work. Several repositories share one cache and one search."
      >
        <div className="stack">
          {rows.map((row, index) => {
            const failure = rowError(row);
            const repo = parseRepo(row.url);
            const dir = resolved.find((item) => item.path === repo?.path)?.dir;
            return <div key={row.key} className="stack">
              <div className="value-row">
                <input
                  autoFocus={index === 0}
                  value={row.url}
                  onChange={(event) => update(row.key, event.target.value)}
                  placeholder="https://github.com/you/notes"
                  spellCheck={false}
                  autoComplete="off"
                  aria-label={`Repository ${index + 1}`}
                />
                <IconButton
                  icon="trash"
                  label={`Remove repository ${index + 1}`}
                  disabled={rows.length === 1}
                  onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                />
              </div>
              {failure
                ? <p className="field-error">{failure}</p>
                : repo && <p className="field-help">
                  <code>{repo.path}</code> → cached as <code>{dir ?? repo.dir}</code>
                  {dir && dir !== repo.dir && " — renamed, because another repository ends in the same word"}
                </p>}
            </div>;
          })}
        </div>
      </Field>
      <button
        className="btn-secondary btn-sm"
        onClick={() => setRows((current) => [...current, { key: Math.max(0, ...current.map((row) => row.key)) + 1, url: "" }])}
      >
        <Icon name="plus" /> Add repository
      </button>
    </Card>

    <Card>
      <div className="form-grid">
        <Field label="Skill name" help="Lower-case and hyphenated, like a directory name." error={nameError}>
          <input
            value={name}
            onChange={(event) => { setNameTouched(true); setName(event.target.value); }}
            placeholder="my-notes"
          />
        </Field>
        <Field
          label="Access"
          help="Private repositories are cloned with the token from a connector. Public ones need no credentials."
        >
          <select value={access} onChange={(event) => setAccess(event.target.value as "public" | "private")}>
            <option value="private">Private — needs a connector</option>
            <option value="public">Public</option>
          </select>
        </Field>
      </div>

      <Field
        label="Description"
        help="This is what the agent matches a task against, so it decides whether the skill is ever used. Say what is in these repositories and when to search them — not that they exist."
      >
        <textarea
          rows={3}
          value={description}
          onChange={(event) => { setDescriptionTouched(true); setDescription(event.target.value); }}
        />
      </Field>

      <Field
        label="History"
        help="Shallow is enough to search and much faster to clone. Full history is what answers “when did I change my mind about this”, at the cost of every commit ever made."
      >
        <select value={history} onChange={(event) => setHistory(event.target.value as "shallow" | "full")}>
          <option value="shallow">Latest commit only</option>
          <option value="full">Full history</option>
        </select>
      </Field>

      {missing.length > 0 && <Banner tone="warn">
        These are private repositories, but no <b>{missing.join(" or ")}</b> connector is set up — the agent will have no token and the clone will fail.
        Add one from <b>Resources → Connectors</b> before the agent uses this skill. The skill itself is still correct to create now.
      </Banner>}
    </Card>
  </section>;
}
