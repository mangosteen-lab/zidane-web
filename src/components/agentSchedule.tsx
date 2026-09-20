import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { Icon } from "./icons";
import { MenuItem, OverflowMenu } from "./controls";
import { useToast } from "./toast";
import {
  EmptyState, ErrorNotice, Field, Outcome, SearchField, SectionHeader, StatusBadge, useConfirm,
} from "./ui";
import { exactTime, formatElapsed, formatStamp, plural } from "../lib/format";
import { describeCron, filterSkills, fromLocalInput, relativeTime, toLocalInput } from "../lib/cron";

export type AgentTarget = { agent_id: string; name: string; online: boolean; capabilities?: Record<string, unknown> };
/** What a caller showing several agents at once needs to know without reading the list. */
export type ScheduleSummary = { total: number; enabled: number; running: number; failing: number };
type Run = { started_at: number; finished_at: number; duration_ms: number; status: string; output?: string; error?: string };
type CronTask = {
  id: string; name: string; description: string; schedule: string; skills: string[];
  starts_at: number | null; ends_at: number | null; enabled: boolean;
  next_run_at: number | null; last_success: Run | null; last_failure: Run | null;
  // The conversation the newest run left on disk, which is also the id of the thread
  // that resumes it. Absent on an agent too old to keep one.
  last_session_id?: string | null;
  // What the agent's cron lane is doing with this task at the moment it answered.
  running?: boolean; waiting?: boolean;
};
type Progress = { task_id: string; running: boolean; waiting: boolean; started_at: number | null; output: string; steps: { at: number; tool: string }[] };
type Draft = { name: string; description: string; schedule: string; skills: string[]; starts_at: string; ends_at: string; enabled: boolean };

const BLANK: Draft = { name: "", description: "", schedule: "0 2 * * *", skills: [], starts_at: "", ends_at: "", enabled: true };

const SCHEDULE_HELP = `Standard five-field cron, evaluated in UTC: minute hour day-of-month month day-of-week.
Examples — "0 2 * * *" every day at 02:00, "*/15 9-17 * * mon-fri" every 15 minutes during weekday office hours, "0 0 1 * *" the first of each month.
A run that is missed while the agent is offline is not made up: the schedule resumes at its next firing.
The expression is always UTC; the reading beside it is the same time in your chosen timezone, at today's offset — a zone that observes daylight saving reads an hour differently for part of the year.`;

/**
 * Scheduled tasks arrived with agent storage version 4; an older agent has no crontab
 * routes to relay to. Exported so a caller listing every agent can say why a panel is
 * empty without mounting one per agent first.
 */
export function scheduleSupported(agent: AgentTarget) {
  return Number((agent.capabilities?.agent_storage as { version?: number } | undefined)?.version ?? 0) >= 4;
}

/** A task as the write routes want it, so pausing does not have to reopen the form. */
function taskBody(task: CronTask) {
  return {
    name: task.name, description: task.description, schedule: task.schedule,
    skills: task.skills, starts_at: task.starts_at, ends_at: task.ends_at, enabled: task.enabled,
  };
}

/** The schedule in words, or a plain admission that it cannot be read. */
function readSchedule(expression: string) {
  const description = describeCron(expression);
  return description.ok ? description.text : "Unreadable schedule";
}

/**
 * A live tail of a task that is running now.
 *
 * A scheduled run is silent — it reaches no chat surface — and records itself only in
 * history, which lands when it is already over. This is the only way to see it working.
 */
