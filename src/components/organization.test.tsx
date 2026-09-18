// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { forgetMe, inviteCode, inviteLink, personLabel } from "../lib/org";
import { AgentActivity, JoinOrganization, Organization, RoomPeople } from "./organization";
import { ToastProvider } from "./toast";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  blobUrl: vi.fn(async () => "blob:icon"),
  ApiError: class ApiError extends Error {},
}));

const ME = { user_id: "u1", email: "ada@example.test", display_name: "Ada", created: 1 };
const ORG = { org_id: "o1", name: "Mangosteen", created: 1_760_000_000 };

describe("organization screens", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let routes: Record<string, unknown>;

  beforeEach(() => {
    forgetMe();
    routes = { "/users/me": ME };
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path in routes) return routes[path];
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  async function mount(node: JSX.Element) {
    await act(async () => { root.render(<ToastProvider>{node}</ToastProvider>); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
  }
  const button = (label: string, within: ParentNode = document.body) =>
    [...within.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  const click = async (node?: Element) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
  };

  it("offers to found an organization to somebody outside one", async () => {
    routes["/org"] = { org: null, membership: null };
    await mount(<Organization />);
    expect(host.textContent).toContain("You are not in an organization");
    expect(button("Create organization")).toBeDefined();
  });

  it("lets an admin approve a request and hand out an invite link", async () => {
    routes["/org"] = { org: ORG, membership: { role: "admin", status: "active", created: 1, joined: 1 } };
    routes["/org/members"] = { items: [
      { user_id: "u1", display_name: "Ada", role: "admin", status: "active", created: 1, joined: 1 },
      { user_id: "u2", display_name: "Bob", role: "member", status: "pending", created: 2 },
    ] };
    routes["/org/invites"] = { items: [] };
    await mount(<Organization />);
    expect(host.textContent).toContain("Waiting for approval");
    expect(host.textContent).toContain("1 member");

    vi.mocked(api.post).mockResolvedValue({});
    await click(button("Approve"));
    expect(api.post).toHaveBeenCalledWith("/org/members/u2/approve");

    vi.mocked(api.post).mockResolvedValue({ code: "secret-code", invite_id: "i1" });
    await click(button("Create invite link"));
    expect(document.body.textContent).toContain(inviteLink("secret-code"));
  });

  it("shows a member no admin controls", async () => {
    routes["/org"] = { org: ORG, membership: { role: "member", status: "active", created: 1, joined: 1 } };
    routes["/org/members"] = { items: [
      { user_id: "u1", display_name: "Ada", role: "member", status: "active", created: 1, joined: 1 },
    ] };
    await mount(<Organization />);
    expect(host.textContent).not.toContain("Invite links");
    expect(button("Rename")).toBeUndefined();
    expect(api.get).not.toHaveBeenCalledWith("/org/invites");
  });

  it("asks to join from an invite link", async () => {
    routes["/invites/abc"] = { org: ORG };
    routes["/org"] = { org: null, membership: null };
    await mount(<JoinOrganization code="abc" done={() => undefined} />);
    expect(host.textContent).toContain("You are invited to Mangosteen");
    vi.mocked(api.post).mockResolvedValue({ org: ORG, membership: { role: "member", status: "pending", created: 1 } });
    await click(button("Ask to join Mangosteen"));
    expect(api.post).toHaveBeenCalledWith("/invites/abc/accept");
    expect(host.textContent).toContain("Request sent to Mangosteen");
  });

  it("will not join a second organization", async () => {
    routes["/invites/abc"] = { org: ORG };
    routes["/org"] = { org: { org_id: "o2", name: "Elsewhere", created: 1 }, membership: { role: "member", status: "active", created: 1 } };
    await mount(<JoinOrganization code="abc" done={() => undefined} />);
    expect(host.textContent).toContain("You already belong to Elsewhere");
    expect(button("Ask to join Mangosteen")).toBeUndefined();
  });

  it("shows an agent's owner who asked it what, and where", async () => {
    routes["/agents/a1/activity?limit=200"] = { items: [
      {
        delivery_id: "d1", room_id: "r3", room_name: "launch", room_visible: true, thread_id: "t9",
        text: "@jeff print the environment", status: "completed", created: 1_760_000_000, source_agent_id: null,
        requested_by: { user_id: "u2", display_name: "Bob", is_owner: false },
      },
      {
        delivery_id: "d2", room_id: "r4", room_name: null, room_visible: false, thread_id: null,
        text: "@jeff hello", status: "completed", created: 1_759_000_000, source_agent_id: null,
        requested_by: { user_id: "u1", display_name: "Ada", is_owner: true },
      },
    ] };
    const opened: Array<[string, string | null]> = [];
    await mount(<AgentActivity agentId="a1" open={(room, thread) => opened.push([room, thread])} />);
    expect(host.textContent).toContain("Bob");
    expect(host.textContent).toContain("@jeff print the environment");
    expect(host.textContent).toContain("#launch");
    expect(host.textContent).toContain("Deleted room");
    expect(host.textContent).toContain("1 request from other people");
    // Only a conversation the owner can still see is offered.
    const opens = [...host.querySelectorAll("button")].filter((node) => node.textContent === "Open");
    expect(opens.length).toBe(1);
    await click(opens[0]);
    expect(opened).toEqual([["r3", "t9"]]);
  });
});

describe("the room everybody in an organization is in", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const ROOM = {
    room_id: "r0", name: "All members", is_default: true, org_id: "o1", owner_id: "u1",
    member_count: 2, agent_ids: [], created: 1, can_manage: true,
    members: [
      { user_id: "u1", display_name: "Ada", is_owner: true },
      { user_id: "u2", display_name: "Bob", is_owner: false },
    ],
    agents: [],
  };

  beforeEach(() => {
    forgetMe();
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/users/me") return ME;
      if (path === "/rooms/r0") return ROOM;
      if (path === "/org/members") return { items: [
        { user_id: "u1", display_name: "Ada", role: "admin", status: "active", created: 1, joined: 1 },
        { user_id: "u2", display_name: "Bob", role: "member", status: "active", created: 1, joined: 1 },
        { user_id: "u3", display_name: "Cy", role: "member", status: "active", created: 1, joined: 1 },
      ] };
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  it("is not edited a person at a time, but still takes your agents", async () => {
    await act(async () => {
      root.render(<ToastProvider><RoomPeople roomId="r0" ownAgents={[{ agent_id: "a1", name: "jeff" }]}
        onClose={() => undefined} changed={() => undefined} left={() => undefined} /></ToastProvider>);
    });
    await act(async () => { await Promise.resolve(); });
    const dialog = document.body.querySelector(".modal")!;
    expect(dialog.textContent).toContain("Everyone in the organization is in this room");
    // Even its owner, who may manage any other room, has nobody to remove or invite here.
    expect([...dialog.querySelectorAll("button")].some((node) => node.textContent === "Remove")).toBe(false);
    expect([...dialog.querySelectorAll("button")].some((node) => node.textContent === "Invite")).toBe(false);
    // Agents are still each person's own to bring in.
    expect([...dialog.querySelectorAll("option")].map((node) => node.textContent)).toContain("jeff");
  });
});

describe("inviteCode", () => {
  it("takes the code out of a link, however it arrived", () => {
    expect(inviteCode(inviteLink("abc-_09", { origin: "http://box:17000", pathname: "/" }))).toBe("abc-_09");
    expect(inviteCode("  abc-_09 ")).toBe("abc-_09");
    // As chat and mail hand it over: wrapped, or with a sentence's full stop on the end.
    expect(inviteCode("<http://box:17000/#join/abc-_09>")).toBe("abc-_09");
    expect(inviteCode("http://box:17000/#join/abc-_09.")).toBe("abc-_09");
  });
});

describe("personLabel", () => {
  it("calls the reader You and anybody else by name", () => {
    expect(personLabel("u1", "Ada", "u1")).toBe("You");
    expect(personLabel("u2", "Bob", "u1")).toBe("Bob");
    expect(personLabel("", "Bob", "u1")).toBe("You");
  });
});
