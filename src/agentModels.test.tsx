// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { AgentModels } from "./main";
import { ToastProvider } from "./components/toast";

vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  download: vi.fn(),
  blobUrl: vi.fn(async () => "blob:icon"),
  isAuthenticated: () => true,
  login: vi.fn(), logout: vi.fn(), signup: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const CATALOG = [{
  id: "anthropic",
  name: "Anthropic",
  configured: true,
  auth: [{ type: "api_key", name: "Anthropic API key", subscription: false }],
  models: [
    { id: "claude-opus-5", name: "Claude Opus 5" },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
  ],
}];
const AGENT = {
  agent_id: "a1", name: "jeff", agent_version: "1.7.1", description: "", capacity: 2,
  status: "ONLINE", online: true, last_seen: 1_760_000_000,
  capabilities: { agent_storage: { version: 8 }, model_catalog: CATALOG },
} as never;

const live = {
  profile_id: "p1", name: "main", provider: "anthropic", model: "claude-opus-5",
  thinking_level: "medium", tools: [], is_default: true,
};
const standby = { ...live, profile_id: "p2", name: "spare", is_default: false };

describe("AgentModels profiles", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents/a1/llm-profiles") return { items: [live, standby] };
      if (path === "/config-maps") return { items: [] };
      throw new Error(`unexpected ${path}`);
    });
    vi.mocked(api.put).mockResolvedValue({});
    vi.mocked(api.post).mockResolvedValue({});
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  async function mount() {
    await act(async () => {
      root.render(<ToastProvider><AgentModels agent={AGENT} /></ToastProvider>);
    });
    await act(async () => { await Promise.resolve(); });
  }

  const click = async (label: string, index = 0) => {
    const button = [...host.querySelectorAll("button")].filter((node) => node.textContent?.trim() === label)[index];
    await act(async () => { button.click(); });
    await act(async () => { await Promise.resolve(); });
  };

  it("edits a saved profile in place instead of making a second one", async () => {
    await mount();
    // Both rows offer it: changing the model of the profile that is running is the
    // ordinary reason to open this page, and Use is the one that is disabled there.
    expect([...host.querySelectorAll("button")].filter((n) => n.textContent === "Edit")).toHaveLength(2);

    await click("Edit");
    const name = host.querySelector<HTMLInputElement>('input[placeholder="Anthropic profile"]')!;
    expect(name.value).toBe("main");
    expect(host.querySelector(".row-editing")?.textContent).toContain("main");

    const model = [...host.querySelectorAll("select")].find((node) =>
      [...node.options].some((option) => option.value === "claude-opus-5-5"))!;
    await act(async () => {
      model.value = "claude-opus-5-5";
      model.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Save changes");

    // The update route, not a create — the name, the endpoint and which agent is using
    // it all survive a model change.
    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).toHaveBeenCalledWith("/agents/a1/llm-profiles/p1", expect.objectContaining({
      model: "claude-opus-5-5", name: "main", provider: "anthropic",
      // It was in use before the edit and must still be after it: a model change must
      // not quietly leave the agent answering with something else.
      set_default: true,
    }));
  });

  it("leaves a standby on standby when it is edited", async () => {
    await mount();
    await click("Edit", 1);
    await click("Save changes");
    expect(api.put).toHaveBeenCalledWith("/agents/a1/llm-profiles/p2", expect.objectContaining({
      name: "spare", set_default: false,
    }));
  });

  it("goes back to composing a new profile when the edit is cancelled", async () => {
    await mount();
    await click("Edit");
    await click("Cancel");
    expect(host.querySelector(".row-editing")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[placeholder="Anthropic profile"]')!.value).toBe("");
    // And saving now creates rather than overwriting whatever was last clicked.
    const name = host.querySelector<HTMLInputElement>('input[placeholder="Anthropic profile"]')!;
    await act(async () => {
      // React tracks the value on the node, so assigning it directly is invisible.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "third");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Save and use profile");
    expect(api.put).not.toHaveBeenCalledWith(expect.stringContaining("/llm-profiles/"), expect.anything());
    expect(api.post).toHaveBeenCalledWith("/agents/a1/llm-profiles", expect.objectContaining({
      name: "third", set_default: true,
    }));
  });
});