function LiveOutput({ agentId, task }: { agentId: string; task: CronTask }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const tail = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    let cancelled = false;
    let busy = false;
    let seen = "";
    const poll = () => {
      if (busy) return;
      busy = true;
      return api.get<Progress>(`/agents/${agentId}/crontab/${task.id}/progress`)
        .then((result) => {
          if (cancelled) return;
          // Output arrives in dribs; a tail that has not moved should not re-render.
          const fresh = JSON.stringify(result);
          if (fresh !== seen) { seen = fresh; setProgress(result); }
        })
        .catch(() => undefined)
        .finally(() => { busy = false; });
    };
    void poll();
    const timer = setInterval(() => { if (!document.hidden) void poll(); }, 1_500);
    const wake = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", wake);
    return () => { cancelled = true; clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, [agentId, task.id]);
  // Follow the output the way a log viewer does.
  useEffect(() => { if (tail.current) tail.current.scrollTop = tail.current.scrollHeight; }, [progress?.output]);

  const steps = progress?.steps ?? [];
  return <div className="live-output">
    <div className="spread">
      <span className="muted small">
        {task.waiting ? "Waiting for a slot in the agent's cron lane." : "Running now"}
        {progress?.started_at ? ` · started ${formatStamp(progress.started_at)}` : ""}
      </span>
      {steps.length > 0 && <span className="muted small">{plural(steps.length, "tool call")} · last {steps[steps.length - 1].tool}</span>}
    </div>
    {progress?.output
      ? <pre className="run-output" ref={tail}>{progress.output}</pre>
      : <div className="empty small">{task.waiting ? "Nothing yet — it has not started." : "Working. Nothing written back yet."}</div>}
  </div>;
}

/**
 * The two recorded runs, on one line each.
 *
 * Only the newest success and the newest failure are ever kept, so this is the whole
 * history: a glyph carrying the outcome, when it happened, and how long it took. The
 * output is a page of machine text and stays folded until it is asked for.
 */
function RunStrip({ task, trailing }: { task: CronTask; trailing?: ReactNode }) {
  const [open, setOpen] = useState<"success" | "failure" | null>(null);
  const shown = open === "success" ? task.last_success : open === "failure" ? task.last_failure : null;
  const detail = shown ? shown.error || shown.output || "" : "";
  const toggle = (which: "success" | "failure") => setOpen(open === which ? null : which);
  // Opened output claims the whole row; the actions wrap under it rather than being
  // squeezed beside a page of machine text.
  return <div className={`run-strip${detail ? " open" : ""}`}>
    <div className="run-lines">
      <RunLine kind="success" run={task.last_success} open={open === "success"} onToggle={() => toggle("success")} />
      <RunLine kind="failure" run={task.last_failure} open={open === "failure"} onToggle={() => toggle("failure")} />
      {trailing}
    </div>
    {detail && <pre className="run-output">{detail}</pre>}
  </div>;
}

function RunLine({ kind, run, open, onToggle }: {
  kind: "success" | "failure"; run: Run | null; open: boolean; onToggle: () => void;
}) {
  const success = kind === "success";
  if (!run) {
    // A task that has never failed is the good case; it should not read like missing data.
    return <div className="run-line none">
      <Outcome state="none"><span className="muted small">{success ? "No successful run yet" : "No failures"}</span></Outcome>
    </div>;
  }
  const detail = run.error || run.output || "";
  return <div className={`run-line ${success ? "ok" : "bad"}`}>
    <Outcome state={success ? "ok" : "bad"}>
      <span className="run-label">{success ? "Last success" : "Last failure"}</span>
    </Outcome>
    <span className="muted small" title={exactTime(run.finished_at)}>
      {formatStamp(run.finished_at)} · {formatElapsed(run.duration_ms)}
    </span>
    {detail && <button className="btn-link run-peek" onClick={onToggle}>
      {open ? "Hide" : success ? "View output" : "View error"}
    </button>}
  </div>;
}

/**
 * The common schedules, so the ordinary case never requires knowing cron.
 *
 * The raw field stays authoritative — a preset just writes into it — because anything
 * beyond these five is faster to type than to build out of controls.
 */
const PRESETS: [string, string][] = [
  ["Hourly", "0 * * * *"],
  ["Daily 02:00", "0 2 * * *"],
  ["Weekdays 09:00", "0 9 * * mon-fri"],
  ["Weekly, Monday", "0 9 * * mon"],
  ["Monthly, 1st", "0 3 1 * *"],
];

/**
 * Pick from the agent's installed skills.
 *
 * An agent can carry dozens, so the list is searchable and what is already chosen is
 * lifted out of it — scrolling a long list to find what you selected is the thing that
 * makes a multi-select tedious.
 */
