import { useState } from "react";
import { ApiError, api } from "../lib/api";
import type { Agent } from "../lib/types";
import {
  Banner, Capacity, Dot, Empty, ErrorBanner, Labels, Loading, Modal, Since,
  useLoad, usePoll,
} from "../components/common";
import { ConfirmButton } from "../components/forms";

export default function Agents() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Agent[] }>("/agents"));
  const [selected, setSelected] = useState<Agent | null>(null);
  const [install, setInstall] = useState<Record<string, string> | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [sweeping, setSweeping] = useState(false);
  const [sweepResult, setSweepResult] = useState<string | null>(null);
  usePoll(reload, 5000);

  const agents = data?.items ?? [];
  const online = agents.filter((a) => a.status === "ONLINE");
  // DRAINING agents are still connected — they are finishing work, not gone.
  const offline = agents.filter((a) => a.status === "OFFLINE");
  const totalCapacity = online.reduce((sum, a) => sum + a.capacity, 0);
  const inFlight = online.reduce((sum, a) => sum + a.in_flight, 0);

  /**
   * Remove every disconnected agent.
   *
   * Deliberately not `force`: the backend refuses to delete an agent with tasks still in
   * flight, and a machine that dropped mid-task is exactly the one whose record should
   * not vanish. Those are reported instead, so the count always matches what happened.
   */
  async function removeOffline() {
    setSweeping(true);
    setActionError(null);
    setSweepResult(null);
    let removed = 0;
    const skipped: string[] = [];
    // Sequential: a fleet-wide sweep firing hundreds of parallel deletes at the backend
    // is a worse failure than a slightly slower button.
    for (const agent of offline) {
      try {
        await api.del(`/agents/${agent.agent_id}`);
        removed += 1;
      } catch (exc) {
        const reason = exc instanceof ApiError ? exc.message : String(exc);
        skipped.push(`${agent.name}: ${reason}`);
      }
    }
    setSweepResult(
      `Removed ${removed} disconnected agent${removed === 1 ? "" : "s"}.` +
      (skipped.length ? ` Kept ${skipped.length}: ${skipped.join("; ")}` : ""));
    setSweeping(false);
    reload();
  }

  async function act(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      reload();
    } catch (exc) {
      setActionError(exc);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Agents</h1>
          <div className="sub">
            {online.length} online · {inFlight}/{totalCapacity} slots in use
          </div>
        </div>
        <div className="row">
          {offline.length > 0 && (
            <ConfirmButton
              label={`Remove ${offline.length} disconnected`}
              confirmLabel={`Remove ${offline.length}?`}
              disabled={sweeping}
              onConfirm={removeOffline}
            />
          )}
          <button onClick={() => api.get("/agents/install").then(setInstall as never)}>
            Install an agent
          </button>
        </div>
      </div>

      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {sweepResult && <Banner kind="ok">{sweepResult}</Banner>}

      {loading && !data ? (
        <Loading />
      ) : agents.length === 0 ? (
        <div className="card">
          <Empty>
            No agents yet. Click <b>Install an agent</b> for the one-liner, then run it on
            a machine you want to schedule work onto.
          </Empty>
        </div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 20 }} />
                <th>Name</th>
                <th>Labels</th>
                <th>Capacity</th>
                <th>CPU</th>
                <th>Version</th>
                <th>Last seen</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => (
                <tr key={agent.agent_id} className="clickable"
                    onClick={() => setSelected(agent)}>
                  <td><Dot status={agent.status} /></td>
                  <td>
                    <div>{agent.name}</div>
                    <div className="small muted mono">{agent.hostname || agent.ip}</div>
                  </td>
                  <td><Labels labels={agent.labels} /></td>
                  <td><Capacity used={agent.in_flight} total={agent.capacity} /></td>
                  <td className="small muted">
                    {agent.cpu_percent == null ? "—" : `${agent.cpu_percent.toFixed(0)}%`}
                  </td>
                  <td className="small muted mono">{agent.agent_version || "—"}</td>
                  <td className="small muted"><Since at={agent.last_seen_at} /></td>
                  <td onClick={(event) => event.stopPropagation()}>
                    <button
                      className="sm"
                      onClick={() =>
                        act(() =>
                          api.post(
                            `/agents/${agent.agent_id}/drain?drain=${!agent.disabled}`))}
                    >
                      {agent.disabled ? "Resume" : "Drain"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <AgentDetail
          agent={selected}
          onClose={() => setSelected(null)}
          onChanged={reload}
        />
      )}
      {install && (
        <Modal title="Install an agent" onClose={() => setInstall(null)}>
          <p className="small muted">
            The agent dials out to <span className="mono">{install.wss_url}</span>, so the
            machine needs no inbound firewall rules. Create a token under{" "}
            <b>User tokens</b> first — it is shown only once.
          </p>
          {["linux", "windows", "container"].map((platform) => (
            <div className="field" key={platform}>
              <label>{platform}</label>
              <textarea readOnly rows={3} value={install[platform] ?? ""} />
            </div>
          ))}
        </Modal>
      )}
    </>
  );
}

function AgentDetail({
  agent, onClose, onChanged,
}: {
  agent: Agent;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [capacity, setCapacity] = useState(String(agent.capacity));
  const [labels, setLabels] = useState(
    Object.entries(agent.labels ?? {}).map(([k, v]) => `${k}=${v}`).join(", "));
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    setError(null);
    setSaved(false);
    const parsed: Record<string, string> = {};
    for (const part of labels.split(",")) {
      const [key, ...rest] = part.split("=");
      if (key.trim() && rest.length) parsed[key.trim()] = rest.join("=").trim();
    }
    try {
      await api.patch(`/agents/${agent.agent_id}`, {
        capacity: Number(capacity), labels: parsed,
      });
      setSaved(true);
      onChanged();
    } catch (exc) {
      setError(exc);
    }
  }

  return (
    <Modal title={agent.name} onClose={onClose}>
      <ErrorBanner error={error} />
      {saved && <Banner kind="ok">Saved and pushed to the live agent.</Banner>}

      <div className="split">
        <div>
          <div className="field">
            <label>Status</label>
            <div className="row">
              <Dot status={agent.status} /> {agent.status}
              {agent.disabled && <span className="chip">draining</span>}
            </div>
          </div>
          <div className="field">
            <label>Host</label>
            <div className="mono small">
              {agent.hostname} · {agent.ip} · {agent.os}
              {agent.container && " · container"}
            </div>
          </div>
        </div>
        <div>
          <div className="field">
            <label>Agent version</label>
            <div className="mono small">{agent.agent_version || "—"}</div>
          </div>
          <div className="field">
            <label>Machine version</label>
            <div className="mono small">{agent.machine_version || "unset"}</div>
          </div>
        </div>
      </div>

      <div className="field">
        <label>Capacity (max concurrent tasks)</label>
        <input value={capacity} onChange={(e) => setCapacity(e.target.value)} type="number"
               min={1} />
      </div>
      <div className="field">
        <label>Labels (key=value, comma separated)</label>
        <input value={labels} onChange={(e) => setLabels(e.target.value)} />
      </div>

      <div className="row">
        <button className="primary" onClick={save}>Save</button>
        {!agent.container && (
          <button
            onClick={() =>
              api.post(`/agents/${agent.agent_id}/upgrade`).catch(setError)}
          >
            Upgrade agent
          </button>
        )}
        {agent.container && (
          <span className="small muted">
            Containers upgrade by rolling the image.
          </span>
        )}
      </div>
    </Modal>
  );
}
