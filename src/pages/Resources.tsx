import { useState } from "react";
import { api } from "../lib/api";
import type { ConfigMap, Hub, Schedule, Script, Skill } from "../lib/types";
import {
  Banner, Empty, ErrorBanner, Loading, Modal, Since, useLoad,
} from "../components/common";

/* ------------------------------------------------------------------ hubs */

export function Hubs() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Hub[] }>("/hubs"));
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  async function sync(hub: Hub, direction: "import" | "export") {
    setBusy(hub.hub_id);
    setResult(null);
    setActionError(null);
    try {
      const body = await api.post<{ counts: Record<string, number> }>(
        `/hubs/${hub.hub_id}/${direction}`,
        direction === "export" ? { message: "chore: update from zidane" } : undefined);
      const counts = Object.entries(body.counts ?? {})
        .map(([action, n]) => `${n} ${action}`).join(", ");
      setResult(`${direction} of ${hub.name}: ${counts || "nothing to do"}`);
      reload();
    } catch (exc) {
      setActionError(exc);
    } finally {
      setBusy("");
    }
  }

  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Hubs</h1>
          <div className="sub">
            Git repositories holding scripts, skills, workflows and config-maps.
            Lower priority wins when a bare name resolves in more than one.
          </div>
        </div>
      </div>

      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {result && <Banner kind="ok">{result}</Banner>}

      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No hubs attached.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Source</th><th>Priority</th>
                <th>Last import</th><th>Last export</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((hub) => (
                <tr key={hub.hub_id}>
                  <td>
                    {hub.name}
                    {hub.read_only && <span className="chip">read-only</span>}
                  </td>
                  <td className="small mono muted">
                    {hub.provider === "github"
                      ? `${hub.repo}@${hub.branch}`
                      : hub.folder_path || "—"}
                  </td>
                  <td className="small muted">{hub.priority}</td>
                  <td className="small muted"><Since at={hub.last_import_at} /></td>
                  <td className="small muted"><Since at={hub.last_export_at} /></td>
                  <td>
                    <div className="row">
                      <button className="sm" disabled={busy === hub.hub_id}
                              onClick={() => sync(hub, "import")}>
                        Import
                      </button>
                      <button className="sm" disabled={busy === hub.hub_id || hub.read_only}
                              onClick={() => sync(hub, "export")}>
                        Export
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small muted">
        Import is transactional: one bad file aborts the whole thing rather than leaving
        the hub half applied. Secret config-map values never leave the backend — git only
        ever carries a placeholder.
      </p>
    </>
  );
}

/* --------------------------------------------------------------- scripts */

