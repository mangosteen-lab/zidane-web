// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { AgentResources } from "./components/agentStorage";
import { ToastProvider } from "./components/toast";

vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  download: vi.fn(),
  blobUrl: vi.fn(async () => "blob:icon"),
  isAuthenticated: () => true,
  login: vi.fn(), logout: vi.fn(), signup: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const AGENT = { agent_id: "a1", name: "jeff", online: true, capabilities: { agent_storage: { version: 6 } } };
const SKILL = {
  skill_id: "s1", name: "pr-fill", size_bytes: 120,
  source: { scope: "agent" as const }, created_at: 1_760_000_000, updated_at: 1_760_000_000,
};
const SKILL_BODY = "---\nname: pr-fill\ndescription: Fill in a pull request.\n---\n\nOpen the PR, then write the body.\n";
const CONFIG = {
  config_id: "c1", name: "RUNTIME", title: "Runtime", description: "Runtime settings",
  normal_keys: ["REGION"], secret_values: [{ key: "TOKEN", resolved: true }],
  entry_count: 1, sync: false, source_id: null, created_at: 1_760_000_000, updated_at: 1_760_000_000,
};

describe("AgentResources", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/agents/a1/skills") return { items: [SKILL] };
      if (path === "/agents/a1/config-maps") return { items: [CONFIG] };
      if (path === "/knowledge") return { items: [] };
      if (path === "/agents/a1/skills/s1") return { ...SKILL, content: SKILL_BODY };
      // Exactly what `publicConfig` in agent-data.mjs returns for `config.get`: the
      // entries are `normal_values`, and the browser reading them as `values` is what
      // emptied the editor and blanked the viewer.
      if (path === "/agents/a1/config-maps/c1") return { ...CONFIG, normal_values: { REGION: "eu-west-1" } };
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  const mount = async () => {
    await act(async () => { root.render(<ToastProvider><AgentResources agent={AGENT} /></ToastProvider>); });
    await act(async () => { await Promise.resolve(); });
  };
  // Every section stays mounted so its count survives a tab switch — the one on screen
  // is the wrapper without the `hidden` class, and a query has to be scoped to it.
  const pane = () =>
    [...host.querySelector(".stack")!.children].find((node) => node.className === "") as HTMLElement;
  const button = (label: string) =>
    [...pane().querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  const click = async (node?: Element) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
  };
  const visible = () => pane().textContent ?? "";

  it("reads a skill on the agent, then hands it to the editor", async () => {
    await mount();
    await click(button("View"));
    expect(visible()).toContain("Open the PR, then write the body.");
    expect(host.querySelector("textarea")).toBeNull();

    await click(button("Edit skill"));
    const box = host.querySelector("textarea") as HTMLTextAreaElement;
    expect(box.value).toBe(SKILL_BODY);
  });

  it("opens the editor on a config map with its entries in it", async () => {
    await mount();
    await click([...host.querySelectorAll("button")].find((node) => node.textContent?.startsWith("Config maps")));
    await click(button("Edit"));
    const keys = [...pane().querySelectorAll<HTMLInputElement>("input")].map((node) => node.value);
    expect(keys).toContain("REGION");
    expect([...pane().querySelectorAll<HTMLTextAreaElement>("textarea")].map((node) => node.value)).toContain("eu-west-1");
  });

  it("keeps the secret names it was never asked about", async () => {
    vi.mocked(api.put).mockResolvedValue({});
    await mount();
    await click([...host.querySelectorAll("button")].find((node) => node.textContent?.startsWith("Config maps")));
    await click(button("Edit"));
    await click(button("Save config map"));
    // The agent reads an update as the whole record: omitting the declarations it did
    // not ask about would undeclare them.
    expect(api.put).toHaveBeenCalledWith(
      "/agents/a1/config-maps/c1",
      expect.objectContaining({ normal_values: { REGION: "eu-west-1" }, secret_values: ["TOKEN"] }),
    );
  });

  it("reads a config map's entries without offering to change them", async () => {
    await mount();
    await click([...host.querySelectorAll("button")].find((node) => node.textContent?.startsWith("Config maps")));
    await click(button("View"));
    expect(visible()).toContain("eu-west-1");
    expect(visible()).toContain("TOKEN");
    // Reading is read-only: the form's inputs are not on screen.
    expect(pane().querySelector("input")).toBeNull();
  });
});
