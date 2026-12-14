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
import { plural } from "../lib/format";
import {
  type AgentConnector,
  type ConnectorTemplate,
  type TemplateInput,
  connectorState,
  groupTemplates,
  iconFor,
  initialValues,
  inputLabel,
  malformedInput,
  missingInputs,
} from "../lib/connectors";
import { DEFAULT_SCOPE, type Scope, toggleAgent } from "../lib/scope";
import { SYNC_HELP, syncFromAccount } from "./agentStorage";
import { IconButton } from "./controls";
import { Icon } from "./icons";
import { ServiceMark, hasServiceMark, markKey } from "./serviceMarks";
import { useToast } from "./toast";
import { Card, EmptyState, ErrorNotice, Field, Modal, PageHeader, SectionHeader, SkeletonList, Spinner, StatusText } from "./ui";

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
      className={`connector-card-icon${mark ? ` has-mark mark-${markKey(template.template)}` : ""}`}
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
  /**
   * A value with newlines needs a textarea, and a private key is the reason: an
   * `<input>` drops the line breaks out of a paste silently, so what is stored is a
   * single line that no longer parses as a key — and the failure surfaces much later,
   * as a health check nobody can read.
   *
   * A textarea has no `type="password"`, so a multiline secret is masked with the
   * `masked` class and revealed by the same toggle a single-line one gets — see
   * `styles.css` for what that costs on a browser that does not implement it.
   */
  const control = input.multiline
    ? <textarea
      className={input.secret && !revealed ? "masked" : ""}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={input.example ?? ""}
      rows={input.secret ? 6 : 3}
      spellCheck={false}
    />
    : <input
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
  // A template whose value names carry `{NAME}` is meant to be added once per target,
  // so the name separates the copies rather than labelling one. It starts empty for
  // those: defaulting it to the template's own slug is a default nobody wants — the
  // first one would be called `git-ssh` and its values `GIT_GIT_SSH_HOST`, and the
  // second would collide on the name and have to be renamed anyway.
  const perHost = template.inputs.some((input) => input.key.includes("{NAME}"));
  const [name, setName] = useState(perHost ? "" : template.template);
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(template.inputs));
  const [expiresAt, setExpiresAt] = useState("");
  const [scope, setScope] = useState<Scope>(DEFAULT_SCOPE);
  const [showSkill, setShowSkill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function save() {
    setError(null);
    const chosen = name.trim();
    if (!chosen) {
      setError(new Error(perHost
        ? "Give this connector a name — it is what separates this one from another on a different host, and its values are named from it."
        : "Name is required."));
      return;
    }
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
        name: chosen,
        values: Object.fromEntries(
          template.inputs.map((input) => [input.key, (values[input.key] ?? input.default ?? "").trim()]),
        ),
        ...(expiresAt ? { expires_at: new Date(expiresAt).toISOString() } : {}),
        ...scope,
      });
      done(chosen);
    } catch (exception) {
      setError(exception);
    } finally {
      setBusy(false);
    }
  }

  return <section className="page">
    <PageHeader
      title={<span className="connector-heading">
        {hasServiceMark(template.template) && <span className={`connector-heading-mark mark-${markKey(template.template)}`}>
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
      <Field
        label="Name"
        help={perHost
          ? <>This one can be added once per host, and the name separates them — call it after the host, such as <code>labs</code>. Its values are named from it (<code>GIT_LABS_HOST</code>), so two never collide.</>
          : <>Letters, digits, <code>_</code>, <code>.</code> and <code>-</code>. This is the folder name on an agent, and what <code>$name</code> invokes.</>}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={perHost ? "labs" : template.template}
          autoFocus={perHost}
        />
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

/**
 * An agent's connectors: what it holds, and whether each credential still works.
 *
 * The account says what a connector *is*; only the agent holding the credential can say
 * whether it works, so this is the one screen where a health check has an answer. The
 * agent checks on its own timer and reports a transition as an event card in chat —
 * running one here is for when somebody wants to know now.
 *
 * Two buttons, because they are two different things and conflating them is what made
 * this screen look broken. **Refresh** re-reads what is already on the agent's disk.
 * **Sync from account** is the only thing that puts an account connector there — the
 * same request the Resources tab makes, offered here as well because this is the tab
 * somebody is looking at when they wonder where their new connector went. Without it
 * the alternative was the agent's own six-hourly timer.
 */
export function AgentConnectors({ agent, available, syncNote }: {
  agent: { agent_id: string; online?: boolean };
  available: boolean;
  syncNote?: ReactNode;
}) {
  const [items, setItems] = useState<AgentConnector[]>([]);
  const [checking, setChecking] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();

  async function load() {
    if (!available) { setLoaded(true); return; }
    try {
      setError(null);
      setItems((await api.get<{ items: AgentConnector[] }>(`/agents/${agent.agent_id}/connectors`)).items);
    } catch (exception) {
      setError(exception);
    } finally {
      setLoaded(true);
    }
  }
  useEffect(() => { void load(); }, [agent.agent_id, available]);

  /** Ask the account for what this agent may see, then show what arrived. */
  async function sync() {
    setSyncing(true);
    setError(null);
    try {
      toast(await syncFromAccount(agent.agent_id));
      await load();
    } catch (exception) {
      setError(exception);
    } finally {
      setSyncing(false);
    }
  }

  async function verify(name: string) {
    setChecking(name);
    setError(null);
    try {
      const checked = await api.post<AgentConnector>(`/agents/${agent.agent_id}/connectors/${name}/verify`);
      setItems((current) => current.map((item) => (item.connector_id === name ? checked : item)));
    } catch (exception) {
      setError(exception);
    } finally {
      setChecking("");
    }
  }

  if (!available) {
    return <Card><EmptyState
      icon="key"
      title={agent.online ? "This agent is too old for connectors" : "Agent offline"}
      blurb={agent.online
        ? "Connectors need storage version 7. Upgrade the agent and reconnect it."
        : "A connector lives on the agent, so its credentials and health checks can only be read while it is connected."}
      compact
    /></Card>;
  }

  return <Card>
    <SectionHeader
      title="Connectors"
      description={<>External services and credentials available to this agent. {syncNote}</>}
      actions={<>
        <button
          className="btn-primary btn-sm"
          onClick={() => void sync()}
          disabled={syncing || Boolean(checking)}
          title={SYNC_HELP}
        >{syncing ? <Spinner /> : <Icon name="download" />} Sync from account</button>
        <IconButton
          icon="refresh"
          label="Refresh"
          title="Re-read what this agent already holds, without asking the account for anything"
          onClick={() => void load()}
          disabled={syncing}
        />
      </>}
    />
    <ErrorNotice error={error} retry={load} title="Unable to read this agent's connectors." />
    {!loaded ? <SkeletonList rows={3} />
      : items.length === 0
        ? <EmptyState
          icon="key"
          title="No connectors yet"
          blurb="Add one to the account and make it visible to this agent; it arrives on the next sync."
          compact
        />
        : <>
          <ConnectorSummary items={items} />
          <ul className="connector-list">
            {items.map((item) => <ConnectorRow
              key={item.connector_id}
              item={item}
              checking={checking === item.connector_id}
              disabled={Boolean(checking)}
              onCheck={() => void verify(item.connector_id)}
            />)}
          </ul>
        </>}
  </Card>;
}

/** What the list adds up to, so a long one does not have to be counted by eye. */
function ConnectorSummary({ items }: { items: AgentConnector[] }) {
  const states = items.map((item) => connectorState(item));
  const ready = states.filter((state) => state.tone === "ok").length;
  const trouble = states.filter((state) => state.tone === "danger" || state.tone === "warn").length;
  return <p className="connector-summary">
    <span>{plural(items.length, "connector")}</span>
    {ready > 0 && <><span aria-hidden="true">·</span><span className="tone-ok">{ready} ready</span></>}
    {trouble > 0 && <><span aria-hidden="true">·</span><span className="tone-warn">{trouble} needing attention</span></>}
  </p>;
}

/**
 * One connector, as a row rather than a table cell.
 *
 * The table it replaced put the check, the expiry and the action in columns past the
 * right edge, so the three things a person opens this page to see were the three behind
 * a horizontal scrollbar. A grid wraps instead: nothing here is wide enough to need
 * scrolling sideways, and below 720px the columns stack.
 */
function ConnectorRow({ item, checking, disabled, onCheck }: {
  item: AgentConnector; checking: boolean; disabled: boolean; onCheck: () => void;
}) {
  const state = connectorState(item);
  const shown = item.secret_values.slice(0, 2);
  const rest = item.secret_values.slice(2);
  return <li className="connector-row">
    <div className="connector-row-main">
      {hasServiceMark(item.name) && <span className={`connector-row-mark mark-${markKey(item.name)}`} aria-hidden="true">
        <ServiceMark template={item.name} />
      </span>}
      <span className="connector-row-text">
        <b>{item.title || item.name}</b>
        {item.description && <small className="muted ellipsis" title={item.description}>{item.description}</small>}
      </span>
    </div>

    <div className="connector-row-creds">
      {item.secret_values.length
        ? <>
          {shown.map((value) => <span
            className="chip ellipsis"
            key={value.key}
            title={`${value.key} — ${value.resolved ? "a value is set on this agent" : "declared, but nothing resolves it here"}`}
          ><Icon name={value.resolved ? "lock" : "minus"} />{value.key}</span>)}
          {rest.length > 0 && <span className="chip" title={rest.map((value) => value.key).join(", ")}>+{rest.length}</span>}
        </>
        : <span className="muted small">No credentials</span>}
    </div>

    {/* The detail is already redacted on the agent — see `redact` in connectors.mjs. */}
    <div className="connector-row-state">
      <StatusText tone={state.tone} label={state.label} title={state.detail} />
    </div>

    <div className="connector-row-action">
      <button
        className="btn-secondary btn-sm"
        onClick={onCheck}
        disabled={disabled || !item.verify}
        title={item.verify ? "Ask the agent to check this credential now" : "This connector declares no health check"}
      >{checking ? <Spinner /> : "Check"}</button>
    </div>
  </li>;
}
