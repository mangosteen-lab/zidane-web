// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { Chat } from "./main";

vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  download: vi.fn(),
  isAuthenticated: () => true,
  login: vi.fn(), logout: vi.fn(), signup: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const AGENT = {
  agent_id: "a1", name: "jeff", agent_version: "1.0.0", description: "Dev agent",
  capacity: 2, status: "online", online: true, last_seen: 1_760_000_000, capabilities: {},
};
const TOPIC = {
  thread_id: "t1", agent_id: "a1", room_id: null, parent_message_id: "m1",
  title: "fix the flaky search test", status: "live", reply_count: 1,
  last_activity: 1_760_000_100, created: 1_760_000_000,
};
const OPENING = {
  message_id: "m1", author_type: "user", author_id: "u1",
  text: "fix the flaky search test", created: 1_760_000_000, thread: TOPIC,
};

describe("Chat", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let follows: unknown[] = [];

  beforeEach(() => {
    follows = [];
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/rooms") return { items: [{ room_id: "r1", name: "all agents", is_default: true }] };
      if (path === "/agents") return { items: [AGENT] };
      if (path === "/chat/activity") return { rooms: [], agents: [] };
      if (path === "/agents/a1/messages") return { items: [OPENING], pending: [] };
      if (path === "/rooms/r1/messages") return { items: [] };
      if (path === "/agents/a1/skills") return { items: [{ name: "pr-fill", description: "Fill in a pull request." }] };
      if (path === "/agents/a1/follow-ups") return { items: follows };
      if (path.startsWith("/agents/a1/events")) return { items: [] };
      if (path === "/threads/t1/messages") {
        return { thread: TOPIC, parent: OPENING, pending: [], items: [
          { message_id: "m2", author_type: "agent", author_id: "a1", text: "It races on the index refresh.", created: 1_760_000_100 },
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

  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(label));
  const click = async (node?: Element) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
  };
  const type = async (value: string) => {
    const box = host.querySelector("textarea")!;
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
