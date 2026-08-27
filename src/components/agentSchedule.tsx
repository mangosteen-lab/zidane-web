import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { describeCron, fromLocalInput, toLocalInput } from "../lib/cron";

type AgentTarget = { agent_id: string; name: string; online: boolean; capabilities?: Record<string, unknown> };
type Run = { started_at: number; finished_at: number; duration_ms: number; status: string; output?: string; error?: string };
type CronTask = {
  id: string; name: string; description: string; schedule: string; skills: string[];
  starts_at: number | null; ends_at: number | null; enabled: boolean;
  next_run_at: number | null; last_success: Run | null; last_failure: Run | null;
};
type Draft = { name: string; description: string; schedule: string; skills: string[]; starts_at: string; ends_at: string; enabled: boolean };

const BLANK: Draft = { name: "", description: "", schedule: "0 2 * * *", skills: [], starts_at: "", ends_at: "", enabled: true };

const SCHEDULE_HELP = `Standard five-field cron, evaluated in UTC: minute hour day-of-month month day-of-week.
Examples — "0 2 * * *" every day at 02:00, "*/15 9-17 * * mon-fri" every 15 minutes during weekday office hours, "0 0 1 * *" the first of each month.
A run that is missed while the agent is offline is not made up: the schedule resumes at its next firing.`;

/** The schedule in words, or a plain admission that it cannot be read. */
function readSchedule(expression: string) {
  const description = describeCron(expression);
  return description.ok ? description.text : "Unreadable schedule";
}

function ErrorBanner({ value }: { value: unknown }) {
  const message = value instanceof globalThis.Error ? value.message : String(value ?? "");
  return value ? <div className="banner error">{message}</div> : null;
}

function formatTime(value?: number | null) {
  return value ? new Date(value * (value < 10_000_000_000 ? 1000 : 1)).toLocaleString() : "—";
}

