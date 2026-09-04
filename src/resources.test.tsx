// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { Resources } from "./main";

vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  download: vi.fn(),
  blobUrl: vi.fn(async () => "blob:icon"),
  isAuthenticated: () => true,
  login: vi.fn(), logout: vi.fn(), signup: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

const SKILL = {
  skill_id: "s1", name: "incident-response", size_bytes: 240,
  visibility: "all", agent_ids: [], updated_at: 1_760_000_000,
};
const SKILL_BODY = "---\nname: incident-response\ndescription: Page the on-call.\n---\n\n# Incident response\n\nRing the on-call engineer first.\n";
const MAP = {
  config_map_id: "c1", name: "confluence", title: "Confluence", description: "Wiki access",
  normal_values: { CONFLUENCE_URL: "https://wiki.example.test" },
  secret_values: [{ key: "CONFLUENCE_TOKEN", configured: true }],
  visibility: "all", agent_ids: [], updated_at: 1_760_000_000,
};
const ARTICLE = {
  knowledge_id: "k1", parent_id: null, name: "NFS on CentOS", description: "Mounting exports",
  tags: ["linux"], content: "", assets: [], visibility: "all", agent_ids: [], updated_at: 1_760_000_000,
};

describe("Resources", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/skills") return { items: [SKILL] };
      if (path === "/config-maps") return { items: [MAP] };
      if (path === "/knowledge") return { items: [ARTICLE] };
      if (path === "/agents") return { items: [] };
      if (path === "/skill-repository") return null;
      if (path === "/skills/s1") return { ...SKILL, content: SKILL_BODY };
      if (path === "/knowledge/k1") return { ...ARTICLE, content: "Export it with `exportfs`." };
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  const mount = async () => {
    await act(async () => { root.render(<Resources />); });
    await act(async () => { await Promise.resolve(); });
  };
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  const click = async (node?: Element) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
  };
  const tab = (label: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.startsWith(label));

  it("reads a skill without opening the form that changes it", async () => {
    await mount();
    await click(button("View"));
    // The frontmatter is a fact list and the body is rendered, not a textarea.
    expect(host.textContent).toContain("Page the on-call.");
    expect(host.textContent).toContain("Ring the on-call engineer first.");
    expect(host.querySelector("textarea")).toBeNull();

    // The raw file is one button away, for the frontmatter as it is written.
    await click(button("Raw file"));
    expect(host.querySelector(".code-block")!.textContent).toContain("---");

    // …and editing is one button away from reading, with no second request for it.
    vi.mocked(api.get).mockClear();
    await click(button("Edit skill"));
    expect(host.querySelector("textarea")!.value).toBe(SKILL_BODY);
    expect(api.get).not.toHaveBeenCalled();
  });

  it("shows a config map's values, and never a secret's", async () => {
    await mount();
    await click(tab("Config maps"));
    await click(button("View"));
    expect(host.textContent).toContain("https://wiki.example.test");
    // A stored secret is a name and a lock; the value is not in the payload at all.
    expect(host.textContent).toContain("CONFLUENCE_TOKEN");
    expect(host.querySelector("input")).toBeNull();
  });

  it("reads an article, body and all", async () => {
    await mount();
    await click(tab("Knowledge"));
    await click(button("View"));
    expect(api.get).toHaveBeenCalledWith("/knowledge/k1");
    expect(host.textContent).toContain("Export it with");
    expect(host.querySelector("textarea")).toBeNull();
  });
});
