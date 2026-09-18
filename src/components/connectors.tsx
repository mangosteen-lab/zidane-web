/**
 * Connectors on the account page: the catalog, and the form that fills one in.
 *
 * A catalog template is content, not code — two files shipped with the release and
 * reviewed like anything else. Adding one **copies** it: what comes out is an ordinary
 * connector row the account owns outright, indistinguishable afterwards from one written
 * by hand. It is never linked, so nothing upstream can rewrite a working integration.
 *
 * The form is drawn from the template's declared `inputs`, which is where most of a
 * shipped connector's value actually sits: the help text saying where to click to get a
 * token, and a pattern that catches the paste everybody gets wrong.
 */

import { type ReactNode, useEffect, useState } from "react";
import { api } from "../lib/api";
import {
  type ConnectorTemplate,
  type TemplateInput,
  groupTemplates,
  iconFor,
  initialValues,
  inputLabel,
  malformedInput,
  missingInputs,
} from "../lib/connectors";
import { DEFAULT_SCOPE, type Scope, toggleAgent } from "../lib/scope";
import { IconButton } from "./controls";
import { Icon } from "./icons";
import { ServiceMark, hasServiceMark } from "./serviceMarks";
import { Card, EmptyState, ErrorNotice, Field, Modal, PageHeader, SectionHeader, Spinner } from "./ui";

type PickableAgent = { agent_id: string; name: string; online?: boolean };

/**
 * One template, as a card you can click.
 *
 * A button rather than a div: it is one choice among several, so it wants a button's
 * keyboard behaviour, focus ring and Enter/Space handling without any of it being
 * reimplemented here.
 */
export function ConnectorCard({ template, onPick }: {
  template: ConnectorTemplate;
  onPick: (template: ConnectorTemplate) => void;
}) {
  const mark = hasServiceMark(template.template);
  return <button type="button" className="connector-card" onClick={() => onPick(template)}>
    {/* The real mark where there is one, so the row is found by silhouette rather than
        read; the generic set otherwise, so a new connector is never a blank square. */}
    <span
      className={`connector-card-icon${mark ? ` has-mark mark-${template.template}` : ""}`}
      aria-hidden="true"
    >
      {mark ? <ServiceMark template={template.template} /> : <Icon name={iconFor(template) as never} />}
    </span>
    <span className="connector-card-text">
      <span className="connector-card-name">{template.title}</span>
      <span className="connector-card-blurb">{template.description}</span>
    </span>
    <span className="connector-card-go" aria-hidden="true"><Icon name="chevron" /></span>
  </button>;
}

/** A muted section label. Deliberately light: it files the list, it does not divide it. */
export function ConnectorCategory({ label, children }: { label: string; children: ReactNode }) {
  return <section className="connector-group">
    {label && <h3 className="connector-group-label">{label}</h3>}
    <div className="connector-group-items">{children}</div>
  </section>;
}

/** Filter the catalog as you type. Client-side: the whole catalog is already here. */
export function ConnectorSearch({ value, onChange, count }: {
  value: string;
  onChange: (next: string) => void;
  count: number;
}) {
  return <div className="connector-search">
    <Icon name="search" aria-hidden="true" />
    <input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search connectors…"
      aria-label="Search connectors"
      autoComplete="off"
      spellCheck={false}
    />
    <span className="muted small nowrap" aria-live="polite">
      {value.trim() ? `${count} ${count === 1 ? "match" : "matches"}` : ""}
    </span>
  </div>;
}