function SkillPicker({ skills, selected, onChange, loading }: {
  skills: string[]; selected: string[]; onChange: (skills: string[]) => void; loading?: boolean;
}) {
  const [query, setQuery] = useState("");
  const matches = useMemo(() => filterSkills(skills, query), [skills, query]);
  const toggle = (skill: string) => onChange(
    selected.includes(skill) ? selected.filter((item) => item !== skill) : [...selected, skill],
  );

  if (!skills.length) {
    // The list is read from the agent when the form opens, so "none" and "not yet" are
    // different answers and only one of them is true on arrival.
    return <div className="skill-picker"><div className="empty small">{loading
      ? "Reading this agent's installed skills…"
      : "This agent has no skills installed. The task will run with all of them."}</div></div>;
  }
  return <div className="skill-picker">
    <div className="spread">
      <span className="muted small">{selected.length ? `${selected.length} selected` : "None selected — the run sees every skill"}</span>
      {selected.length > 0 && <button type="button" className="btn-link" onClick={() => onChange([])}>Clear</button>}
    </div>
    {selected.length > 0 && <div className="selected-skills">{selected.map((skill) => (
      <button type="button" key={skill} className="chip on" onClick={() => toggle(skill)} title={`Remove ${skill}`}>{skill} <span aria-hidden="true">×</span></button>
    ))}</div>}
    <SearchField
      value={query}
      onChange={setQuery}
      shortcut={false}
      placeholder={`Search ${plural(skills.length, "skill")}…`}
    />
    <div className="skill-options">
      {matches.map((skill) => <label key={skill} className={`skill-option ${selected.includes(skill) ? "on" : ""}`}>
        <input type="checkbox" checked={selected.includes(skill)} onChange={() => toggle(skill)} />
        <span>{skill}</span>
      </label>)}
      {!matches.length && <div className="empty small">No skill matches “{query.trim()}”.</div>}
    </div>
  </div>;
}

function TaskForm({ draft, setDraft, skills, loadingSkills, onSave, onCancel, saving, editing }: {
  draft: Draft; setDraft: (draft: Draft) => void; skills: string[]; loadingSkills?: boolean;
  onSave: () => void; onCancel: () => void; saving: boolean; editing: boolean;
}) {
  const description = useMemo(() => describeCron(draft.schedule), [draft.schedule]);
  const current = draft.schedule.trim().toLowerCase();
  const ready = draft.name.trim() && description.ok;
  return <div className="subcard task-form">
    <div className="spread">
      <h4>{editing ? "Edit task" : "New scheduled task"}</h4>
      <label className="check-field">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />
        <span>Enabled</span>
      </label>
    </div>

    <div className="form-grid">
      <div>
        <Field label="Name">
          <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Nightly CVE sweep" autoFocus />
        </Field>
        <Field label="Instructions" help="This is the prompt the run is given. No one will answer a question it asks.">
          <textarea className="prose" rows={6} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="What the agent should do, in enough detail to act on unattended." />
        </Field>
      </div>

      <div>
        <Field
          label="Schedule"
          hint={SCHEDULE_HELP}
          error={description.ok ? undefined : description.error}
          help={description.ok ? description.text : undefined}
        >
          <div className="preset-row">{PRESETS.map(([label, expression]) => (
            <button type="button" key={label} className={`chip ${current === expression ? "on" : ""}`} onClick={() => setDraft({ ...draft, schedule: expression })}>{label}</button>
          ))}</div>
          <input className="mono" value={draft.schedule} onChange={(event) => setDraft({ ...draft, schedule: event.target.value })} placeholder="0 2 * * *" spellCheck={false} aria-label="Cron expression" />
        </Field>
        <Field label="Skills">
          <SkillPicker skills={skills} loading={loadingSkills} selected={draft.skills} onChange={(chosen) => setDraft({ ...draft, skills: chosen })} />
        </Field>
        <Field
          label="Active window"
          hint="Optional. Outside this window the schedule is ignored, which is how a task is given an end date without deleting it."
          help="Leave empty to run from now until the task is deleted."
        >
          <div className="row">
            <input type="datetime-local" value={draft.starts_at} onChange={(event) => setDraft({ ...draft, starts_at: event.target.value })} aria-label="Start time" />
            <span className="muted">→</span>
            <input type="datetime-local" value={draft.ends_at} onChange={(event) => setDraft({ ...draft, ends_at: event.target.value })} aria-label="End time" />
            {(draft.starts_at || draft.ends_at) && <button type="button" className="btn-link" onClick={() => setDraft({ ...draft, starts_at: "", ends_at: "" })}>Clear</button>}
          </div>
        </Field>
      </div>
    </div>

    <div className="form-actions">
      <button className="btn-secondary" onClick={onCancel}>Cancel</button>
      <button className="btn-primary" onClick={onSave} disabled={saving || !ready}>{saving ? "Saving…" : editing ? "Save changes" : "Create task"}</button>
    </div>
  </div>;
}

