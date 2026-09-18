// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { AccountConnectors, Resources } from "./main";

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
const CONNECTOR = {
  connector_id: "x1", name: "jira", title: "Jira", description: "Issues.",
  normal_values: { JIRA_SITE: "https://acme.atlassian.net" },
  secret_values: [{ key: "JIRA_TOKEN", configured: true }],
  verify: { http: { url: "${JIRA_SITE}/rest/api/3/myself" }, interval_minutes: 360 },
  expires: null, source: { scope: "catalog", template: "jira", version: "2026.09" },
  content: "---\nname: jira\n---\n# Jira\n",
  visibility: "all", agent_ids: [], created_at: 1_760_000_000, updated_at: 1_760_000_000,
};
const TEMPLATE = {
  template: "jira", version: "2026.09", title: "Jira", description: "Search and transition issues.",
  inputs: [
    { key: "JIRA_SITE", label: "Site URL", required: true, pattern: "https://[A-Za-z0-9.-]+" },
    { key: "JIRA_TOKEN", label: "API token", required: true, secret: true, help: "Atlassian \u2192 Security." },
  ],
  category: "Project Management", recommended: true,
  verify_kind: "http", asks_expiry: true, requires: { commands: ["curl", "jq"] },
};
const TEMPLATE_WIKI = {
  template: "confluence", version: "2026.09", title: "Confluence", description: "Wiki pages.",
  category: "Knowledge", recommended: false,
  inputs: [{ key: "CONFLUENCE_SITE", label: "Site URL", required: true }],
  verify_kind: "http", asks_expiry: false, requires: {},
};
const TEMPLATE_SSH = {
  template: "git-ssh", version: "2026.09", title: "Git over SSH",
  description: "Clone and push with a key.",
  category: "Development", recommended: false,
  inputs: [
    { key: "GIT_{NAME}_HOST", label: "Host", required: true },
    { key: "GIT_{NAME}_KEY", label: "Private key", secret: true, required: true },
  ],
  verify_kind: "shell", asks_expiry: false, requires: {},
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
      if (path === "/connectors") return { items: [CONNECTOR] };
      if (path === "/connector-catalog") return { items: [TEMPLATE, TEMPLATE_WIKI, TEMPLATE_SSH] };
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

describe("AccountConnectors", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/skills") return { items: [] };
      if (path === "/config-maps") return { items: [] };
      if (path === "/knowledge") return { items: [] };
      if (path === "/agents") return { items: [] };
      if (path === "/connectors") return { items: [CONNECTOR] };
      if (path === "/connector-catalog") return { items: [TEMPLATE, TEMPLATE_WIKI, TEMPLATE_SSH] };
      if (path === "/skill-repository") return null;
      throw new Error(`unexpected ${path}`);
    });
    vi.mocked(api.post).mockResolvedValue({ connector_id: "x2" } as never);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  const mount = async () => {
    await act(async () => { root.render(<AccountConnectors />); });
    await act(async () => { await Promise.resolve(); });
  };
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  const click = async (node?: Element) => {
    await act(async () => { (node as HTMLElement).click(); });
    await act(async () => { await Promise.resolve(); });
  };
  const field = (label: string) =>
    [...host.querySelectorAll("label")]
      .find((node) => node.textContent?.startsWith(label))
      ?.parentElement?.querySelector("input") as HTMLInputElement | undefined;
  const type = async (input: HTMLInputElement | undefined, value: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("lists a connector with its values and where it came from", async () => {
    await mount();
    expect(host.textContent).toContain("Jira");
    // A connector added from a template keeps its mark in the list.
    expect(host.querySelector(".connector-row-mark.mark-jira svg")).not.toBeNull();
    expect(host.textContent).toContain("JIRA_SITE");
    expect(host.textContent).toContain("JIRA_TOKEN");
    // The account says what would run; only an agent can say whether it works.
    expect(host.textContent).toContain("HTTP probe");

    await click(button("View"));
    expect(host.textContent).toContain("$jira");
    // A template is copied, never linked — the viewer says so plainly.
    expect(host.textContent).toContain("copied, not linked");
  });

  it("adds one from the catalog, refusing a malformed value before it is sent", async () => {
    await mount();
    await click(button("Add connector"));
    expect(api.get).toHaveBeenCalledWith("/connector-catalog");
    expect(host.textContent).toContain("Search and transition issues.");
    // Filed under small muted headings rather than one undifferentiated list.
    expect(host.textContent).toContain("Recommended");
    expect(host.textContent).toContain("Knowledge");

    // Only the list scrolls: no nested max-height box inside the scrolling body.
    expect(host.querySelector(".connector-picker")).not.toBeNull();
    expect(host.querySelectorAll(".connector-scroll")).toHaveLength(1);
    expect(host.querySelectorAll(".connector-card")).toHaveLength(3);

    // Real marks where a service has one, so a row is found by silhouette.
    expect(host.querySelector(".connector-card-icon.mark-jira svg")).not.toBeNull();
    expect(host.querySelector(".connector-card-icon.mark-confluence svg")).not.toBeNull();

    // Search filters on the client, and drops the headings while it is running.
    const search = host.querySelector(".connector-search input") as HTMLInputElement;
    await type(search, "wiki");
    expect(host.querySelectorAll(".connector-card")).toHaveLength(1);
    expect(host.textContent).toContain("Confluence");
    await type(search, "");
    expect(host.querySelectorAll(".connector-card")).toHaveLength(3);

    await click([...host.querySelectorAll(".connector-card")].find((node) => node.textContent?.includes("Jira")));
    // The form is drawn from what the template declared, help text and all.
    expect(host.textContent).toContain("Site URL");
    expect(host.textContent).toContain("Atlassian → Security.");
    // The secret is masked until asked for.
    expect(field("API token")?.type).toBe("password");

    await type(field("Site URL"), "https://acme.atlassian.net/jira");
    await type(field("API token"), "atl-secret-value");
    await click(button("Add connector"));
    // Caught here rather than surfacing later as a health check nobody can read.
    expect(api.post).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Site URL is not in the expected form");

    await type(field("Site URL"), "https://acme.atlassian.net");
    await click(button("Add connector"));
    expect(api.post).toHaveBeenCalledWith("/connectors/from-template", expect.objectContaining({
      template: "jira",
      values: { JIRA_SITE: "https://acme.atlassian.net", JIRA_TOKEN: "atl-secret-value" },
      visibility: "all",
    }));
  });
});


