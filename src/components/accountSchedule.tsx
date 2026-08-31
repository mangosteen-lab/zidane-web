import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentSchedule, AgentTarget, ScheduleSummary, scheduleSupported } from "./agentSchedule";
import { api } from "../lib/api";
import { Icon, IconName } from "./icons";
import { avatarTone, initials } from "../lib/chatFormat";

type FleetAgent = AgentTarget & { description?: string; agent_version?: string };

/**
 * Agents that can be worked on first.
 *
 * The page is read top-down looking for something to change, and an offline or too-old
 * agent offers nothing to change — it is here only so its schedule is not silently
 * missing from a page that claims to list every one.
 */
export function orderScheduleAgents<T extends AgentTarget>(agents: T[]): T[] {
  const rank = (agent: T) => (agent.online && scheduleSupported(agent) ? 0 : agent.online ? 1 : 2);
  return [...agents].sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name));
}

/** Why an agent's tasks cannot be read, in the same words the agent page uses. */
function unreadableReason(agent: FleetAgent): string | null {
  // Offline first: a registered agent that has never connected advertises no version,
  // and "bring it online" is the true answer there, not "update it".
  if (!agent.online) return "Scheduled tasks live on the agent. Bring it online to read them.";
  if (!scheduleSupported(agent)) return "This agent is too old for scheduled tasks. Update and reconnect it.";
  return null;
}

function ErrorBanner({ value }: { value: unknown }) {
  const message = value instanceof globalThis.Error ? value.message : String(value ?? "");
  return value ? <div className="banner error">{message}</div> : null;
}

/** The counts, once they are known — a collapsed card keeps the last ones it was told. */
function summaryLine(summary: ScheduleSummary | undefined): ReactNode {
  if (!summary) return <span className="muted small">Loading…</span>;
  if (!summary.total) return <span className="muted small">No tasks</span>;
  const paused = summary.total - summary.enabled;
  return <span className="muted small agent-counts">
    {summary.total} task{summary.total === 1 ? "" : "s"}
    {summary.running > 0 && <> · <b className="live-count">{summary.running} running</b></>}
    {paused > 0 && <> · {paused} paused</>}
    {summary.failing > 0 && <> · <b className="bad">{summary.failing} failing</b></>}
  </span>;
}

/** One compact counter: what it counts, and the number, with the number leading. */
function Stat({ label, value, icon, tone }: { label: string; value: number; icon: IconName; tone?: "ok" | "live" }) {
  return <div className={`stat${tone ? ` ${tone}` : ""}`}>
    <div className="stat-head">
      <small>{label}</small>
      <Icon name={icon} className="stat-icon" />
    </div>
    <b>{value}</b>
  </div>;
}

/**
 * Every agent's schedule on one page.
 *
 * A shortcut, not a second implementation: each card mounts the same `AgentSchedule`
 * panel the agent page does, so run/edit/pause/delete and the new-task form behave
 * identically and there is one place to change them. The control plane still owns no
 * scheduler — every card is a relay to its own agent, which is why a collapsed card
 * stops polling and an offline agent is unreadable rather than stale.
 */