/** The catalog, as a picker: search at the top, cards below, one scroller. */
export function ConnectorPicker({ onPick, onClose }: {
  onPick: (template: ConnectorTemplate) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<ConnectorTemplate[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [loaded, setLoaded] = useState(false);

  async function load() {
    try {
      setError(null);
      setItems((await api.get<{ items: ConnectorTemplate[] }>("/connector-catalog")).items);
    } catch (exception) {
      setError(exception);
    } finally {
      setLoaded(true);
    }
  }
  useEffect(() => { void load(); }, []);

  const groups = groupTemplates(items, query);
  const matches = groups.reduce((total, group) => total + group.items.length, 0);

  return <Modal
    title="Add a connector"
    description="Connect Zidane to the tools your agents work with. A connector is copied into your account — yours to edit, and never changed from outside."
    onClose={onClose}
    width="lg"
    bodyClassName="connector-picker"
  >
    <ErrorNotice error={error} retry={load} title="Unable to load the catalog." />
    {loaded && items.length > 0 && <ConnectorSearch value={query} onChange={setQuery} count={matches} />}
    <div className="connector-scroll">
      {!loaded ? <Spinner label="Loading connectors…" />
        : items.length === 0
          ? <EmptyState icon="key" title="No connectors available" blurb="This build ships no connector templates." compact />
          : groups.length === 0
            ? <EmptyState icon="search" title="No matches" blurb={<>Nothing matches “{query.trim()}”.</>} compact />
            : groups.map((group) => <ConnectorCategory key={group.category || "results"} label={group.category}>
              {group.items.map((template) => <ConnectorCard key={template.template} template={template} onPick={onPick} />)}
            </ConnectorCategory>)}
    </div>
  </Modal>;
}

/** Kept for callers that still use the old name. */
export const ConnectorCatalog = ConnectorPicker;

/** One field of the setup form, drawn from what the template declared. */
function TemplateField({ input, value, onChange }: {
  input: TemplateInput;
  value: string;
  onChange: (next: string) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const control = <input
    type={input.secret && !revealed ? "password" : "text"}
    value={value}
    onChange={(event) => onChange(event.target.value)}
    placeholder={input.example ?? ""}
    autoComplete={input.secret ? "new-password" : "off"}
    spellCheck={false}
  />;
  return <Field
    label={inputLabel(input) + (input.required ? "" : " (optional)")}
    help={input.help}
  >
    {input.secret
      ? <div className="value-row">
        {control}
        <IconButton
          icon="eye"
          label={revealed ? "Hide value" : "Show value"}
          onClick={() => setRevealed((current) => !current)}
        />
      </div>
      : control}
  </Field>;
}

/**
 * Fill in a template and add it to the account.
 *
 * Everything the template requires is checked before the call is made, and checked
 * against the shape it declared — a mistyped site URL otherwise surfaces much later as
 * a health check failing for a reason nobody can read.
 */
export function ConnectorFromTemplate({ template, agents, done, cancel }: {
  template: ConnectorTemplate;
  agents: PickableAgent[];
  done: (name: string) => void;
  cancel: () => void;
}) {
  const [name, setName] = useState(template.template);
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(template.inputs));
  const [expiresAt, setExpiresAt] = useState("");
  const [scope, setScope] = useState<Scope>(DEFAULT_SCOPE);
  const [showSkill, setShowSkill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function save() {
    setError(null);
    const absent = missingInputs(template.inputs, values);
    if (absent.length) {
      setError(new Error(`${absent.map(inputLabel).join(", ")} ${absent.length === 1 ? "is" : "are"} required.`));
      return;
    }
    const malformed = malformedInput(template.inputs, values);
    if (malformed) {
      setError(new Error(`${inputLabel(malformed)} is not in the expected form.${malformed.help ? ` ${malformed.help}` : ""}`));
      return;
    }
    setBusy(true);
    try {
      await api.post("/connectors/from-template", {
        template: template.template,
        name: name.trim() || template.template,
        values: Object.fromEntries(
          template.inputs.map((input) => [input.key, (values[input.key] ?? input.default ?? "").trim()]),
        ),
        ...(expiresAt ? { expires_at: new Date(expiresAt).toISOString() } : {}),
        ...scope,
      });
      done(name.trim() || template.template);
    } catch (exception) {
      setError(exception);
    } finally {
      setBusy(false);
    }
  }

  return <section className="page">
    <PageHeader
      title={<span className="connector-heading">
        {hasServiceMark(template.template) && <span className={`connector-heading-mark mark-${template.template}`}>
          <ServiceMark template={template.template} />
        </span>}
        Add {template.title}
      </span>}
      back={{ label: "Resources", onClick: cancel }}
      description={template.description}
      actions={<>
        <button className="btn-secondary" onClick={cancel}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Adding…" : "Add connector"}</button>
      </>}
    />
    <ErrorNotice error={error} />

    <Card>
      <Field label="Name" help={<>Letters, digits, <code>_</code>, <code>.</code> and <code>-</code>. This is the folder name on an agent, and what <code>$name</code> invokes.</>}>
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder={template.template} />
      </Field>
      <Field
        label="Agent visibility"
        help="Only a visible connector syncs to an agent. Revoking visibility takes it off that agent's disk on the next sync."
      >
        <select value={scope.visibility} onChange={(event) => setScope({ ...scope, visibility: event.target.value as Scope["visibility"] })}>
          <option value="all">All agents in this account</option>
          <option value="selected">Only the agents I choose</option>
          <option value="none">No agents</option>
        </select>
        {scope.visibility === "selected" && <div className="selection-list">
          {agents.map((item) => <label key={item.agent_id} className="selection-row">
            <input type="checkbox" checked={scope.agent_ids.includes(item.agent_id)} onChange={() => setScope(toggleAgent(scope, item.agent_id))} />
            <span><b>{item.name}</b><small>{item.online ? "online" : "offline"}</small></span>
          </label>)}
          {!agents.length && <div className="empty small">Register an agent before choosing one.</div>}
        </div>}
      </Field>
    </Card>

    <Card>
      <SectionHeader
        title="Credentials"
        description="A secret value is stored encrypted, never shown again, and reaches an agent only over its own channel."
      />
      {template.inputs.map((input) => <TemplateField
        key={input.key}
        input={input}
        value={values[input.key] ?? ""}
        onChange={(next) => setValues((current) => ({ ...current, [input.key]: next }))}
      />)}
      {template.asks_expiry && <Field
        label="Token expiry (optional)"
        help="If this credential expires, put the date here and the agent will warn before it lapses. Nothing else can know it."
      >
        <input type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
      </Field>}
    </Card>

    {template.requires?.install && <Card>
      <SectionHeader title="Requirements" description={template.requires.install} />
    </Card>}

    {template.content && <Card>
      <SectionHeader
        title="What the agent will be told"
        description="The instructions that come with this connector. Read them before you trust it — this is what an agent follows."
        actions={<button className="btn-secondary btn-sm" onClick={() => setShowSkill((current) => !current)}>
          {showSkill ? "Hide" : "Show"}
        </button>}
      />
      {showSkill && <pre className="code-block">{template.content}</pre>}
    </Card>}
  </section>;
}