describe("a template that is added once per host", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/connectors") return { items: [] };
      if (path === "/agents") return { items: [] };
      if (path === "/connector-catalog") return { items: [TEMPLATE_SSH] };
      throw new Error(`unexpected ${path}`);
    });
    vi.mocked(api.post).mockResolvedValue({ connector_id: "x9" } as never);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  const click = async (node?: Element) => {
    await act(async () => { (node as HTMLElement).click(); });
    await act(async () => { await Promise.resolve(); });
  };
  const field = (label: string) =>
    [...host.querySelectorAll("label")]
      .find((node) => node.textContent?.startsWith(label))
      ?.parentElement?.querySelector("input") as HTMLInputElement | undefined;
  const type = async (input: HTMLInputElement | undefined, value: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const open = async () => {
    await act(async () => { root.render(<AccountConnectors />); });
    await act(async () => { await Promise.resolve(); });
    await click(button("Add connector"));
    await click([...host.querySelectorAll(".connector-card")][0]);
  };

  it("starts with no name, because the name is what separates two of them", async () => {
    await open();
    // Not "git-ssh": that would name the first one after the template and its values
    // GIT_GIT_SSH_HOST, and the second would collide and have to be renamed anyway.
    expect(field("Name")?.value).toBe("");
    expect(field("Name")?.placeholder).toBe("labs");
    expect(host.textContent).toContain("once per host");
  });

  it("refuses to add one without a name, and says why", async () => {
    await open();
    await type(field("Host"), "git.example.com");
    await type(field("Private key"), "-----BEGIN OPENSSH PRIVATE KEY-----");
    await click(button("Add connector"));
    expect(api.post).not.toHaveBeenCalled();
    expect(host.textContent).toContain("separates this one from another on a different host");

    await type(field("Name"), "labs");
    await click(button("Add connector"));
    expect(api.post).toHaveBeenCalledWith("/connectors/from-template", expect.objectContaining({
      template: "git-ssh",
      name: "labs",
      // Sent under the template's own keys; the server substitutes the name into them.
      values: { "GIT_{NAME}_HOST": "git.example.com", "GIT_{NAME}_KEY": "-----BEGIN OPENSSH PRIVATE KEY-----" },
    }));
  });
});