/**
 * Scheduled tasks, which are agent-private like memory.
 *
 * Everything here is a relay to the agent: the control plane has no scheduler, so an
 * offline agent means an unreadable list rather than a stale one served from the server.
 */
export function AgentSchedule({ agent, heading, onSummary, resume }: {
  agent: AgentTarget;
  /** Undefined keeps the panel's own title; null drops it, for a caller that titles the card itself. */
  heading?: ReactNode;
  onSummary?: (summary: ScheduleSummary) => void;
  /**
   * Open the thread a finished run left behind. The run's session is kept, and that
   * thread is bound to it, so a reply there continues the work the schedule started.
   */
  resume?: (conversationId: string) => void;
}) {
  const [tasks, setTasks] = useState<CronTask[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);
  const supported = scheduleSupported(agent);

  // Every read here is an RPC to the agent, not a server query: one at a time, and only
  // when there is somebody to see the answer.
  const inFlight = useRef(false);
  const seen = useRef("");
  async function load() {
    if (!agent.online || !supported || inFlight.current) return;
    inFlight.current = true;
    try {
      const items = (await api.get<{ items: CronTask[] }>(`/agents/${agent.agent_id}/crontab`)).items;
      // A busy agent can take seconds to answer; an unchanged answer should not redraw
      // the card, nor the page of cards around it.
      const fresh = JSON.stringify(items);
      if (fresh !== seen.current) { seen.current = fresh; setTasks(items); }
      setError(null);
    } catch (exception) { setError(exception); }
    finally { inFlight.current = false; }
  }
  // A running task writes its outcome to history rather than replying, so the list polls.
  const live = tasks.some((task) => task.running || task.waiting);
  useEffect(() => {
    seen.current = "";
    void load();
    // A run in flight is worth watching closely; an idle schedule is not.
    const timer = setInterval(() => { if (!document.hidden) void load(); }, live ? 2_000 : 5_000);
    const wake = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", wake);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, [agent.agent_id, agent.online, supported, live]);
  // A caller listing several agents wants the counts in its own header; it reads them
  // from here rather than polling the same relay a second time.
  useEffect(() => {
    onSummary?.({
      total: tasks.length,
      enabled: tasks.filter((task) => task.enabled).length,
      running: tasks.filter((task) => task.running || task.waiting).length,
      failing: tasks.filter((task) => task.last_failure && !task.last_success).length,
    });
  }, [tasks, onSummary]);
  // Read when the editor opens, not when the panel mounts: the skill list is another RPC
  // to the agent, and a page listing a fleet would fire one per agent to fill a picker
  // nobody has asked for yet. Once per agent per visit is enough — installing a skill is
  // not something that happens while a task form is open.
  const skillsFor = useRef("");
  const [loadingSkills, setLoadingSkills] = useState(false);
  useEffect(() => {
    if (!editing || !agent.online || !supported) return;
    if (skillsFor.current === agent.agent_id) return;
    skillsFor.current = agent.agent_id;
    setLoadingSkills(true);
    void api.get<{ items: { name: string }[] }>(`/agents/${agent.agent_id}/skills`)
      .then((result) => setSkills(result.items.map((item) => item.name)))
      .catch(() => { skillsFor.current = ""; setSkills([]); })
      .finally(() => setLoadingSkills(false));
  }, [editing, agent.agent_id, agent.online, supported]);

  async function save() {
    setBusy(true);
    const creating = !editing || editing === "new";
    const body = {
      name: draft.name.trim(), description: draft.description.trim(), schedule: draft.schedule.trim(),
      skills: draft.skills, starts_at: fromLocalInput(draft.starts_at), ends_at: fromLocalInput(draft.ends_at),
      enabled: draft.enabled,
    };
    try {
      if (!creating) await api.put(`/agents/${agent.agent_id}/crontab/${editing}`, body);
      else await api.post(`/agents/${agent.agent_id}/crontab`, body);
      setEditing(null); setDraft(BLANK); await load();
      toast(creating ? "Task created" : "Task saved");
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  async function act(work: Promise<unknown>, done?: string) {
    setBusy(true);
    try { await work; setError(null); await load(); if (done) toast(done); }
    catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  /** A run submitted by hand may be waiting behind another; say so rather than look inert. */
  async function runNow(task: CronTask) {
    setBusy(true);
    try {
      const result = await api.post<{ started: boolean; queued: boolean }>(`/agents/${agent.agent_id}/crontab/${task.id}/run`);
      toast(result.queued
        ? <>“{task.name}” is queued — the agent's cron lane is busy</>
        : <>“{task.name}” started</>);
      setWatching(task.id);
      setError(null);
      await load();
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  function edit(task: CronTask) {
    setEditing(task.id);
    setDraft({
      name: task.name, description: task.description, schedule: task.schedule, skills: task.skills,
      starts_at: toLocalInput(task.starts_at), ends_at: toLocalInput(task.ends_at), enabled: task.enabled,
    });
  }

  function remove(task: CronTask) {
    confirm.ask({
      title: "Delete scheduled task?", name: task.name, confirm: "Delete task",
      blurb: "The schedule and its run history go with it. A run already in flight finishes. This cannot be undone.",
      run: async () => { await api.del(`/agents/${agent.agent_id}/crontab/${task.id}`); await load(); toast("Task deleted"); },
    });
  }

  if (!supported) return <EmptyState icon="warn" title="Scheduled tasks unavailable" blurb="This agent is too old for scheduled tasks. Update and reconnect it." compact />;
  if (!agent.online) return <EmptyState icon="calendar" title="Agent is offline" blurb="Scheduled tasks live on the agent. Bring it online to read them." compact />;

  return <div className="stack">
    <div className={`spread schedule-head${heading === null ? " compact" : ""}`}>
      {heading === undefined
        ? <SectionHeader
            title="Scheduled tasks"
            description="Each run happens in a session of its own, outside the agent's chat capacity. Nothing it produces reaches a conversation until it finishes."
          />
        : heading}
      <button className="btn-secondary btn-sm new-task" onClick={() => { setEditing("new"); setDraft(BLANK); }} disabled={editing === "new"}>
        <Icon name="plus" /> New task
      </button>
    </div>
    <ErrorNotice error={error} retry={() => void load()} />
    {editing === "new" && <TaskForm draft={draft} setDraft={setDraft} skills={skills} loadingSkills={loadingSkills} saving={busy} editing={false} onSave={save} onCancel={() => setEditing(null)} />}
    <div className="cron-list">{tasks.map((task) => editing === task.id
      ? <TaskForm key={task.id} draft={draft} setDraft={setDraft} skills={skills} loadingSkills={loadingSkills} saving={busy} editing onSave={save} onCancel={() => setEditing(null)} />
      : <div className={`cron-task${task.running || task.waiting ? " live" : ""}${task.enabled ? "" : " paused"}`} key={task.id}>
        <div className="cron-task-head">
          <div className="cron-title">
            <div className="cron-name">
              <b>{task.name}</b>
              {task.running && <StatusBadge tone="info" label="Running" pulse />}
              {task.waiting && <StatusBadge tone="warn" label="Queued" />}
              {!task.enabled && !task.running && !task.waiting && <StatusBadge tone="warn" label="Paused" />}
              {task.last_failure && !task.last_success && <StatusBadge tone="danger" label="Failing" />}
            </div>
            <div className="muted small cron-desc">{task.description || "No instructions"}</div>
          </div>
          <div className="cron-next" title={task.enabled ? exactTime(task.next_run_at) : "Paused — the schedule is not evaluated"}>
            <span className="cron-next-label">Next run</span>
            <b className={task.enabled ? "" : "muted"}>{task.enabled ? relativeTime(task.next_run_at) : "—"}</b>
            {task.enabled && task.next_run_at && <span className="muted small">{formatStamp(task.next_run_at)}</span>}
          </div>
        </div>

        <div className="cron-meta">
          {/* The reading leads; the expression that produced it is the footnote. */}
          <span className="cron-when" title={`Cron ${task.schedule} — ${readSchedule(task.schedule)}`}>
            <Icon name="clock" className="meta-icon" />
            <span>{readSchedule(task.schedule)}</span>
            <code className="mono">{task.schedule}</code>
          </span>
          {(task.starts_at || task.ends_at) && <span className="muted" title="Outside this window the schedule is ignored">
            Window {formatStamp(task.starts_at)} → {formatStamp(task.ends_at)}
          </span>}
          {task.skills.length > 0 && <span className="chip-list" title="Skills this run is given">{task.skills.map((skill) => <span className="chip" key={skill}>{skill}</span>)}</span>}
        </div>

        {(task.running || task.waiting) && watching === task.id && <LiveOutput agentId={agent.agent_id} task={task} />}

        <div className="cron-foot">
          {(task.running || task.waiting) && watching === task.id
            ? <div className="grow" />
            : <RunStrip task={task} trailing={resume && task.last_session_id
                ? <button
                    className="btn-link run-peek"
                    onClick={() => resume(task.last_session_id!)}
                    title="Open the last run in chat. Its session is still there — a reply carries on from where it finished."
                  >Resume last run →</button>
                : null} />}
          <div className="row cron-actions">
            {task.running || task.waiting
              ? <button
                  className={`btn-secondary btn-sm run-now live ${watching === task.id ? "watching" : ""}`}
                  onClick={() => setWatching(watching === task.id ? null : task.id)}
                  title="Follow what this run is doing"
                >{task.waiting ? "Queued" : "Running"} · {watching === task.id ? "hide" : "watch"}</button>
              : <button
                  className="btn-primary btn-sm run-now"
                  onClick={() => runNow(task)}
                  disabled={busy}
                  title="Run this task immediately, whatever its schedule says"
                ><Icon name="play" /> Run now</button>}
            <button className="btn-secondary btn-sm" onClick={() => edit(task)}>Edit</button>
            <OverflowMenu label={`More actions for ${task.name}`}>
              <MenuItem
                icon={task.enabled ? "pause" : "play"}
                disabled={busy}
                onClick={() => act(
                  api.put(`/agents/${agent.agent_id}/crontab/${task.id}`, { ...taskBody(task), enabled: !task.enabled }),
                  task.enabled ? "Task paused" : "Task resumed",
                )}
              >{task.enabled ? "Pause schedule" : "Resume schedule"}</MenuItem>
              <MenuItem icon="trash" danger disabled={busy} onClick={() => remove(task)}>Delete task…</MenuItem>
            </OverflowMenu>
          </div>
        </div>
      </div>)}
      {!tasks.length && editing !== "new" && <EmptyState
        icon="calendar"
        title="No scheduled tasks"
        blurb="A scheduled task runs on its own, on a cron expression evaluated in UTC, and reports back when it finishes."
        action={<button className="btn-primary btn-sm" onClick={() => { setEditing("new"); setDraft(BLANK); }}><Icon name="plus" /> New task</button>}
        compact
      />}
    </div>
    {confirm.dialog}
  </div>;
}
