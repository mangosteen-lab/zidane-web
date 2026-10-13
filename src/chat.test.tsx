// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { Chat } from "./main";

vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  download: vi.fn(),
  blobUrl: vi.fn(async () => "blob:icon"),
  isAuthenticated: () => true,
  login: vi.fn(), logout: vi.fn(), signup: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const AGENT = {
  agent_id: "a1", name: "jeff", agent_version: "1.0.0", description: "Dev agent",
  capacity: 2, status: "online", online: true, last_seen: 1_760_000_000, capabilities: {},
  telemetry: { capacity_used: 1, llm: { provider: "anthropic", model: "claude-opus-4" } },
};
// A second agent with a skill the first does not have, so a menu that leaked across
// agents would be visible rather than merely possible.
const SECOND_AGENT = {
  agent_id: "a2", name: "deployer", agent_version: "1.0.0", description: "Release agent",
  capacity: 2, status: "online", online: true, last_seen: 1_760_000_000, capabilities: {},
  telemetry: { capacity_used: 0, llm: { provider: "anthropic", model: "claude-opus-4" } },
};
const TOPIC = {
  thread_id: "t1", agent_id: "a1", room_id: null, parent_message_id: "m1",
  title: "fix the flaky search test", status: "live", reply_count: 1,
  last_activity: 1_760_000_100, created: 1_760_000_000,
};
const SHARED_ROOM = {
  room_id: "r3", name: "launch", is_default: false, org_id: "o1", owner_id: "u2",
  member_count: 2, agent_ids: ["b1"], created: 1, can_manage: false,
  members: [
    { user_id: "u2", display_name: "Bob", is_owner: true },
    { user_id: "u1", display_name: "Ada", is_owner: false },
  ],
  agents: [{
    agent_id: "b1", name: "reviewer", description: "Bob's reviewer", icon: null, online: true,
    owner: { user_id: "u2", display_name: "Bob" }, added_by: "u2",
  }],
};
const OPENING = {
  message_id: "m1", author_type: "user", author_id: "u1",
  text: "fix the flaky search test", created: 1_760_000_000, thread: TOPIC,
};

