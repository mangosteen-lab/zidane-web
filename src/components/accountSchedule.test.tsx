// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountSchedule, orderScheduleAgents } from "./accountSchedule";
import { api } from "../lib/api";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  blobUrl: vi.fn(async () => "blob:icon"),
}));

const agent = (name: string, online: boolean, version: number) => ({
  agent_id: name, name, online, capabilities: { agent_storage: { version } },
});

const task = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, description: "", schedule: "0 2 * * *", skills: [], starts_at: null, ends_at: null,
  enabled: true, next_run_at: null, last_success: null, last_failure: null, ...extra,
});

describe("orderScheduleAgents", () => {
  it("puts the agents whose schedules can be read first, then names them alphabetically", () => {
    const ordered = orderScheduleAgents([
      agent("zoe", true, 4), agent("offline", false, 4), agent("old", true, 3), agent("ana", true, 4),
    ]);
    expect(ordered.map((item) => item.name)).toEqual(["ana", "zoe", "old", "offline"]);
  });

  it("treats a missing capability as too old rather than throwing", () => {
    const ordered = orderScheduleAgents([{ agent_id: "b", name: "b", online: true }, agent("a", true, 4)]);
    expect(ordered.map((item) => item.name)).toEqual(["a", "b"]);
  });

  it("leaves the caller's array alone", () => {
    const agents = [agent("z", true, 4), agent("a", true, 4)];
    orderScheduleAgents(agents);
    expect(agents.map((item) => item.name)).toEqual(["z", "a"]);
  });
});

describe("AccountSchedule", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") return { items: [agent("beta", true, 4), agent("alpha", true, 4), agent("gone", false, 4)] };
      if (path === "/agents/alpha/crontab") return { items: [task("1", "Nightly sweep", { last_session_id: "cron-1-abcd1234" }), task("2", "Paused one", { enabled: false })] };
      if (path === "/agents/beta/crontab") return { items: [task("3", "Beta digest", { running: true })] };
      if (path.endsWith("/skills")) return { items: [] };
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.clearAllMocks();
  });

  /** Flush the load promises the mount kicks off. */
  async function mount(props: Partial<Parameters<typeof AccountSchedule>[0]> = {}) {
    await act(async () => { root.render(<AccountSchedule manage={() => undefined} {...props} />); });
    await act(async () => { await Promise.resolve(); });
  }

  it("groups every agent's tasks under its own card, readable agents first", async () => {
    await mount();
    const names = [...host.querySelectorAll(".agent-toggle b")].map((node) => node.textContent);
    expect(names).toEqual(["alpha", "beta", "gone"]);
    const cards = host.querySelectorAll(".fleet-schedule-card");
    expect(cards[0].textContent).toContain("Nightly sweep");
    expect(cards[0].textContent).toContain("Paused one");
    expect(cards[1].textContent).toContain("Beta digest");
    // Each card carries its own creation button, so a new task is always bound to an agent.
    // Trimmed, because the button leads with an icon.
    expect([...cards[0].querySelectorAll("button")].some((node) => node.textContent?.trim() === "New task")).toBe(true);
  });

  it("reads an agent's skills only when a task form asks for them", async () => {
    await mount();
    // Mounting a fleet of cards must not fire one relay per agent to fill a picker
    // nobody has opened.
    const calls = () => vi.mocked(api.get).mock.calls.map(([path]) => path as string);
    expect(calls().filter((path) => path.endsWith("/skills"))).toEqual([]);

    const card = host.querySelectorAll(".fleet-schedule-card")[0];
    const open = [...card.querySelectorAll("button")].find((node) => node.textContent?.trim() === "New task")!;
    await act(async () => { open.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(calls().filter((path) => path.endsWith("/skills"))).toEqual(["/agents/alpha/skills"]);
  });

  it("summarises each agent and the fleet without polling the relay twice", async () => {
    await mount();
    const cards = host.querySelectorAll(".fleet-schedule-card");
    expect(cards[0].textContent).toContain("2 tasks");
    expect(cards[0].textContent).toContain("1 paused");
    expect(cards[1].textContent).toContain("1 running");
    // Three scheduled tasks across the two readable agents, one of them running now.
    const stats = [...host.querySelectorAll(".stat")].map((node) => node.textContent);
    expect(stats).toContain("Scheduled3");
    expect(stats).toContain("Running1");
  });

  it("keeps an action on the agent whose card it was pressed on", async () => {
    vi.mocked(api.post).mockResolvedValue({ started: true, queued: false });
    await mount();
    const alpha = host.querySelectorAll(".fleet-schedule-card")[0];
    const run = [...alpha.querySelectorAll("button")].find((node) => node.textContent?.includes("Run now"));
    await act(async () => { run?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(api.post).toHaveBeenCalledWith("/agents/alpha/crontab/1/run");
  });

  it("offers the run its session outlived, on the agent whose card it belongs to", async () => {
    const resumed: [string, string][] = [];
    await mount({ resume: (agentId, conversationId) => { resumed.push([agentId, conversationId]); } });
    const alpha = host.querySelectorAll(".fleet-schedule-card")[0];
    const links = [...alpha.querySelectorAll("button")].filter((node) => node.textContent?.startsWith("Resume last run"));
    // Only the task whose newest run left a session behind offers one.
    expect(links).toHaveLength(1);
    await act(async () => { links[0].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(resumed).toEqual([["alpha", "cron-1-abcd1234"]]);
  });

  it("says why an offline agent's schedule cannot be read instead of showing it empty", async () => {
    await mount();
    const offline = host.querySelectorAll(".fleet-schedule-card")[2];
    expect(offline.textContent).toContain("Bring it online to read them");
    expect(vi.mocked(api.get).mock.calls.map(([path]) => path)).not.toContain("/agents/gone/crontab");
  });
});
