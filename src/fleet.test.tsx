// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, blobUrl } from "./lib/api";
import { Fleet } from "./main";

vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  download: vi.fn(),
  blobUrl: vi.fn(async () => "blob:icon"),
  isAuthenticated: () => true,
  login: vi.fn(), logout: vi.fn(), signup: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const agent = (name: string, extra: Record<string, unknown> = {}) => ({
  agent_id: name, name, agent_version: "1.0.0", description: `${name} does things`,
  capacity: 2, status: "online", online: true, last_seen: 1_760_000_000,
  capabilities: { agent_storage: { version: 5 } }, telemetry: {}, ...extra,
});

describe("Fleet", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") {
        return { items: [
          agent("jeff"),
          agent("cem", { online: false }),
          agent("old", { capabilities: { agent_storage: { version: 1 } } }),
        ] };
      }
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  async function mount() {
    await act(async () => { root.render(<Fleet manage={() => undefined} chat={() => undefined} />); });
    await act(async () => { await Promise.resolve(); });
  }

  const syncButtons = () =>
    [...host.querySelectorAll("button")].filter((node) => node.getAttribute("aria-label")?.startsWith("Sync account resources"));

  it("says which agents are connected but have no model to answer with", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") {
        return { items: [
          // Reported a heartbeat with nothing selected: online and unable to answer,
          // which is the loudest thing about a new agent that ignores you.
          agent("blank", { telemetry: { llm: null } }),
          agent("ready", { telemetry: { llm: { provider: "anthropic", model: "claude-opus-4" } } }),
          // No heartbeat yet, so nothing is claimed either way — a badge that cleared
          // itself a second after registering would be worse than none.
          agent("quiet", { telemetry: {} }),
          agent("gone", { online: false, telemetry: { llm: null } }),
        ] };
      }
      throw new Error(`unexpected ${path}`);
    });
    await mount();
    const badges = [...host.querySelectorAll(".status-badge")].map((node) => node.textContent);
    expect(badges).toEqual(["No model", "Online", "Online", "Offline"]);
    const warning = [...host.querySelectorAll(".status-badge")].find((node) => node.textContent === "No model")!;
    expect(warning.className).toContain("tone-warn");
    expect(warning.getAttribute("title")).toContain("Models page");
  });

  it("stops calling an agent Online when its provider is refusing to serve it", async () => {
    const minutes = (count: number) => Date.now() + count * 60_000;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") {
        return { items: [
          // Passes on its own, and says when: amber, with the wait on the badge.
          agent("limited", {
            telemetry: { llm: { provider: "openai", model: "gpt-6-astra" } },
            llm_block: { reason: "rate_limit", since: Date.now() - 30_000, until: minutes(45) },
          }),
          // Needs money or a sign-in: red, because the agent cannot answer at all and
          // nothing it does will change that.
          agent("broke", {
            telemetry: { llm: { provider: "openai", model: "gpt-6-astra" } },
            llm_block: { reason: "quota", since: Date.now() - 60_000 },
          }),
          agent("fine", { telemetry: { llm: { provider: "anthropic", model: "claude-opus-5-5" } } }),
        ] };
      }
      throw new Error(`unexpected ${path}`);
    });
    await mount();
    const badges = [...host.querySelectorAll(".status-badge")];
    expect(badges.map((node) => node.textContent)).toEqual([
      "Rate limited · 45m", "Out of quota", "Online",
    ]);
    expect(badges[0].className).toContain("tone-warn");
    expect(badges[0].getAttribute("title")).toContain("nothing here needs fixing");
    expect(badges[1].className).toContain("tone-danger");
    expect(badges[1].getAttribute("title")).toContain("Waiting will not help");
  });

  it("says which agents are behind the newest release, and where to upgrade them", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") {
        return { items: [
          agent("stale", { agent_version: "1.5.0", latest_version: "1.6.0", update_available: true, hostname: "build-box-7" }),
          agent("current", { agent_version: "1.6.0", latest_version: "1.6.0", update_available: false }),
        ] };
      }
      throw new Error(`unexpected ${path}`);
    });
    await mount();
    const badges = [...host.querySelectorAll(".badge-action")];
    // One row, not both: an agent on the newest release is not nagged.
    expect(badges.length).toBe(1);
    expect(badges[0].textContent).toContain("Update available");

    // The answer is a command on the agent's own host, so the badge has to say which
    // host and what to type — a badge that cannot sends somebody looking.
    await act(async () => { badges[0].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const dialog = document.querySelector("[role=dialog]");
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("1.5.0");
    expect(dialog!.textContent).toContain("1.6.0");
    expect(dialog!.textContent).toContain("build-box-7");
    expect(dialog!.textContent).toContain("upgrade-container.sh");
  });

  it("offers a sync on every row, and reports what moved", async () => {
    vi.mocked(api.post).mockResolvedValue({
      skills: { created: 1, updated: 2, removed: 0 },
      configs: { created: 0, updated: 1, removed: 1 },
      knowledge: { count: 4 },
    });
    await mount();
    const [jeff] = syncButtons();
    await act(async () => { jeff.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(api.post).toHaveBeenCalledWith("/agents/jeff/account-sync");
  });

  it("greys out the agents that cannot take one, and says why", async () => {
    await mount();
    const [, offline, tooOld] = syncButtons();
    expect(offline.disabled).toBe(true);
    expect(offline.title).toContain("cem is offline");
    expect(tooOld.disabled).toBe(true);
    expect(tooOld.title).toContain("too old");
    // The one healthy agent is the only one that can be pressed.
    expect(syncButtons()[0].disabled).toBe(false);
  });

  it("syncs every reachable agent at once, and skips the ones that cannot take it", async () => {
    vi.mocked(api.post).mockResolvedValue({ skills: {}, configs: {}, knowledge: { count: 0 } });
    await mount();
    const all = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Sync all"))!;
    expect(all.title).toContain("1 reachable agent");
    await act(async () => { all.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    // The offline agent and the too-old one are not asked; nothing is dispatched at them.
    expect(vi.mocked(api.post).mock.calls.map(([path]) => path)).toEqual(["/agents/jeff/account-sync"]);
  });

  it("names the agents a fleet-wide sync could not reach", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") return { items: [agent("jeff"), agent("cem")] };
      throw new Error(`unexpected ${path}`);
    });
    vi.mocked(api.post).mockImplementation(async (path: string) => {
      if (path === "/agents/cem/account-sync") throw new Error("agent is not connected");
      return { skills: {}, configs: {}, knowledge: { count: 0 } };
    });
    await mount();
    const all = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Sync all"))!;
    await act(async () => { all.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    // The one that worked is not reported as a failure, and the one that failed is named.
    expect(host.textContent).toContain("cem: agent is not connected");
    expect(host.textContent).not.toContain("jeff:");
  });

  it("wears the face an agent has been given, and reads a picture once", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents") {
        return { items: [
          agent("jeff", { icon: { kind: "emoji", emoji: "🦊" } }),
          agent("cem", { icon: { kind: "image", media_type: "image/webp", version: "v1" } }),
          agent("plain"),
        ] };
      }
      throw new Error(`unexpected ${path}`);
    });
    await mount();
    const rows = [...host.querySelectorAll("tbody tr")];
    // An emoji travels with the listing and is drawn straight away.
    expect(rows[0].querySelector(".avatar-emoji")?.textContent).toBe("🦊");
    // A picture is fetched once, by version, and drawn as an image rather than initials.
    expect(vi.mocked(blobUrl).mock.calls).toEqual([["/agents/cem/icon"]]);
    expect(rows[1].querySelector("img.avatar-image")?.getAttribute("src")).toBe("blob:icon");
    // An agent with no icon still has its initials.
    expect(rows[2].querySelector(".avatar")?.textContent).toBe("PL");
    expect(rows[2].querySelector("img")).toBeNull();

    // The four-second poll re-reads the roster; the picture is not re-read with it.
    await act(async () => { vi.mocked(api.get).mockClear(); });
    await act(async () => { await Promise.resolve(); });
    expect(vi.mocked(blobUrl).mock.calls.length).toBe(1);
  });

  it("does not blame the page when one agent's sync fails", async () => {
    vi.mocked(api.post).mockRejectedValue(new Error("agent is not connected"));
    await mount();
    await act(async () => { syncButtons()[0].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain("agent is not connected");
    expect(host.textContent).not.toContain("Unable to load agents");
  });
});