export function AccountSchedule({ manage, resume }: {
  manage: (agentId: string) => void;
  /** Open a finished run's thread, which is where its session can be picked up. */
  resume?: (agentId: string, conversationId: string) => void;
}) {
  const [agents, setAgents] = useState<FleetAgent[]>([]);
  const [summaries, setSummaries] = useState<Record<string, ScheduleSummary>>({});
  // Only an explicit choice is stored; everything readable starts open, which is what
  // "list all the scheduled tasks" has to mean on arrival.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      setAgents((await api.get<{ items: FleetAgent[] }>("/agents")).items);
      setError(null);
    } catch (exception) { setError(exception); }
    finally { setLoaded(true); }
  }, []);
  // Presence decides which cards are live; the task lists poll themselves.
  useEffect(() => { void load(); const timer = setInterval(load, 10_000); return () => clearInterval(timer); }, [load]);

  // One stable callback per agent, and an update that keeps the previous object when
  // nothing moved — a fresh identity on every poll would re-render the whole page.
  const reporters = useRef(new Map<string, (summary: ScheduleSummary) => void>());
  const reporterFor = useCallback((agentId: string) => {
    const cached = reporters.current.get(agentId);
    if (cached) return cached;
    const report = (summary: ScheduleSummary) => setSummaries((previous) => {
      const before = previous[agentId];
      const same = before && before.total === summary.total && before.enabled === summary.enabled
        && before.running === summary.running && before.failing === summary.failing;
      return same ? previous : { ...previous, [agentId]: summary };
    });
    reporters.current.set(agentId, report);
    return report;
  }, []);

  const ordered = useMemo(() => orderScheduleAgents(agents), [agents]);
  const readable = ordered.filter((agent) => !unreadableReason(agent));
  const totals = readable.reduce((accumulator, agent) => {
    const summary = summaries[agent.agent_id];
    return {
      tasks: accumulator.tasks + (summary?.total ?? 0),
      running: accumulator.running + (summary?.running ?? 0),
      scheduled: accumulator.scheduled + (summary && summary.total ? 1 : 0),
    };
  }, { tasks: 0, running: 0, scheduled: 0 });
  const anyOpen = readable.some((agent) => open[agent.agent_id] ?? true);

  function setAll(value: boolean) {
    setOpen(Object.fromEntries(readable.map((agent) => [agent.agent_id, value])));
  }

  return <section className="schedule-page">
    <div className="page-head">
      <div className="page-head-title">
        <h1>Schedule</h1>
        <div className="sub">
          Every registered agent's scheduled tasks, grouped by agent. Each list is read from the agent
          itself — runs happen there, silently, outside its chat capacity.
        </div>
      </div>
      <div className="row toolbar">
        <button className="sm" onClick={load}>Refresh</button>
        {readable.length > 1 && <button className="sm" onClick={() => setAll(!anyOpen)}>{anyOpen ? "Collapse all" : "Expand all"}</button>}
      </div>
    </div>
    <ErrorBanner value={error} />

    {readable.length > 0 && <div className="stat-grid schedule-stats">
      <Stat label="Agents" icon="agents" value={agents.length} />
      <Stat label="Reachable" icon="signal" value={readable.length} tone={readable.length ? "ok" : undefined} />
      <Stat label="Scheduled" icon="calendar" value={totals.tasks} />
      <Stat label="Running" icon="pulse" value={totals.running} tone={totals.running ? "live" : undefined} />
    </div>}

    {ordered.map((agent) => {
      const reason = unreadableReason(agent);
      const expanded = !reason && (open[agent.agent_id] ?? true);
      const heading = <div className="fleet-schedule-head grow">
        <button
          className="link agent-toggle"
          onClick={() => setOpen({ ...open, [agent.agent_id]: !expanded })}
          disabled={Boolean(reason)}
          aria-expanded={expanded}
          title={reason ? undefined : expanded ? "Collapse this agent" : "Expand this agent"}
        >
          <span className="chevron" aria-hidden="true">{expanded ? "▾" : "▸"}</span>
          <span className={`chat-avatar sm tone-${avatarTone(agent.name)}`} aria-hidden="true">{initials(agent.name)}</span>
          <b>{agent.name}</b>
        </button>
        <span className={`badge state-pill ${agent.online ? "ONLINE" : "OFFLINE"}`}>
          <span className={`dot ${agent.online ? "ONLINE" : "OFFLINE"}`} aria-hidden="true" />
          {agent.online ? "Online" : "Offline"}
        </span>
        {reason ? <span className="muted small">{reason}</span> : summaryLine(summaries[agent.agent_id])}
        <button className="sm link push" onClick={() => manage(agent.agent_id)}>Open agent →</button>
      </div>;

      return <div className="card fleet-schedule-card" key={agent.agent_id}>
        {expanded
          ? <AgentSchedule
              agent={agent}
              heading={heading}
              onSummary={reporterFor(agent.agent_id)}
              resume={resume && ((conversationId) => resume(agent.agent_id, conversationId))}
            />
          : <div className="spread schedule-head">{heading}</div>}
      </div>;
    })}

    {loaded && !agents.length && <div className="card"><div className="empty">No agents registered yet. Register one from the Account page, then its schedule shows up here.</div></div>}
    {!loaded && <div className="card"><div className="empty">Loading agents…</div></div>}
  </section>;
}
