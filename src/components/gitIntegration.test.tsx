// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { GitIntegration, repositoryLabel } from "./gitIntegration";
import { ToastProvider } from "./toast";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  isAuthenticated: () => true,
  ApiError: class ApiError extends Error {},
}));

const PRIVATE_REPO = {
  url: "https://github.com/me/skills", provider: "github", visibility: "private",
  default_branch: "main", token_configured: true,
  last_export: { at: 1_760_000_000, branch: "main" }, last_import: null, updated_at: 1_760_000_000,
};
// The shape that caused "the token was refused": readable, so it looks connected, but
// with nothing stored that could ever commit.
const PUBLIC_NO_TOKEN = { ...PRIVATE_REPO, visibility: "public", token_configured: false };

describe("Git integration", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mockApi = (repo: unknown) => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/skill-repository") return repo;
      if (path === "/skill-repository/branches") return { default_branch: "main", branches: ["main", "dev"] };
      throw new Error(`unexpected ${path}`);
    });
  };

  beforeEach(() => {
    mockApi(PRIVATE_REPO);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  const settle = async () => { await act(async () => { await Promise.resolve(); }); };
  const button = (label: string) =>
    [...host.ownerDocument.querySelectorAll("button")].find((node) => node.textContent?.trim().startsWith(label));
  const click = async (node?: Element | null) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await settle();
  };
  const text = () => host.ownerDocument.body.textContent ?? "";

  const openDialog = async () => {
    await act(async () => {
      root.render(<ToastProvider><GitIntegration skills={46} maps={5} articles={3} reload={vi.fn()} /></ToastProvider>);
    });
    await settle();
    await click(button("Git connected") ?? button("Git needs attention") ?? button("Configure Git"));
    await settle();
  };

  it("shows the connection state in the header, which does not scroll", async () => {
    await openDialog();
    const summary = host.ownerDocument.querySelector(".git-summary");
    expect(summary).not.toBeNull();
    expect(summary?.textContent).toContain("Connected");
    expect(summary?.textContent).toContain("GitHub");
    expect(summary?.textContent).toContain("me/skills");
    // In the head, so a long body cannot scroll it out of sight.
    expect(summary?.closest(".modal-head")).not.toBeNull();
  });

  it("separates what was last done from what can be changed", async () => {
    await openDialog();
    expect(text()).toContain("Last export");
    expect(text()).toContain("Last import");
    expect(text()).toContain("Never");
  });

  it("tests the connection by listing branches, and says what it found", async () => {
    await openDialog();
    await click(button("Test connection"));
    expect(text()).toContain("Reached it — 2 branches");
  });

  it("will not test a connection whose settings have unsaved edits", async () => {
    await openDialog();
    const url = host.ownerDocument.querySelector<HTMLInputElement>('input[placeholder^="https://github.com/owner"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(url, "https://github.com/me/other");
      url.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Testing the stored connection while the form shows a different one would report
    // on a repository nobody is looking at.
    expect((button("Test connection") as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers import but not export on a public repository with no token", async () => {
    mockApi(PUBLIC_NO_TOKEN);
    await openDialog();

    expect((button("Import from branch") as HTMLButtonElement).disabled).toBe(false);
    expect((button("Export to branch") as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain("a commit never does");
  });

  const EMPTY_REPO = {
    url: "", provider: "", visibility: "private", default_branch: "",
    token_configured: false, last_export: null, last_import: null, updated_at: 0,
  };

  it("does not offer to make a repository beside one that is already connected", async () => {
    await openDialog();
    // It would read as a way to replace the connection. It is not: it makes a second
    // repository and points the account at the empty one.
    expect(button("Create one from the template")).toBeUndefined();
  });

  it("offers to make the repository when there is none", async () => {
    mockApi(EMPTY_REPO);
    await openDialog();
    expect(button("Create one from the template")).toBeDefined();
  });

  it("creates a private repository from the template and connects to it", async () => {
    mockApi(EMPTY_REPO);
    const created = {
      url: "https://github.com/ada/zidane-resources", provider: "github",
      visibility: "private", default_branch: "main", token_configured: true,
      last_export: null, last_import: null, updated_at: 1_760_000_500,
      full_name: "ada/zidane-resources",
    };
    vi.mocked(api.post).mockResolvedValue(created);
    await openDialog();
    await click(button("Create one from the template"));

    const dialog = [...host.ownerDocument.querySelectorAll("[role=dialog]")].at(-1)!;
    expect(dialog.textContent).toContain("Create a resource repository");
    // Creating a repository and committing to one are different permissions, so the
    // help has to say so rather than pointing at the Contents-only token settings.
    expect(dialog.textContent).toContain("Administration");
    // The one people get wrong: the permission is right but the token is scoped to
    // repositories that already exist, so it cannot cover a new one.
    expect(dialog.textContent).toContain("All repositories");

    const type = async (selector: string, value: string) => {
      const field = dialog.querySelector<HTMLInputElement>(selector)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await type('input[type=password]', "ghp_token");
    await click([...dialog.querySelectorAll("button")].find((node) => node.textContent?.startsWith("Create repository")));

    expect(api.post).toHaveBeenCalledWith("/skill-repository/from-template", {
      name: "zidane-resources", owner: "", token: "ghp_token", private: true,
    });
    // Connected by the same action: a repository made for this account and then not
    // wired to it looks done and syncs nothing.
    expect(text()).toContain("ada/zidane-resources");
    expect(host.ownerDocument.querySelector(".git-summary")?.textContent).toContain("Connected");
  });

  it("reads owner/repo out of a clone URL", () => {
    expect(repositoryLabel("https://github.com/me/skills.git")).toBe("me/skills");
    expect(repositoryLabel("nonsense")).toBe("");
  });
});