function formatElapsed(ms: number) {
  if (ms < 1_000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1_000)}s`;
}

/** One recorded run. Only the newest success and the newest failure are ever kept. */
function RunCard({ label, run }: { label: string; run: Run | null }) {
  const [open, setOpen] = useState(false);
  if (!run) return <div className="run-card empty-run"><b>{label}</b><span className="muted small">Never</span></div>;
  const detail = run.error || run.output || "";
  return <div className={`run-card ${run.status === "success" ? "ok" : "bad"}`}>
    <div className="spread"><b>{label}</b><span className="muted small">{formatTime(run.finished_at)} · {formatElapsed(run.duration_ms)}</span></div>
    {detail && <>
      <button className="sm link" onClick={() => setOpen(!open)}>{open ? "Hide output" : "Show output"}</button>
      {open && <pre className="run-output">{detail}</pre>}
    </>}
  </div>;
}

function TaskForm({ draft, setDraft, skills, onSave, onCancel, saving }: {
  draft: Draft; setDraft: (draft: Draft) => void; skills: string[];
  onSave: () => void; onCancel: () => void; saving: boolean;
}) {
  const description = useMemo(() => describeCron(draft.schedule), [draft.schedule]);
  const toggle = (skill: string) => setDraft({
    ...draft,
    skills: draft.skills.includes(skill) ? draft.skills.filter((item) => item !== skill) : [...draft.skills, skill],
  });
  return <div className="subcard stack">
    <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Task name" />
    <textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="What the agent should do, in enough detail to act on unattended" />
    <label className="field">
      <span>Schedule <span className="hint" title={SCHEDULE_HELP}>?</span></span>
      <input className="mono" value={draft.schedule} onChange={(event) => setDraft({ ...draft, schedule: event.target.value })} placeholder="0 2 * * *" />
      <small className={description.ok ? "muted" : "bad"}>{description.ok ? description.text : description.error}</small>
    </label>
    <label className="field"><span>Skills</span>
      <div className="chip-picker">
        {skills.map((skill) => <button key={skill} type="button" className={`chip ${draft.skills.includes(skill) ? "on" : ""}`} onClick={() => toggle(skill)}>{skill}</button>)}
        {!skills.length && <span className="muted small">This agent has no skills installed. The task will run with all of them.</span>}
      </div>
      <small className="muted">{draft.skills.length ? "The run sees only these skills." : "Leave empty to give the run every skill the agent has."}</small>
    </label>
    <div className="row">
      <label className="field"><span>Start time</span><input type="datetime-local" value={draft.starts_at} onChange={(event) => setDraft({ ...draft, starts_at: event.target.value })} /></label>
      <label className="field"><span>End time</span><input type="datetime-local" value={draft.ends_at} onChange={(event) => setDraft({ ...draft, ends_at: event.target.value })} /></label>
    </div>
    <div className="row">
      <label className="inline"><input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /> Enabled</label>
      <button onClick={onSave} disabled={saving || !draft.name.trim() || !description.ok}>Save task</button>
      <button className="sm" onClick={onCancel}>Cancel</button>
    </div>
  </div>;
}

/**
 * Scheduled tasks, which are agent-private like memory.
 *
 * Everything here is a relay to the agent: the control plane has no scheduler, so an
 * offline agent means an unreadable list rather than a stale one served from the server.
 */
export function AgentSchedule({ agent }: { agent: AgentTarget }) {
  const [tasks, setTasks] = useState<CronTask[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<unknown>(null);
  const supported = Number((agent.capabilities?.agent_storage as { version?: number } | undefined)?.version ?? 0) >= 4;

  async function load() {
    if (!agent.online || !supported) return;
    try {
      setTasks((await api.get<{ items: CronTask[] }>(`/agents/${agent.agent_id}/crontab`)).items);
      setError(null);
    } catch (exception) { setError(exception); }
  }
  // A running task writes its outcome to history rather than replying, so the list polls.
  // The installed skills are read once: every poll here is an RPC to the agent itself.
  useEffect(() => { void load(); const timer = setInterval(load, 5_000); return () => clearInterval(timer); }, [agent.agent_id, agent.online, supported]);
  useEffect(() => {
    if (!agent.online || !supported) return;
    void api.get<{ items: { name: string }[] }>(`/agents/${agent.agent_id}/skills`)
      .then((result) => setSkills(result.items.map((item) => item.name)))
      .catch(() => setSkills([]));
  }, [agent.agent_id, agent.online, supported]);

  async function save() {
    setBusy(true);
    const body = {
      name: draft.name.trim(), description: draft.description.trim(), schedule: draft.schedule.trim(),
      skills: draft.skills, starts_at: fromLocalInput(draft.starts_at), ends_at: fromLocalInput(draft.ends_at),
      enabled: draft.enabled,
    };
    try {
      if (editing && editing !== "new") await api.put(`/agents/${agent.agent_id}/crontab/${editing}`, body);
      else await api.post(`/agents/${agent.agent_id}/crontab`, body);
      setEditing(null); setDraft(BLANK); await load();
    } catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  async function act(work: Promise<unknown>) {
    setBusy(true);
    try { await work; setError(null); await load(); }
    catch (exception) { setError(exception); }
    finally { setBusy(false); }
  }

  /** A run submitted by hand may be waiting behind another; say so rather than look inert. */
  async function runNow(task: CronTask) {
    setBusy(true);
    try {
      const result = await api.post<{ started: boolean; queued: boolean }>(`/agents/${agent.agent_id}/crontab/${task.id}/run`);
      setNote(result.queued ? `"${task.name}" is queued — the cron lane is busy.` : `"${task.name}" is running.`);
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

  if (!supported) return <div className="empty">This agent is too old for scheduled tasks. Update and reconnect it.</div>;
  if (!agent.online) return <div className="empty">Scheduled tasks live on the agent. Bring it online to read them.</div>;

  return <div className="stack">
    <div className="spread">
      <div><h3>Scheduled tasks</h3><div className="muted small">Runs silently in a session of its own, outside the agent's chat capacity. Nothing it produces reaches a conversation.</div></div>
      <button onClick={() => { setEditing("new"); setDraft(BLANK); }} disabled={editing === "new"}>New task</button>
    </div>
    <ErrorBanner value={error} />
    {note && <div className="banner ok spread"><span>{note}</span><button className="sm link" onClick={() => setNote("")}>Dismiss</button></div>}
    {editing === "new" && <TaskForm draft={draft} setDraft={setDraft} skills={skills} saving={busy} onSave={save} onCancel={() => setEditing(null)} />}
    <div className="cron-list">{tasks.map((task) => editing === task.id
      ? <TaskForm key={task.id} draft={draft} setDraft={setDraft} skills={skills} saving={busy} onSave={save} onCancel={() => setEditing(null)} />
      : <div className="cron-task" key={task.id}>
        <div className="spread">
          <div>
            <b>{task.name}</b> <span className={`badge ${task.enabled ? "ONLINE" : "OFFLINE"}`}>{task.enabled ? "ON" : "PAUSED"}</span>
            <div className="muted small">{task.description || "No description"}</div>
          </div>
          <div className="row">
            <button className="sm" onClick={() => runNow(task)} disabled={busy}>Run now</button>
            <button className="sm" onClick={() => edit(task)}>Edit</button>
            <button className="sm danger" onClick={() => act(api.del(`/agents/${agent.agent_id}/crontab/${task.id}`))} disabled={busy}>Delete</button>
          </div>
        </div>
        <div className="cron-meta">
          <span className="mono">{task.schedule}</span>
          <span className="muted">{readSchedule(task.schedule)}</span>
          <span>Next run: <b>{task.enabled ? formatTime(task.next_run_at) : "Paused"}</b></span>
          {(task.starts_at || task.ends_at) && <span className="muted">Window: {formatTime(task.starts_at)} → {formatTime(task.ends_at)}</span>}
          {task.skills.length > 0 && <span className="muted">Skills: {task.skills.join(", ")}</span>}
        </div>
        <div className="run-cards"><RunCard label="Last success" run={task.last_success} /><RunCard label="Last failure" run={task.last_failure} /></div>
      </div>)}
      {!tasks.length && editing !== "new" && <div className="empty">No scheduled tasks yet.</div>}
    </div>
  </div>;
}
