import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, streamSSE } from "../lib/api";
import type { Execution, Status, Task } from "../lib/types";
import { TERMINAL } from "../lib/types";
import {
  Badge, Empty, ErrorBanner, Loading, Since, duration, useLoad, usePoll,
} from "../components/common";

export function Executions() {
  const [status, setStatus] = useState("");
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Execution[] }>(
      `/executions${status ? `?status=${status}` : ""}`), [status]);
  usePoll(reload, 4000);

  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head">
        <h1>Executions</h1>
        <select value={status} onChange={(e) => setStatus(e.target.value)}
                style={{ width: 160 }}>
          <option value="">All statuses</option>
          {["RUNNING", "QUEUED", "COMPLETED", "FAILED", "TERMINATED"].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      <ErrorBanner error={error} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No executions yet.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Workflow</th><th>Status</th><th>Trigger</th>
                <th>Duration</th><th>Started</th><th>Error</th>
              </tr>
            </thead>
            <tbody>
              {items.map((execution) => (
                <tr key={execution.execution_id}>
                  <td>
                    <Link to={`/executions/${execution.execution_id}`}>
                      {execution.workflow_name}
                    </Link>
                    {execution.attempt > 1 && (
                      <span className="chip">attempt {execution.attempt}</span>
                    )}
                  </td>
                  <td><Badge status={execution.status} /></td>
                  <td className="small muted">{execution.trigger?.kind ?? "—"}</td>
                  <td className="small muted">
                    {duration(execution.started_at, execution.finished_at)}
                  </td>
                  <td className="small muted"><Since at={execution.started_at} /></td>
                  <td className="small error-text" style={{ maxWidth: 280 }}>
                    {execution.error || ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function ExecutionDetail() {
  const { id = "" } = useParams();
  const [execution, setExecution] = useState<Execution | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [openTask, setOpenTask] = useState<Task | null>(null);

  async function refresh() {
    try {
      setExecution(await api.get<Execution>(`/executions/${id}`));
    } catch (exc) {
      setError(exc);
    }
  }

  useEffect(() => {
    refresh();
    // Live transitions arrive over SSE; the refetch pulls the full task list, which the
    // event stream deliberately does not carry.
    const stop = streamSSE(`/executions/${id}/events`, () => refresh());
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const running = execution && !TERMINAL.includes(execution.status);
  usePoll(refresh, 3000, Boolean(running));

  if (error) return <ErrorBanner error={error} />;
  if (!execution) return <Loading />;

  const tasks = execution.tasks ?? [];
  const byStep = new Map<string, Task[]>();
  for (const task of tasks) {
    byStep.set(task.step_name, [...(byStep.get(task.step_name) ?? []), task]);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{execution.workflow_name}</h1>
          <div className="sub mono">{execution.execution_id}</div>
        </div>
        <div className="row">
          <Badge status={execution.status} />
          {running && (
            <button className="danger"
                    onClick={() => api.post(`/executions/${id}/cancel`).then(refresh)}>
              Cancel
            </button>
          )}
          {execution.status === "FAILED" && (
            <button className="primary"
                    onClick={() => api.post(`/executions/${id}/retry`)
                      .then(refresh).catch(setError)}>
              Retry from first failure
            </button>
          )}
        </div>
      </div>

      {execution.error && <ErrorBanner error={{ message: execution.error }} />}

      <div className="split">
        <div className="card">
          <h2>Steps</h2>
          <div className="graph">
            {Object.entries(execution.step_status).map(([step, status]) => (
              <div className={`graph-node ${status}`} key={step}>
                <Badge status={status as Status} />
                <div className="grow">
                  <div className="name">{step}</div>
                  <div className="deps">
                    {(byStep.get(step) ?? []).length} task(s)
                  </div>
                </div>
                <div className="row">
                  {(byStep.get(step) ?? []).map((task) => (
                    <button key={task.task_id} className="sm"
                            onClick={() => setOpenTask(task)}>
                      {task.for_each_item ?? "log"}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <h2>Inputs</h2>
            <KeyValues values={execution.inputs} />
          </div>
          <div className="card">
            <h2>State</h2>
            <KeyValues values={execution.state} />
          </div>
        </div>
      </div>

      {openTask && <TaskPanel task={openTask} onClose={() => setOpenTask(null)} />}
    </>
  );
}

function KeyValues({ values }: { values: Record<string, string> }) {
  const entries = Object.entries(values ?? {});
  if (!entries.length) return <div className="muted small">none</div>;
  return (
    <table>
      <tbody>
        {entries.map(([key, value]) => (
          <tr key={key}>
            <td className="mono" style={{ width: "40%" }}>{key}</td>
            <td className="mono small" style={{ wordBreak: "break-all" }}>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TaskPanel({ task, onClose }: { task: Task; onClose: () => void }) {
  const [log, setLog] = useState("");
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState<{ line_number: number; line: string }[] | null>(
    null);
  const boxRef = useRef<HTMLDivElement>(null);
  const live = !TERMINAL.includes(task.status);

  useEffect(() => {
    setLog("");
    setMatches(null);
    const stop = streamSSE(`/tasks/${task.task_id}/log/stream`, (event) => {
      if (event.type === "backfill") setLog(event.data ?? "");
      else if (event.type === "chunk") setLog((previous) => previous + (event.data ?? ""));
    });
    return stop;
  }, [task.task_id]);

  useEffect(() => {
    // Follow the tail while the task is live, but do not fight a user who scrolled up.
    const box = boxRef.current;
    if (!box || !live) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (atBottom) box.scrollTop = box.scrollHeight;
  }, [log, live]);

  async function runSearch() {
    if (!search) return setMatches(null);
    const result = await api.get<{ matches: { line_number: number; line: string }[] }>(
      `/tasks/${task.task_id}/log/search?pattern=${encodeURIComponent(search)}`);
    setMatches(result.matches);
  }

  return (
    <div className="card">
      <div className="spread" style={{ marginBottom: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>
            {task.step_name}
            {task.for_each_item ? ` · ${task.for_each_item}` : ""}
          </h2>
          <div className="small muted">
            <Badge status={task.status} /> on {task.agent_name || "—"} ·{" "}
            {duration(task.started_at, task.finished_at)}
            {task.attempts?.length > 1 && ` · ${task.attempts.length} attempts`}
          </div>
        </div>
        <div className="row">
          <a className="btn" href={`/api/v1/tasks/${task.task_id}/log/download`}>
            Download
          </a>
          <button className="sm" onClick={onClose}>Close</button>
        </div>
      </div>

      {task.error && <ErrorBanner error={{ message: task.error }} />}

      <div className="row" style={{ marginBottom: 8 }}>
        <input
          className="grow" placeholder="grep the log (regex)…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && runSearch()}
        />
        <button onClick={runSearch}>Search</button>
        {matches && <button className="sm" onClick={() => setMatches(null)}>Clear</button>}
      </div>

      {matches ? (
        <div className="log">
          {matches.length === 0
            ? "no matches"
            : matches.map((match) => (
                <div key={match.line_number}>
                  <span className="muted">{match.line_number}: </span>
                  {match.line}
                </div>
              ))}
        </div>
      ) : (
        <div className="log" ref={boxRef}>
          {log
            ? log.split("\n").map((line, index) => (
                <div key={index}
                     className={line.includes("@zidane:") ? "marker" : undefined}>
                  {line}
                </div>
              ))
            : <span className="muted">no output yet</span>}
        </div>
      )}

      {task.rendered?.env_keys && (
        <div className="small muted" style={{ marginTop: 8 }}>
          env: {task.rendered.env_keys.join(", ")}{" "}
          <span title="Values are never stored or shown — only the key names.">ⓘ</span>
        </div>
      )}
    </div>
  );
}