describe("Chat", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let follows: unknown[] = [];
  // jsdom has no matchMedia, and the chat asks it whether there is room to open a
  // conversation beside its list. Narrow by default: a test that means the panel says so.
  let wide = false;
  let working = false;
  let events: unknown[] = [];

  beforeEach(() => {
    follows = [];
    wide = false;
    working = false;
    events = [];
    window.matchMedia = ((query: string) => ({
      media: query, matches: wide, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/rooms") return { items: [
        { room_id: "r1", name: "all agents", is_default: true },
        { room_id: "r2", name: "release-train", is_default: false },
        { room_id: "r3", name: "launch", is_default: false, org_id: "o1", owner_id: "u2", member_count: 2, agent_ids: ["b1"] },
      ] };
      if (path === "/users/me") return { user_id: "u1", email: "ada@example.test", display_name: "Ada", created: 1 };
      if (path === "/org") return { org: { org_id: "o1", name: "Mangosteen", created: 1 }, membership: { role: "member", status: "active", created: 1 } };
      if (path === "/org/members") return { items: [] };
      if (path === "/rooms/r3") return SHARED_ROOM;
      if (path === "/rooms/r3/messages") return { items: [
        { message_id: "m9", author_type: "user", author_id: "u2", author_name: "Bob", text: "@reviewer look at the launch checklist", created: 1_760_000_000 },
      ], working: [] };
      if (path === "/agents") return { items: [{ ...AGENT, working }, SECOND_AGENT] };
      if (path === "/agents/a2/skills") return { items: [{ name: "deploy-prod", description: "Ship it." }] };
      if (path === "/agents/a2/messages") return { items: [], pending: [] };
      if (path === "/agents/a2/follow-ups") return { items: [] };
      if (path === "/chat/activity") return { rooms: [], agents: [] };
      if (path === "/agents/a1/messages") return { items: [OPENING], pending: [] };
      if (path === "/rooms/r1/messages") return { items: [] };
      if (path === "/rooms/r2/messages") return { items: [] };
      if (path === "/agents/a1/skills") return { items: [{ name: "pr-fill", description: "Fill in a pull request." }] };
      if (path === "/agents/a1/follow-ups") return { items: follows };
      if (path.startsWith("/agents/a1/events")) return { items: events };
      if (path === "/threads/t1/messages") {
        return { thread: TOPIC, parent: OPENING, pending: [], items: [
          { message_id: "m2", author_type: "agent", author_id: "a1", text: "It races on the index refresh.", created: 1_760_000_100 },
          {
            message_id: "m3", author_type: "user", author_id: "u1", author_name: "Ada",
            text: "@jeff can you take that one?", created: 1_760_000_200,
            // The agent marked what it picked up, and has not answered yet.
            reactions: { "\u{1F440}": [{ id: "a1", name: "jeff", kind: "agent" }] },
          },
        ] };
      }
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  async function mount(props: Partial<Parameters<typeof Chat>[0]> = {}) {
    await act(async () => { root.render(<Chat manage={() => undefined} {...props} />); });
    await act(async () => { await Promise.resolve(); });
  }

  const button = (label: string, within: ParentNode = host) =>
    [...within.querySelectorAll("button")].find((node) => node.textContent?.includes(label));
  /** The conversation panel, when one is open beside the list. */
  const panel = () => host.querySelector(".chat-thread") as HTMLElement | null;
  const click = async (node?: Element) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
  };
  // React makes onMouseEnter/onMouseLeave out of delegated mouseover/mouseout, so that
  // is what a test has to dispatch — a bare "mouseenter" never reaches a React handler.
  const hover = async (node: Element) => {
    await act(async () => { node.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
  };
  const unhover = async (node: Element) => {
    await act(async () => {
      node.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    });
  };
  const type = async (value: string, within: ParentNode = host) => {
    const box = within.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return box;
  };

  it("lists a direct conversation as a topic rather than a running transcript", async () => {
    await mount({ open: { agentId: "a1" } });
    expect(host.textContent).toContain("fix the flaky search test");
    // The exchange itself is behind the row, which says how much is in there.
    expect(host.textContent).toContain("1 reply");
    expect(host.textContent).not.toContain("It races on the index refresh.");
  });

  it("sending from the list starts a conversation, and the reply lands inside it", async () => {
    vi.mocked(api.post).mockResolvedValue({ ...TOPIC, thread_id: "t1", message_id: "m1" });
    await mount({ open: { agentId: "a1" } });
    await type("look at the flaky search test");
    await click(button("Send"));
    // A new conversation is a thread from its first word, not a message on the stream.
    expect(api.post).toHaveBeenCalledWith("/agents/a1/topics", { text: "look at the flaky search test" });
    // …and the view follows it into that conversation.
    expect(host.textContent).toContain("It races on the index refresh.");
  });

  it("replies stay in the conversation that was opened", async () => {
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    expect(host.textContent).toContain("It races on the index refresh.");
    vi.mocked(api.post).mockResolvedValue({ accepted: true });
    await type("why only on CI?");
    await click(button("Send"));
    expect(api.post).toHaveBeenCalledWith("/threads/t1/messages", { text: "why only on CI?" });
  });

  it("opens a conversation beside its list, and closes it again", async () => {
    wide = true;
    await mount({ open: { agentId: "a1" } });
    // Nothing is open yet: the list is the whole pane, and the reply is not on it.
    expect(panel()).toBeNull();
    expect(host.textContent).not.toContain("It races on the index refresh.");

    await click(button("1 reply"));
    const thread = panel()!;
    expect(thread).not.toBeNull();
    // The conversation is in the panel; the list it came from is still there beside it.
    expect(thread.textContent).toContain("It races on the index refresh.");
    expect(host.querySelector(".chat-shell")!.className).toContain("with-thread");
    expect(host.querySelectorAll(".chat-main").length).toBe(2);
    // …with the row it belongs to marked, so the list still says where you are.
    expect(host.querySelector(".chat-msg.open")).not.toBeNull();

    // Replying goes to the conversation, not to the list's composer beside it.
    vi.mocked(api.post).mockResolvedValue({ accepted: true });
    await type("why only on CI?", thread);
    await click(button("Send", thread));
    expect(api.post).toHaveBeenCalledWith("/threads/t1/messages", { text: "why only on CI?" });

    await click([...thread.querySelectorAll("button")].find((node) => node.getAttribute("aria-label") === "Close conversation"));
    expect(panel()).toBeNull();
    expect(host.querySelector(".chat-msg.open")).toBeNull();
  });

  it("covers the pane, with a way back, when there is no room beside the list", async () => {
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    expect(panel()).toBeNull();
    expect(host.querySelectorAll(".chat-main").length).toBe(1);
    expect([...host.querySelectorAll("button")].some((node) => node.getAttribute("aria-label") === "All conversations")).toBe(true);
  });

  it("counts a conversation's replies against its room, and reads them when it is opened", async () => {
    localStorage.clear();
    vi.mocked(api.put).mockResolvedValue({});
    const unread = {
      rooms: [{ room_id: "r1", messages: 0, last_message_at: null, newest: null, mention: false }],
      agents: [{ agent_id: "a1", messages: 0, last_message_at: null, newest: null, mention: false }],
      threads: [{
        thread_id: "t1", agent_id: "a1", room_id: null, title: "fix the flaky search test",
        status: "live", messages: 2, last_message_at: 1_760_000_100, working: false, mention: false,
        newest: {
          author_type: "agent", author_name: "jeff", kind: null, outcome: null,
          text: "It races on the index refresh.", created: 1_760_000_100,
        },
      }],
      // Read state is the account's: this browser has never seen any of it.
      read: {},
    };
    const base = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path: string) =>
      path === "/chat/activity" ? unread : base(path));
    await mount({ open: { agentId: "a1" } });

    // Looking at the agent's list of topics is not reading the replies inside them, so
    // the badge stays on the row that leads to them.
    const row = [...host.querySelectorAll(".rail-item")].find((node) => node.textContent?.includes("jeff"))!;
    expect(row.querySelector(".unread")!.textContent).toBe("2");

    await click(button("1 reply"));
    // Opening the conversation reads it — for the account, not only for this browser.
    expect(api.put).toHaveBeenCalledWith("/chat/read", { marks: { "thread:t1": 2 } });
    expect(row.querySelector(".unread")).toBeNull();
  });

  it("takes the account's read state over its own, so a second browser agrees", async () => {
    localStorage.clear();
    const base = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path: string) => path === "/chat/activity"
      ? {
        rooms: [{ room_id: "r1", messages: 5, last_message_at: 1, newest: null, mention: false }],
        agents: [{ agent_id: "a1", messages: 0, last_message_at: null, newest: null, mention: false }],
        threads: [],
        // Read on another machine; nothing in this browser knows about it.
        read: { "room:r1": 5 },
      }
      : base(path));
    await mount({ open: { agentId: "a1" } });
    const row = [...host.querySelectorAll(".rail-item")].find((node) => node.textContent?.includes("all agents"))!;
    expect(row.querySelector(".unread")).toBeNull();
  });

  it("opens on an inbox that says what to read first, across every conversation", async () => {
    localStorage.clear();
    vi.mocked(api.put).mockResolvedValue({});
    const base = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path: string) => path === "/chat/activity"
      ? {
        rooms: [{ room_id: "r1", messages: 0, last_message_at: null, newest: null, mention: false }],
        agents: [{
          agent_id: "a2", messages: 1, last_message_at: 1_760_000_900, mention: false,
          newest: {
            author_type: "agent", author_name: "deployer", kind: "task_report", outcome: "error",
            text: "Scheduled task “Reindex” failed.", created: 1_760_000_900,
          },
        }, { agent_id: "a1", messages: 0, last_message_at: null, newest: null, mention: false }],
        threads: [{
          thread_id: "t1", agent_id: "a1", room_id: null, title: "fix the flaky search test",
          status: "live", messages: 2, last_message_at: 1_760_000_100, working: false, mention: false,
          newest: {
            author_type: "agent", author_name: "jeff", kind: null, outcome: null,
            text: "It races on the index refresh.", created: 1_760_000_100,
          },
        }],
        read: {},
      }
      : base(path));
    await mount();

    // No room picked and none needed: what is new is the landing view.
    const headings = [...host.querySelectorAll(".inbox-heading")].map((node) => node.textContent);
    expect(headings[0]).toContain("Needs you");
    const rows = [...host.querySelectorAll(".inbox-row")];
    // A failed run sits above an ordinary reply, whichever conversation each is in.
    expect(rows[0].textContent).toContain("Scheduled task “Reindex” failed.");
    expect(rows[0].textContent).toContain("deployer");
    expect(rows[1].textContent).toContain("fix the flaky search test");
    // Each row says where it came from, because the list crosses every conversation.
    expect(rows[1].textContent).toContain("jeff");
    // The rail counts all of it in one badge.
    const inboxRow = host.querySelector(".rail-inbox")!;
    expect(inboxRow.querySelector(".unread")!.textContent).toBe("3");

    // Following a row reads that conversation and opens it — and leaves the row in
    // place, read, rather than pulling it out from under the pointer.
    await click(rows[1]);
    expect(api.put).toHaveBeenCalledWith("/chat/read", { marks: { "thread:t1": 2 } });
    expect(host.textContent).toContain("It races on the index refresh.");
  });

  it("marks everything in the inbox read in one go", async () => {
    localStorage.clear();
    vi.mocked(api.put).mockResolvedValue({});
    const base = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path: string) => path === "/chat/activity"
      ? {
        rooms: [{ room_id: "r2", messages: 4, last_message_at: 1_760_000_050, mention: false,
          newest: {
            author_type: "user", author_name: "Bob", kind: null, outcome: null,
            text: "shipping at four", created: 1_760_000_050,
          } }],
        agents: [],
        threads: [{
          thread_id: "t1", agent_id: "a1", room_id: null, title: "fix the flaky search test",
          status: "live", messages: 2, last_message_at: 1_760_000_100, working: false, mention: false,
          newest: {
            author_type: "agent", author_name: "jeff", kind: null, outcome: null,
            text: "It races on the index refresh.", created: 1_760_000_100,
          },
        }],
        read: {},
      }
      : base(path));
    await mount();
    await click(button("Mark all read"));
    expect(api.put).toHaveBeenCalledWith("/chat/read", { marks: { "room:r2": 4, "thread:t1": 2 } });
    expect(host.querySelector(".rail-inbox")!.querySelector(".unread")).toBeNull();
  });

  it("draws a reply the provider refused as an event, not as something the agent said", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/rooms") return { items: [{ room_id: "r1", name: "all agents", is_default: true }] };
      if (path === "/agents") return { items: [AGENT, SECOND_AGENT] };
      if (path === "/chat/activity") return { rooms: [], agents: [] };
      if (path === "/agents/a1/messages") return { items: [OPENING], pending: [] };
      if (path === "/agents/a1/skills") return { items: [] };
      if (path === "/agents/a1/follow-ups") return { items: [] };
      if (path.startsWith("/agents/a1/events")) return { items: [] };
      if (path === "/threads/t1/messages") {
        return { thread: TOPIC, parent: OPENING, pending: [], items: [{
          message_id: "m9", author_type: "agent", author_id: "a1", created: 1_760_000_300,
          kind: "prompt_failed", outcome: "error", subject: "rate_limit", duration: "",
          text: "The model provider is rate-limiting this agent.\n\nWaiting and asking again usually works.\n\n429 Too Many Requests",
        }] };
      }
      throw new Error(`unexpected ${path}`);
    });
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    const event = host.querySelector(".task-event")!;
    // The card names the limit rather than making a reader parse a status line, and it
    // is marked failed — this is the thing you scan a quiet conversation for.
    expect(event.className).toContain("bad");
    expect(event.textContent).toContain("Rate limited by the model provider");
    expect(event.textContent).toContain("429 Too Many Requests");
    // Nobody said it, so the provider's words sit inside the card rather than loose in
    // the transcript as a turn the agent took.
    expect(event.querySelector(".chat-text")?.textContent).toContain("429 Too Many Requests");
    expect([...host.querySelectorAll(".chat-text")].filter(
      (node) => node.textContent?.includes("429") && !node.closest(".task-event"),
    )).toEqual([]);
  });

  it("says which agent is working, in the list and in the conversation", async () => {
    working = true;
    wide = true;
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    // In the rail, in words: the dot alone is a hint, and a tooltip is not an answer.
    const row = [...host.querySelectorAll(".rail-item")].find((node) => node.textContent?.includes("jeff"))!;
    expect(row.textContent).toContain("Working…");
    expect(row.querySelector(".dot.tone-accent.pulsing")).not.toBeNull();
    // …and on the conversation waiting for the reply.
    expect(panel()!.querySelector(".status-working")!.textContent).toContain("Working…");
  });

  it("says nothing of the sort when the agent is merely online", async () => {
    wide = true;
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    expect(host.textContent).not.toContain("Working…");
    expect(host.querySelector(".dot.tone-accent")).toBeNull();
  });

  it("deletes a room, and leaves the default one alone", async () => {
    await mount();
    // The default room is what the rail lands on, and it has nothing to delete: it is
    // recreated the moment it is missing.
    expect(host.textContent).toContain("all agents");
    expect([...host.querySelectorAll("button")].some((node) => node.getAttribute("aria-haspopup") === "menu")).toBe(false);

    await click([...host.querySelectorAll(".rail-item")].find((node) => node.textContent?.includes("release-train")));
    await click([...host.querySelectorAll("button")].find((node) => node.getAttribute("aria-haspopup") === "menu"));
    await click(button("Delete room…"));
    vi.mocked(api.del).mockResolvedValue({ deleted: true });
    await click(button("Delete room", host.ownerDocument.body));
    expect(api.del).toHaveBeenCalledWith("/rooms/r2");
    // Gone from the rail at once, and the view falls back to the default room.
    expect(host.textContent).not.toContain("release-train");
    expect(host.textContent).toContain("all agents");
  });

  it("completes a $command from the skills the agent has installed", async () => {
    await mount({ open: { agentId: "a1" } });
    const box = await type("$pr");
    await act(async () => {
      box.setSelectionRange(3, 3);
      box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const option = [...host.querySelectorAll(".mention-menu button")];
    expect(option.map((node) => node.textContent)).toEqual(["$pr-fillFill in a pull request."]);
    await act(async () => { option[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(host.querySelector("textarea")!.value).toBe("$pr-fill ");
  });

  it("offers only the skills the agent being talked to actually has", async () => {
    await mount({ open: { agentId: "a1" } });
    const box = await type("$");
    await act(async () => {
      box.setSelectionRange(1, 1);
      box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const shown = [...host.querySelectorAll(".mention-menu button")].map((node) => node.textContent ?? "");
    // `deploy-prod` belongs to the other agent. Offering it here proposes a command this
    // agent will not resolve, and reads as a capability it does not have.
    expect(shown.some((label) => label.includes("pr-fill"))).toBe(true);
    expect(shown.some((label) => label.includes("deploy-prod"))).toBe(false);
    expect(api.get).not.toHaveBeenCalledWith("/agents/a2/skills");
  });

  it("offers every agent's skills in a room, because no agent is named yet", async () => {
    // A command is only a command as the *first* token of a message, and the `@mention`
    // that picks an agent comes after it — so at the moment `$` is typed there is no
    // target to filter by, and the union is the only answer available. Recorded here
    // because it reads like the leak it is not: in a direct conversation the same menu
    // is scoped to one agent (see the test above). Opened on a room rather than on the
    // inbox, which is where chat lands when a link does not say otherwise.
    await mount({ open: { roomId: "r1" } });
    const box = await type("$");
    await act(async () => {
      box.setSelectionRange(1, 1);
      box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const shown = [...host.querySelectorAll(".mention-menu button")].map((node) => node.textContent ?? "");
    expect(shown.join(" ")).toContain("pr-fill");
    expect(shown.join(" ")).toContain("deploy-prod");
  });

  it("shows that the agent is coming back to this conversation, and can be called off", async () => {
    follows = [{
      id: "w1", conversation_id: "t1", note: "build 42 at https://ci.example.test/42",
      minutes: 15, due_at: Date.now() + 8 * 60_000, attempts: 2,
    }];
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    expect(host.textContent).toContain("Checking back in 8 min");

    vi.mocked(api.del).mockResolvedValue({ cancelled: true });
    await click([...host.querySelectorAll("button")].find((node) => node.textContent === "Stop"));
    expect(api.del).toHaveBeenCalledWith("/agents/a1/follow-ups/t1");
    // Gone from the header the moment it is called off, not on the next poll.
    expect(host.textContent).not.toContain("Checking back");
  });

  it("says nothing about a watch on a conversation that has none", async () => {
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    expect(host.textContent).not.toContain("Checking back");
  });

  it("offers the built-in commands on a backslash, which need no skill installed", async () => {
    await mount({ open: { agentId: "a1" } });
    const box = await type("\\w");
    await act(async () => {
      box.setSelectionRange(2, 2);
      box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect([...host.querySelectorAll(".mention-menu .name")].map((node) => node.textContent)).toEqual(["\\watch"]);
  });

  it("shows the agent's details on hover in the rail, and manages it from there", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const managed: string[] = [];
      await mount({ open: { agentId: "a1" }, manage: (id: string) => { managed.push(id); } });
      const row = [...host.querySelectorAll(".rail-item")].find((node) => node.textContent?.includes("jeff"))!;
      // Nothing appears under a pointer that is only passing through.
      await hover(row);
      expect(host.querySelector(".agent-hovercard")).toBeNull();
      await unhover(row);
      await act(async () => { vi.advanceTimersByTime(600); });
      expect(host.querySelector(".agent-hovercard")).toBeNull();

      await hover(row);
      await act(async () => { vi.advanceTimersByTime(400); });
      const card = host.querySelector(".agent-hovercard")!;
      expect(card).not.toBeNull();
      expect(card.textContent).toContain("Dev agent");
      expect(card.textContent).toContain("claude-opus-4");
      expect(card.textContent).toContain("1 / 2");

      // Leaving the row does not snatch the card away before the pointer reaches it.
      await unhover(row);
      await hover(card);
      await act(async () => { vi.advanceTimersByTime(400); });
      expect(host.querySelector(".agent-hovercard")).not.toBeNull();

      await click([...card.querySelectorAll("button")].find((node) => node.textContent?.includes("Manage")));
      expect(managed).toEqual(["a1"]);
      expect(host.querySelector(".agent-hovercard")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the same card from the agent's name inside a conversation", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const managed: string[] = [];
      await mount({ open: { agentId: "a1", threadId: "t1" }, manage: (id: string) => { managed.push(id); } });
      // The agent's own turn is hoverable; what the account wrote is not.
      const names = [...host.querySelectorAll(".chat-author")];
      expect(names.map((node) => node.textContent)).toEqual(["You", "jeff", "You"]);
      expect(names[0].className).not.toContain("chat-identity");

      await hover(names[1]);
      await act(async () => { vi.advanceTimersByTime(400); });
      const card = host.querySelector(".agent-hovercard")!;
      expect(card.textContent).toContain("Dev agent");
      expect(card.textContent).toContain("claude-opus-4");

      await click([...card.querySelectorAll("button")].find((node) => node.textContent?.includes("Manage")));
      expect(managed).toEqual(["a1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("in a shared room, names who wrote what and mentions only the agents added to it", async () => {
    await mount({ open: { roomId: "r3" } });
    expect(host.querySelector(".rail-shared")).not.toBeNull();
    expect(host.textContent).toContain("Shared");
    expect(host.textContent).toContain("2 members · 1 agent");
    // Somebody else wrote this, so it is theirs and not "You".
    expect([...host.querySelectorAll(".chat-author")].map((node) => node.textContent)).toEqual(["Bob"]);
    // Only the room's owner or an admin may delete it.
    expect([...host.querySelectorAll("button")].some((node) => node.getAttribute("aria-haspopup") === "menu")).toBe(false);

    const box = await type("@");
    await act(async () => {
      box.setSelectionRange(1, 1);
      box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    // Bob's agent is in the room; Ada's own jeff was never added, so it is not offered.
    // The people in the room are mentionable too — writing to somebody is not dispatch.
    expect([...host.querySelectorAll(".mention-menu .name")].map((node) => node.textContent)).toEqual(["@all", "@reviewer", "@Bob", "@Ada"]);
    expect([...host.querySelectorAll(".mention-menu .hint")].map((node) => node.textContent)).toEqual(["every agent", "online", "in this room", "in this room"]);

    await click(button("People & agents"));
    const dialog = host.ownerDocument.body.querySelector(".modal")!;
    expect(dialog.textContent).toContain("Bob");
    expect(dialog.textContent).toContain("@reviewer");
    expect(dialog.textContent).toContain("Bob's");
    // Ada can bring in her own agent, and nobody else's.
    expect([...dialog.querySelectorAll("option")].map((node) => node.textContent)).toContain("jeff");
  });

  it("opens the agent's card from its name in a message, and says it picked one up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const managed: string[] = [];
      await mount({ open: { agentId: "a1", threadId: "t1" }, manage: (id: string) => { managed.push(id); } });

      // The mark the agent put on the message it is working on, named in words too.
      const mark = host.querySelector(".reaction")!;
      expect(mark.textContent).toContain("\u{1F440}");
      expect(mark.getAttribute("title")).toBe("jeff is working on this — press to add yours");
      // Pressing it says so as the reader, beside what the agent said.
      vi.mocked(api.post).mockResolvedValue({
        message_id: "m3",
        reactions: {
          "\u{1F440}": [{ id: "a1", name: "jeff", kind: "agent" }],
          "\u{1F44D}": [{ id: "u1", name: "Ada", kind: "user" }],
        },
      });
      await click(mark);
      expect(api.post).toHaveBeenCalledWith("/messages/m3/reactions", { emoji: "\u{1F440}" });
      const mine = [...host.querySelectorAll(".reaction")].find((node) => node.textContent?.includes("\u{1F44D}"))!;
      expect(mine.className).toContain("mine");

      // The same card the rail and the author line open, from the mention in the text.
      const mention = [...host.querySelectorAll(".mention")].find((node) => node.textContent === "@jeff")!;
      expect(mention).not.toBeUndefined();
      await hover(mention);
      await act(async () => { vi.advanceTimersByTime(400); });
      const card = host.querySelector(".agent-hovercard")!;
      expect(card.textContent).toContain("Dev agent");
      await click([...card.querySelectorAll("button")].find((node) => node.textContent?.includes("Manage")));
      expect(managed).toEqual(["a1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says what it knows about somebody else's agent, and about a person", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await mount({ open: { roomId: "r3" } });
      // Bob's agent: name, presence and description, with no telemetry to read and no
      // page to manage it on — it is not this account's agent.
      const mention = [...host.querySelectorAll(".mention")].find((node) => node.textContent === "@reviewer")!;
      await hover(mention);
      await act(async () => { vi.advanceTimersByTime(400); });
      let card = host.querySelector(".agent-hovercard")!;
      expect(card.textContent).toContain("reviewer");
      expect(card.textContent).toContain("Bob's reviewer");
      expect(card.textContent).toContain("Online");
      expect(card.textContent).toContain("Bob");
      expect([...card.querySelectorAll("button")].some((node) => node.textContent?.includes("Manage"))).toBe(false);
      expect(card.textContent).not.toContain("CPU");
      await unhover(mention);
      await act(async () => { vi.advanceTimersByTime(400); });

      // And the person who wrote the message: who they are, and what is theirs here.
      const author = [...host.querySelectorAll(".chat-author")].find((node) => node.textContent === "Bob")!;
      await hover(author);
      await act(async () => { vi.advanceTimersByTime(400); });
      card = host.querySelector(".agent-hovercard")!;
      expect(card.textContent).toContain("Bob");
      expect(card.textContent).toContain("Room owner");
      expect(card.textContent).toContain("@reviewer");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says what a long run is doing, and when it has gone quiet", async () => {
    // A run that has said nothing for a while: the last tool step is the only evidence
    // it is alive, and the spinner alone could not be told from a run that had died.
    const started = Date.now() / 1000 - 254;
    events = [
      { type: "PROMPT_SENT", delivery_id: "d9", conversation_id: "t1", text: "why only on CI?", created: started },
      { type: "PROMPT_EVENT", delivery_id: "d9", conversation_id: "t1", event: "tool", detail: { toolName: "read" }, created: started + 4 },
      { type: "PROMPT_EVENT", delivery_id: "d9", conversation_id: "t1", event: "tool", detail: { toolName: "bash" }, created: started + 40 },
    ];
    await mount({ open: { agentId: "a1", threadId: "t1" } });

    const line = host.querySelector(".working-line")!;
    expect(line).not.toBeNull();
    expect(line.textContent).toContain("Working");
    // How long it has been going, which step it is on, and that something is happening.
    expect(line.textContent).toMatch(/4m \d+s/);
    expect(line.textContent).toContain("bash");
    expect(line.textContent).toContain("2 steps");
    // Nothing for three and a half minutes: said out loud rather than left to a spinner.
    expect(line.className).toContain("quiet");
    expect(line.textContent).toContain("nothing for");
  });

  it("says when the agent went away mid-run, rather than spinning for ever", async () => {
    const started = Date.now() / 1000 - 30;
    events = [
      { type: "PROMPT_SENT", delivery_id: "d9", conversation_id: "t1", text: "why only on CI?", created: started },
      { type: "PROMPT_EVENT", delivery_id: "d9", conversation_id: "t1", event: "tool", detail: { toolName: "bash" }, created: started + 2 },
    ];
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") return { items: [{ ...AGENT, online: false, status: "offline" }] };
      if (path.startsWith("/agents/a1/events")) return { items: events };
      if (path === "/rooms") return { items: [{ room_id: "r1", name: "all agents", is_default: true }] };
      if (path === "/users/me") return { user_id: "u1", email: "ada@example.test", display_name: "Ada", created: 1 };
      if (path === "/org") return { org: null, membership: null };
      if (path === "/chat/activity") return { rooms: [], agents: [] };
      if (path === "/agents/a1/skills") return { items: [] };
      if (path === "/agents/a1/follow-ups") return { items: [] };
      if (path === "/threads/t1/messages") return { thread: TOPIC, parent: OPENING, pending: [], items: [] };
      throw new Error(`unexpected ${path}`);
    });
    await mount({ open: { agentId: "a1", threadId: "t1" } });
    const line = host.querySelector(".working-line")!;
    expect(line.className).toContain("bad");
    expect(line.textContent).toContain("jeff disconnected while working");
    expect(line.textContent).toContain("will not arrive unless it reconnects");
  });

  it("keeps the two sigils apart: a dollar offers skills, never a built-in", async () => {
    await mount({ open: { agentId: "a1" } });
    const box = await type("$w");
    await act(async () => {
      box.setSelectionRange(2, 2);
      box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    // `$watch` would mean a skill called `watch`, and this agent has none.
    expect(host.querySelectorAll(".mention-menu .name").length).toBe(0);
  });
});
