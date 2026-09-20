// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { connectorsSupported, storageSupported } from "./components/agentStorage";
import { AgentConnectors } from "./components/connectors";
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
  skill_id: "s1", name: "incident-response", category: "ops", size_bytes: 240,
  visibility: "all", agent_ids: [], updated_at: 1_760_000_000,
};
// One that defers to its category, and one with no category at all.
const FOLLOWER = {
  skill_id: "s2", name: "rollback", category: "ops", size_bytes: 120,
  visibility: "category", agent_ids: [], updated_at: 1_760_000_000,
};
const LOOSE = {
  skill_id: "s3", name: "notes", category: "", size_bytes: 80,
  visibility: "all", agent_ids: [], updated_at: 1_760_000_000,
};
const CATEGORY = { name: "ops", skills: 2, following: 1, visibility: "selected", agent_ids: ["a1"] };
const SKILL_BODY = "---\nname: incident-response\ndescription: Page the on-call.\n---\n\n# Incident response\n\nRing the on-call engineer first.\n";
const MAP = {
  config_map_id: "c1", name: "confluence", title: "Confluence", description: "Wiki access",
  normal_values: { CONFLUENCE_URL: "https://wiki.example.test" },
  secret_values: [{ key: "CONFLUENCE_TOKEN", configured: true }],
  visibility: "all", agent_ids: [], updated_at: 1_760_000_000,
};
const CONNECTOR_DETAIL_ONLY = { content: "---\nname: jira\n---\n# Jira\n" };
const CONNECTOR = {
  connector_id: "x1", name: "jira", title: "Jira", description: "Issues.",
  normal_values: { JIRA_SITE: "https://acme.atlassian.net" },
  secret_values: [{ key: "JIRA_TOKEN", configured: true }],
  verify: { http: { url: "${JIRA_SITE}/rest/api/3/myself" }, interval_minutes: 360 },
  expires: null, source: { scope: "catalog", template: "jira", version: "2026.09" },
  visibility: "all", agent_ids: [], created_at: 1_760_000_000, updated_at: 1_760_000_000,
};
const TEMPLATE = {
  template: "jira", version: "2026.09", title: "Jira", description: "Search and transition issues.",
  inputs: [
    { key: "JIRA_SITE", label: "Site URL", required: true, pattern: "https://[A-Za-z0-9.-]+" },
    { key: "JIRA_TOKEN", label: "API token", required: true, secret: true, help: "Atlassian \u2192 Security." },
    { key: "JIRA_PROJECT", label: "Default project", required: false, help: "The key to assume." },
    { key: "JIRA_SSH_KEY", label: "SSH private key", required: false, secret: true, multiline: true },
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
    { key: "GIT_{NAME}_KEY", label: "Private key", secret: true, required: true, multiline: true },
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
      if (path === "/skills") return { items: [SKILL, FOLLOWER, LOOSE] };
      if (path === "/skill-categories") return { items: [CATEGORY] };
      if (path === "/config-maps") return { items: [MAP] };
      if (path === "/knowledge") return { items: [ARTICLE] };
      if (path === "/agents") return { items: [] };
      if (path === "/connectors") return { items: [CONNECTOR] };
      if (path === "/connectors/x1") return { ...CONNECTOR, ...CONNECTOR_DETAIL_ONLY };
      if (path === "/connector-catalog/jira") return TEMPLATE;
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

  it("filters skills by category, and shares a whole one at once", async () => {
    await mount();
    expect(host.textContent).toContain("incident-response");
    expect(host.textContent).toContain("rollback");
    expect(host.textContent).toContain("notes");

    // The category chip on a row filters to it, which is the shortest path from
    // "what is this" to "show me the rest".
    const chip = [...host.querySelectorAll("button.chip")].find((node) => node.textContent === "ops");
    await click(chip);
    expect(host.textContent).toContain("incident-response");
    expect(host.textContent).not.toContain("notes");

    // Sharing is offered for the category being looked at, and says how many skills
    // it would actually move — the ones that follow it, not every skill in it.
    const share = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Share ops"));
    await click(share);
    expect(host.textContent).toContain("1 skill of 2 follow this category");

    // Unticked, it leaves the skills that state their own visibility alone — which is
    // what makes a per-skill setting worth having.
    expect(host.textContent).toContain("Left alone: 1 skill with a visibility set on the skill itself");
    vi.mocked(api.put).mockResolvedValue({ following: 1, adopted: 0 } as never);
    await click([...host.querySelectorAll("button")].find((node) => node.textContent === "Save"));
    expect(api.put).toHaveBeenCalledWith("/skill-categories/ops", {
      visibility: "selected",
      agent_ids: ["a1"],
      adopt_all: false,
    });
  });

  it("can switch every skill in a category over in the same action", async () => {
    await mount();
    await click([...host.querySelectorAll("button.chip")].find((node) => node.textContent === "ops"));
    await click([...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Share ops")));

    // The tick says what it will do before it does it, including that it replaces
    // what those skills say now.
    const tick = host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await click(tick);
    expect(host.textContent).toContain("switch 1 skill to follow this category, replacing what is set on each one now");

    vi.mocked(api.put).mockResolvedValue({ following: 2, adopted: 1 } as never);
    await click([...host.querySelectorAll("button")].find((node) => node.textContent === "Save"));
    expect(api.put).toHaveBeenCalledWith("/skill-categories/ops", {
      visibility: "selected",
      agent_ids: ["a1"],
      adopt_all: true,
    });
  });

  it("shows where a skill reaches, whoever decided it", async () => {
    await mount();
    const badges = [...host.querySelectorAll(".badge")].map((node) => ({
      text: node.textContent,
      title: node.getAttribute("title"),
    }));
    // Its own setting, stated plainly.
    expect(badges.some((b) => b.text === "All agents" && b.title === "Set on this skill")).toBe(true);
    // The one that defers reads as the category's answer — one selected agent — and
    // says where that answer came from rather than showing the word "category".
    expect(badges.some((b) => b.text === "1 agent" && b.title === "Follows the ops category")).toBe(true);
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

  it("deletes every skill shown, and says how many actually went", async () => {
    await mount();
    vi.mocked(api.del).mockResolvedValue(undefined as never);

    await click([...host.querySelectorAll("button")]
      .find((node) => node.getAttribute("aria-label") === "More actions for skills"));
    await click(button("Delete all skills\u2026"));
    await click(button("Delete 3"));

    expect(api.del).toHaveBeenCalledTimes(3);
    for (const id of ["s1", "s2", "s3"]) {
      expect(api.del).toHaveBeenCalledWith(`/skills/${id}`);
    }
  });

  it("offers to delete only what a filter has narrowed to", async () => {
    await mount();
    const search = host.querySelector<HTMLInputElement>(".search-field input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "rollback");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await Promise.resolve(); });

    await click([...host.querySelectorAll("button")]
      .find((node) => node.getAttribute("aria-label") === "More actions for skills"));
    // Deleting a whole account from behind a filter is the mistake this wording stops.
    expect(button("Delete the 1 shown\u2026")).toBeTruthy();
  });

});

describe("AccountConnectors", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/skills") return { items: [] };
      if (path === "/skill-categories") return { items: [] };
      if (path === "/config-maps") return { items: [] };
      if (path === "/knowledge") return { items: [] };
      if (path === "/agents") return { items: [] };
      if (path === "/connectors") return { items: [CONNECTOR] };
      if (path === "/connectors/x1") return { ...CONNECTOR, ...CONNECTOR_DETAIL_ONLY };
      if (path === "/connector-catalog/jira") return TEMPLATE;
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
  // A field is an input or a textarea — a value with newlines in it gets the latter.
  const field = (label: string) =>
    [...host.querySelectorAll("label")]
      .find((node) => node.textContent?.startsWith(label))
      ?.parentElement?.querySelector("input, textarea") as
        HTMLInputElement | HTMLTextAreaElement | undefined;
  const type = async (control: HTMLInputElement | HTMLTextAreaElement | undefined, value: string) => {
    await act(async () => {
      const prototype = control instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(control, value);
      control!.dispatchEvent(new Event("input", { bubbles: true }));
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

  it("edits a connector, keeping a credential it never received", async () => {
    await mount();
    await click(button("Edit"));
    // The editor opens on the detail, not the list row — it needs the instructions.
    expect(api.get).toHaveBeenCalledWith("/connectors/x1");
    expect(host.textContent).toContain("Edit jira");

    // A stored credential comes back as a name and a flag, never a value, so its box
    // starts empty and says what will happen if it is left that way.
    const token = [...host.querySelectorAll("textarea")]
      .find((node) => node.getAttribute("aria-label") === "Credential value") as HTMLTextAreaElement;
    expect(token.value).toBe("");
    expect(token.placeholder).toBe("Unchanged");

    // Every value the template declares is offered by name, filled in or not — an
    // optional one that was left blank is not stored, so it would otherwise have to be
    // typed from memory. It comes with the template's own label and help.
    const names = () => [...host.querySelectorAll("input")]
      .filter((node) => node.getAttribute("aria-label") === "Value name")
      .map((node) => (node as HTMLInputElement).value);
    expect(names()).toEqual(["JIRA_SITE", "JIRA_PROJECT"]);
    expect(host.textContent).toContain("Default project");
    expect(host.textContent).toContain("The key to assume.");
    // Including the ones that are credentials, which is how an SSH key gets added to a
    // connector that never had one.
    const credentials = [...host.querySelectorAll("input")]
      .filter((node) => node.getAttribute("aria-label") === "Credential name")
      .map((node) => (node as HTMLInputElement).value);
    expect(credentials).toEqual(["JIRA_TOKEN", "JIRA_SSH_KEY"]);

    // Fill in the offered row, and leave the other offer and the credential alone.
    const values = [...host.querySelectorAll("textarea")].filter((node) => node.getAttribute("aria-label") === "Value");
    await type(values[1] as HTMLTextAreaElement, "PLAT");
    await click(button("Save changes"));

    expect(api.put).toHaveBeenCalledWith("/connectors/x1", expect.objectContaining({
      name: "jira",
      normal_values: { JIRA_SITE: "https://acme.atlassian.net", JIRA_PROJECT: "PLAT" },
      // null, not "" — an empty string would wipe the token the browser cannot read.
      // And the untouched offer is absent, rather than stored as an empty value that
      // claims a name in the one-owner namespace for a feature nobody is using.
      secret_values: { JIRA_TOKEN: null },
    }));
  });

  it("refuses a health check that is not JSON, rather than storing it", async () => {
    await mount();
    await click(button("Edit"));
    const probe = [...host.querySelectorAll("textarea")].find((node) => node.rows === 8) as HTMLTextAreaElement;
    expect(JSON.parse(probe.value)).toEqual(CONNECTOR.verify);
    await type(probe, "{not json");
    await click(button("Save changes"));
    expect(api.put).not.toHaveBeenCalled();
    expect(host.textContent).toContain("not valid JSON");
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
      // Every declared input is sent, an optional one nobody filled in as an empty
      // string; the server stores only what has a value.
      values: {
        JIRA_SITE: "https://acme.atlassian.net", JIRA_TOKEN: "atl-secret-value",
        JIRA_PROJECT: "", JIRA_SSH_KEY: "",
      },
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
  // A field is an input or a textarea — a value with newlines in it gets the latter.
  const field = (label: string) =>
    [...host.querySelectorAll("label")]
      .find((node) => node.textContent?.startsWith(label))
      ?.parentElement?.querySelector("input, textarea") as
        HTMLInputElement | HTMLTextAreaElement | undefined;
  const type = async (control: HTMLInputElement | HTMLTextAreaElement | undefined, value: string) => {
    await act(async () => {
      const prototype = control instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(control, value);
      control!.dispatchEvent(new Event("input", { bubbles: true }));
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

  it("takes a private key with its newlines intact", async () => {
    await open();
    // An <input> would strip the line breaks out of the paste without saying so, and
    // what got stored would no longer parse as a key.
    const key = field("Private key");
    expect(key?.tagName).toBe("TEXTAREA");
    // A textarea has no type="password", so it is masked by class and revealed by the
    // same toggle a single-line secret gets.
    expect(key?.className).toBe("masked");
    const reveal = key?.parentElement?.querySelector("button");
    await click(reveal!);
    expect(field("Private key")?.className).toBe("");

    const pasted = "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk=\n-----END OPENSSH PRIVATE KEY-----";
    await type(field("Name"), "labs");
    await type(field("Host"), "git.example.com");
    await type(key, pasted);
    await click(button("Add connector"));
    expect(api.post).toHaveBeenCalledWith("/connectors/from-template", expect.objectContaining({
      values: expect.objectContaining({ "GIT_{NAME}_KEY": pasted }),
    }));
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

/**
 * An agent's connectors, and the two buttons that are not the same thing.
 *
 * Refresh re-reads the agent; only a sync puts an account connector on it. Conflating
 * them is what made this tab look broken — pressing Refresh after adding a connector to
 * the account could never show it, and the tab rendered at all for agents whose every
 * connector request the backend refuses.
 */
describe("AgentConnectors", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const AGENT_CONNECTOR = {
    connector_id: "jira", id: "x1", name: "jira", title: "Jira", description: "Issues.",
    normal_keys: ["JIRA_SITE"],
    secret_values: [{ key: "JIRA_TOKEN", resolved: true }],
    verify: { kind: "http" as const, http: { url: "https://acme.atlassian.net" } },
    expiry: { state: "unknown" as const, days_left: null, at: null },
    status: { state: "pass" as const, detail: "200 from acme.atlassian.net", status_code: 200, checked_at: "2026-09-19T00:00:00Z", changed: false },
    updated_at: 1_760_000_000,
  };

  beforeEach(() => {
    vi.mocked(api.get).mockResolvedValue({ items: [AGENT_CONNECTOR] } as never);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  const mount = async (available = true) => {
    await act(async () => {
      root.render(<AgentConnectors agent={{ agent_id: "jeff", online: true }} available={available} />);
    });
    await act(async () => { await Promise.resolve(); });
  };
  // Visible text or the accessible name: Refresh is an icon button, so its label is the
  // only thing naming it, and a lookup that only read text would silently find nothing.
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((node) =>
      node.textContent?.trim().startsWith(label) || node.getAttribute("aria-label") === label);
  const click = async (node?: Element) => {
    await act(async () => { (node as HTMLElement).click(); });
    await act(async () => { await Promise.resolve(); });
  };

  it("re-reads the agent on Refresh, and asks the account on a sync", async () => {
    await mount();
    expect(api.get).toHaveBeenCalledWith("/agents/jeff/connectors");

    // Refresh is a re-read of the agent's own disk, and nothing more.
    vi.mocked(api.get).mockClear();
    await click(button("Refresh"));
    expect(api.get).toHaveBeenCalledWith("/agents/jeff/connectors");
    expect(api.post).not.toHaveBeenCalled();

    // A sync is the only thing that puts an account connector on the agent — and the
    // list is re-read afterwards, so what arrived is on screen without a second click.
    vi.mocked(api.get).mockClear();
    vi.mocked(api.post).mockResolvedValue({
      skills: {}, configs: {}, connectors: { created: 1 }, knowledge: { count: 0 },
    } as never);
    await click(button("Sync from account"));
    expect(api.post).toHaveBeenCalledWith("/agents/jeff/account-sync");
    expect(api.get).toHaveBeenCalledWith("/agents/jeff/connectors");
  });

  it("puts the status and the action in the row, not past the edge of a scroller", async () => {
    await mount();
    // The table this replaced hid the health check, the expiry and the button in columns
    // past the right edge — the three things this page is opened to read.
    expect(host.querySelector(".table-wrap")).toBeNull();
    expect(host.querySelector(".connector-list")).not.toBeNull();
    expect(host.textContent).toContain("Ready");
    expect(button("Check")).toBeTruthy();
  });

  it("counts the list so a long one need not be counted by eye", async () => {
    await mount();
    expect(host.querySelector(".connector-summary")?.textContent).toContain("1 connector");
  });

  it("shortens a long credential list rather than widening the row", async () => {
    vi.mocked(api.get).mockImplementation(async () => ({
      items: [{
        ...AGENT_CONNECTOR,
        secret_values: [
          { key: "GH_TOKEN", resolved: true },
          { key: "GH_SSH_KEY", resolved: true },
          { key: "GH_SSH_KNOWN_HOSTS", resolved: false },
        ],
      }],
    }));
    await mount();
    const chips = [...host.querySelectorAll(".connector-row-creds .chip")];
    expect(chips).toHaveLength(3);
    // The overflow chip names what it stands for, so nothing is hidden outright.
    expect(chips[2].textContent).toBe("+1");
    expect(chips[2].getAttribute("title")).toContain("GH_SSH_KNOWN_HOSTS");
  });

  it("asks an agent too old for connectors to upgrade, rather than failing every read", async () => {
    await mount(false);
    expect(host.textContent).toContain("too old for connectors");
    expect(api.get).not.toHaveBeenCalled();
  });
});

/**
 * The version gate, which is the half of the bug the component cannot see.
 *
 * Connectors arrived at storage version 7; every connector route refuses anything
 * older. Gating the tab on `storageSupported` (version 2) let an agent on 2–6 render
 * the tab and then fail every read — including each press of Refresh — with the
 * generic storage message instead of "upgrade this agent".
 */
describe("connectorsSupported", () => {
  const at = (version: unknown) => ({ agent_id: "a", name: "a", online: true, capabilities: { agent_storage: { version } } });

  it("holds the line at 7, where storage itself holds it at 2", () => {
    expect(connectorsSupported(at(7))).toBe(true);
    expect(connectorsSupported(at(8))).toBe(true);
    // The versions that accept an account sync but refuse every connector request.
    for (const version of [2, 4, 6]) {
      expect(storageSupported(at(version))).toBe(true);
      expect(connectorsSupported(at(version))).toBe(false);
    }
  });

  it("treats an agent that claims nothing as too old, not as unknown", () => {
    expect(connectorsSupported({ agent_id: "a", name: "a", online: true })).toBe(false);
    expect(connectorsSupported(at(undefined))).toBe(false);
    expect(connectorsSupported(at("seven"))).toBe(false);
  });
});
