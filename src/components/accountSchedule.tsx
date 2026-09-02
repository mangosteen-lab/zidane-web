import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentSchedule, AgentTarget, ScheduleSummary, scheduleSupported } from "./agentSchedule";
import { api } from "../lib/api";
import { Icon } from "./icons";
import { Card, EmptyState, ErrorNotice, Metric, PageHeader, StatusBadge } from "./ui";
import { AgentAvatar, AgentIcon } from "../lib/agentIcon";
import { plural } from "../lib/format";

type FleetAgent = AgentTarget & { description?: string; agent_version?: string; icon?: AgentIcon | null };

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

/** The counts, once they are known — a collapsed card keeps the last ones it was told. */
function summaryLine(summary: ScheduleSummary | undefined): ReactNode {
  if (!summary) return <span className="muted small">Loading…</span>;
  if (!summary.total) return <span className="muted small">No tasks</span>;
  const paused = summary.total - summary.enabled;
  return <span className="muted small agent-counts">
    {plural(summary.total, "task")}
    {summary.running > 0 && <> · <b className="live-count">{summary.running} running</b></>}
    {paused > 0 && <> · {paused} paused</>}
    {summary.failing > 0 && <> · <b className="tone-danger">{summary.failing} failing</b></>}
  </span>;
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

  // The roster is what decides which cards exist and which of them poll: a new array on
  // every tick would remount that decision, and every card's relay with it.
  const seen = useRef("");
  const load = useCallback(async () => {
    try {
      const items = (await api.get<{ items: FleetAgent[] }>("/agents")).items;
      const fresh = JSON.stringify(items);
      if (fresh !== seen.current) { seen.current = fresh; setAgents(items); }
      setError(null);
    } catch (exception) { setError(exception); }
    finally { setLoaded(true); }
  }, []);
  // Presence decides which cards are live; the task lists poll themselves.
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 10_000);
    const wake = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", wake);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, [load]);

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

  return <section className="page">
    <PageHeader
      title="Schedule"
      description="Every registered agent's scheduled tasks, grouped by agent. Each list is read from the agent itself — runs happen there, silently, outside its chat capacity."
      actions={<>
        {readable.length > 1 && <button className="btn-secondary" onClick={() => setAll(!anyOpen)}>{anyOpen ? "Collapse all" : "Expand all"}</button>}
        <button className="btn-secondary btn-icon" onClick={load} title="Refresh" aria-label="Refresh"><Icon name="refresh" /></button>
      </>}
    />
    <ErrorNotice error={error} retry={() => void load()} title="Unable to load agents." />

    {readable.length > 0 && <div className="stat-grid schedule-stats">
      <Metric label="Agents" icon="agents" value={agents.length} />
      <Metric label="Reachable" icon="signal" value={readable.length} tone={readable.length ? "ok" : undefined} />
      <Metric label="Scheduled" icon="calendar" value={totals.tasks} />
      <Metric label="Running" icon="pulse" value={totals.running} tone={totals.running ? "live" : undefined} />
    </div>}

    {ordered.map((agent) => {
      const reason = unreadableReason(agent);
      const expanded = !reason && (open[agent.agent_id] ?? true);
      const heading = <div className="fleet-schedule-head grow">
        <button
          className="agent-toggle"
          onClick={() => setOpen({ ...open, [agent.agent_id]: !expanded })}
          disabled={Boolean(reason)}
          aria-expanded={expanded}
          title={reason ? undefined : expanded ? "Collapse this agent" : "Expand this agent"}
        >
          <Icon name="chevron" className="chevron" />
          <AgentAvatar agent={agent} size="sm" />
          <b>{agent.name}</b>
        </button>
        <StatusBadge tone={agent.online ? "ok" : "neutral"} label={agent.online ? "Online" : "Offline"} />
        {reason ? <span className="muted small">{reason}</span> : summaryLine(summaries[agent.agent_id])}
        <button className="btn-link push" onClick={() => manage(agent.agent_id)}>Open agent →</button>
      </div>;

      return <Card className="fleet-schedule-card" key={agent.agent_id} as="div">
        {expanded
          ? <AgentSchedule
              agent={agent}
              heading={heading}
              onSummary={reporterFor(agent.agent_id)}
              resume={resume && ((conversationId) => resume(agent.agent_id, conversationId))}
            />
          : <div className="spread schedule-head">{heading}</div>}
      </Card>;
    })}

    {loaded && !agents.length && <Card>
      <EmptyState
        icon="agents"
        title="No agents registered"
        blurb="Register an agent from the Account page, then its schedule shows up here."
      />
    </Card>}
    {!loaded && <Card><div className="skeleton-list"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div></Card>}
  </section>;
}
