// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { KnowledgeRepoForm, SkillTemplatePicker } from "./skillTemplates";

vi.mock("../lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  isAuthenticated: () => true,
  ApiError: class ApiError extends Error {},
}));

const GITHUB_CONNECTOR = {
  connector_id: "x1", name: "github", title: "GitHub", description: "Repos.",
  normal_values: {}, secret_values: [], verify: null, expires: null,
  source: { scope: "catalog", template: "github", version: "2026.09.2" },
  visibility: "all", agent_ids: [], created_at: 1, updated_at: 1,
};

describe("starting a skill from a template", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/connectors") return { items: [GITHUB_CONNECTOR] };
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  const settle = async () => { await act(async () => { await Promise.resolve(); }); };
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.trim().startsWith(label));
  const click = async (node?: Element | null) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await settle();
  };
  const field = <T extends HTMLElement>(selector: string, index = 0) =>
    [...host.querySelectorAll<T>(selector)][index];
  const type = async (node: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  };

  const mountForm = async (done = vi.fn()) => {
    await act(async () => { root.render(<KnowledgeRepoForm done={done} cancel={vi.fn()} />); });
    await settle();
    return done;
  };

  it("offers blank alongside the template, so neither is hidden behind the other", async () => {
    const picked = vi.fn();
    await act(async () => { root.render(<SkillTemplatePicker onPick={picked} onClose={vi.fn()} />); });
    await settle();

    expect(host.textContent).toContain("Blank skill");
    expect(host.textContent).toContain("External knowledge repository");

    await click(button("Blank skill"));
    expect(picked).toHaveBeenCalledWith("blank");
  });

  it("will not generate until a repository is in it", async () => {
    await mountForm();
    expect((button("Generate skill") as HTMLButtonElement).disabled).toBe(true);
  });

  it("derives the name and description from the repository, then stops once they are typed", async () => {
    await mountForm();
    await type(field<HTMLInputElement>("input"), "https://github.com/me/notes-core");

    const name = field<HTMLInputElement>("input", 1);
    expect(name.value).toBe("notes-core");
    expect(field<HTMLTextAreaElement>("textarea").value).toContain("me/notes-core");

    // Typing a name of your own has to survive editing the repository list afterwards,
    // or the field fights whoever is using it.
    await type(name, "everything-i-know");
    await type(field<HTMLInputElement>("input"), "https://github.com/me/other");
    expect(field<HTMLInputElement>("input", 1).value).toBe("everything-i-know");
  });

  it("reports a URL that is not a repository instead of generating a broken clone", async () => {
    await mountForm();
    await type(field<HTMLInputElement>("input"), "https://github.com/me");

    expect(host.querySelector(".field-error")?.textContent).toContain("not a repository URL");
    expect((button("Generate skill") as HTMLButtonElement).disabled).toBe(true);
  });

  it("hands the editor a skill that clones into the shared cache", async () => {
    const done = await mountForm();
    await type(field<HTMLInputElement>("input"), "git@github.com:me/notes.git");
    await click(button("Generate skill"));

    expect(done).toHaveBeenCalledTimes(1);
    const seed = done.mock.calls[0][0] as { name: string; content: string };
    expect(seed.name).toBe("notes");
    expect(seed.content).toContain("git clone -q --depth 1 https://github.com/me/notes.git notes");
    expect(seed.content).toContain("~/knowledge-repos");
  });

  it("warns when a private repository has no connector to get a token from", async () => {
    await mountForm();
    // The account holds a GitHub connector, so a GitHub repository is covered…
    await type(field<HTMLInputElement>("input"), "https://github.com/me/notes");
    expect(host.querySelector(".banner.tone-warn")).toBeNull();

    // …and a GitLab one is not. The clone would otherwise fail on the agent, much later.
    await click(button("Add repository"));
    await type(field<HTMLInputElement>("input", 1), "https://gitlab.com/group/team/wiki");
    expect(host.querySelector(".banner.tone-warn")?.textContent).toContain("GitLab");
  });

  it("renames a cache directory two repositories would have fought over", async () => {
    await mountForm();
    await type(field<HTMLInputElement>("input"), "https://github.com/me/notes");
    await click(button("Add repository"));
    await type(field<HTMLInputElement>("input", 1), "https://github.com/work/notes");

    expect(host.textContent).toContain("renamed, because another repository ends in the same word");
  });
});