export function Scripts() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Script[] }>("/scripts"));
  const [open, setOpen] = useState<Script | null>(null);
  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head"><h1>Scripts</h1></div>
      <ErrorBanner error={error} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No scripts yet.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Type</th><th>Requires</th>
                <th>Inputs</th><th>Outputs</th><th>Hub</th>
              </tr>
            </thead>
            <tbody>
              {items.map((script) => (
                <tr key={script.script_id} className="clickable"
                    onClick={() => setOpen(script)}>
                  <td className="mono">{script.name}</td>
                  <td className="small muted">{script.script_type_name}</td>
                  <td>
                    {Object.entries(script.required_labels ?? {}).map(([k, v]) => (
                      <span className="chip" key={k}>{k}={v}</span>
                    ))}
                  </td>
                  <td className="small muted">
                    {script.inputs.map((i) => i.key).join(", ") || "—"}
                  </td>
                  <td className="small muted">
                    {script.outputs.map((o) => o.key).join(", ") || "—"}
                  </td>
                  <td className="small muted">{script.hub_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <Modal title={open.name} onClose={() => { setOpen(null); reload(); }}>
          <div className="log" style={{ maxHeight: "55vh" }}>{open.content}</div>
        </Modal>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- skills */

export function Skills() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Skill[] }>("/skills"));
  const [open, setOpen] = useState<Skill | null>(null);
  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Skills</h1>
          <div className="sub">
            Markdown descriptions the LLM compiles into a reviewable plan of scripts.
            Compilation happens once per content hash, not on every run.
          </div>
        </div>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No skills yet.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Name</th><th>Description</th><th>Mode</th><th>Requires</th><th /></tr>
            </thead>
            <tbody>
              {items.map((skill) => (
                <tr key={skill.skill_id}>
                  <td>{skill.name}</td>
                  <td className="small muted">{skill.description}</td>
                  <td className="small muted">{skill.frontmatter?.mode}</td>
                  <td>
                    {Object.entries(skill.frontmatter?.required_labels ?? {}).map(
                      ([k, v]) => <span className="chip" key={k}>{k}={v}</span>)}
                  </td>
                  <td>
                    <button className="sm" onClick={() => setOpen(skill)}>Plan</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <PlanPanel skill={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function PlanPanel({ skill, onClose }: { skill: Skill; onClose: () => void }) {
  const { data, error, reload } = useLoad<any>(
    () => api.get(`/skills/${skill.skill_id}/plan`), [skill.skill_id]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  async function compile() {
    setBusy(true);
    setActionError(null);
    try {
      await api.post(`/skills/${skill.skill_id}/compile`);
      reload();
    } catch (exc) {
      setActionError(exc);
    } finally {
      setBusy(false);
    }
  }

  async function approve(ok: boolean) {
    setBusy(true);
    try {
      await api.post(`/skills/${skill.skill_id}/plan/approve`,
                     { plan_id: data.plan.plan_id, approve: ok });
      reload();
    } catch (exc) {
      setActionError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`${skill.name} — compiled plan`} onClose={onClose}>
      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />

      {!data?.compiled ? (
        <>
          <Empty>Not compiled yet.</Empty>
          <button className="primary" disabled={busy} onClick={compile}>Compile</button>
        </>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            <span className={`badge ${data.plan.status}`}>{data.plan.status}</span>
            <span className="small muted">policy: {data.policy}</span>
            <span className="small muted">model: {data.plan.model}</span>
          </div>
          {data.plan.rationale && (
            <p className="small muted">{data.plan.rationale}</p>
          )}
          {data.plan.hazards?.length > 0 && (
            <Banner kind="warn">
              {data.plan.hazards.map((hazard: any, index: number) => (
                <div key={index}>{hazard.step}: {hazard.finding}</div>
              ))}
            </Banner>
          )}
          {data.plan.steps.map((step: any) => (
            <div className="field" key={step.name}>
              <label>
                {step.name} · {step.kind === "ref" ? step.script_ref : "inline"}
                {step.depends_on?.length ? ` · after ${step.depends_on.join(", ")}` : ""}
              </label>
              {step.script_content && (
                <div className="log" style={{ maxHeight: 200 }}>{step.script_content}</div>
              )}
            </div>
          ))}
          <div className="row">
            {data.requires_approval && (
              <>
                <button className="primary" disabled={busy} onClick={() => approve(true)}>
                  Approve
                </button>
                <button disabled={busy} onClick={() => approve(false)}>Reject</button>
              </>
            )}
            <button disabled={busy} onClick={compile}>Recompile</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/* ----------------------------------------------------------- config-maps */

export function ConfigMaps() {
  const { data, error, loading } = useLoad(
    () => api.get<{ items: ConfigMap[] }>("/config-maps"));
  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Config-maps</h1>
          <div className="sub">
            Values bind into a step's environment only. Secrets are never returned by the
            API and are redacted from logs on the agent.
          </div>
        </div>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No config-maps.</Empty></div>
      ) : (
        items.map((configMap) => (
          <div className="card" key={configMap.config_map_id}>
            <h2>{configMap.name}</h2>
            <table>
              <thead><tr><th>Key</th><th>Value</th><th>Sensitive</th></tr></thead>
              <tbody>
                {configMap.entries.map((entry) => (
                  <tr key={entry.key}>
                    <td className="mono">{entry.key}</td>
                    <td className="mono small">
                      {entry.sensitive
                        ? <span className="muted">{entry.has_value ? "•••• set" : "not set"}</span>
                        : entry.value}
                    </td>
                    <td>{entry.sensitive ? <span className="chip">secret</span> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
    </>
  );
}

/* ------------------------------------------------------------- schedules */

export function Schedules() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Schedule[] }>("/schedules"));
  const [actionError, setActionError] = useState<unknown>(null);
  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head"><h1>Schedules</h1></div>
      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No schedules.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Workflow</th><th>Trigger</th>
                <th>Next fire</th><th>Last</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((schedule) => (
                <tr key={schedule.schedule_id}>
                  <td>
                    {schedule.name}
                    {!schedule.enabled && <span className="chip">disabled</span>}
                  </td>
                  <td className="small mono muted">{schedule.workflow_ref}</td>
                  <td className="small mono muted">
                    {schedule.trigger.kind === "cron"
                      ? `${schedule.trigger.expr} ${schedule.trigger.timezone}`
                      : `every ${schedule.trigger.seconds}s`}
                  </td>
                  <td className="small muted">
                    {schedule.next_fire_at
                      ? new Date(schedule.next_fire_at * 1000).toLocaleString()
                      : "—"}
                  </td>
                  <td className="small muted">
                    <Since at={schedule.last_fire_at} />
                    {schedule.last_error && (
                      <div className="error-text small">{schedule.last_error}</div>
                    )}
                  </td>
                  <td>
                    <div className="row">
                      <button className="sm"
                              onClick={() => api.post(
                                `/schedules/${schedule.schedule_id}/enable?enabled=${!schedule.enabled}`)
                                .then(reload).catch(setActionError)}>
                        {schedule.enabled ? "Disable" : "Enable"}
                      </button>
                      <button className="sm"
                              onClick={() => api.post(
                                `/schedules/${schedule.schedule_id}/trigger`)
                                .then(reload).catch(setActionError)}>
                        Run now
                      </button>
                    </div>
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
