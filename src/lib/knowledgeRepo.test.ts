import { describe, expect, it } from "vitest";
import {
  CACHE_ROOT,
  type RepoRef,
  buildKnowledgeSkill,
  parseRepo,
  slugify,
  suggestDescription,
  suggestName,
  withUniqueDirs,
} from "./knowledgeRepo";

const repo = (url: string): RepoRef => {
  const parsed = parseRepo(url);
  if (!parsed) throw new Error(`expected ${url} to parse`);
  return parsed;
};

describe("parsing a repository URL", () => {
  it("takes the browser URL, the clone URL and the SSH form as the same repository", () => {
    const forms = [
      "https://github.com/me/notes",
      "https://github.com/me/notes.git",
      "git@github.com:me/notes.git",
      "ssh://git@github.com/me/notes.git",
      "github.com/me/notes",
      "  https://github.com/me/notes/  ",
    ];
    for (const form of forms) {
      expect(parseRepo(form), form).toMatchObject({
        path: "me/notes",
        host: "github.com",
        provider: "github",
        dir: "notes",
        clone: "https://github.com/me/notes.git",
      });
    }
  });

  it("keeps every segment of a GitLab subgroup, which is the project path", () => {
    // Taking the last two segments — what `repositoryLabel` does for a display label —
    // would clone `team/notes` here, which does not exist.
    expect(parseRepo("https://gitlab.com/group/team/notes")).toMatchObject({
      path: "group/team/notes",
      provider: "gitlab",
      dir: "notes",
      clone: "https://gitlab.com/group/team/notes.git",
    });
  });

  it("tolerates the deep link somebody was actually reading", () => {
    expect(parseRepo("https://github.com/me/notes/tree/main/databases")?.path).toBe("me/notes");
    expect(parseRepo("https://github.com/me/notes/blob/main/a/b.md")?.path).toBe("me/notes");
    expect(parseRepo("https://gitlab.com/group/team/notes/-/tree/main/docs")?.path)
      .toBe("group/team/notes");
    expect(parseRepo("https://gitlab.com/group/notes/-/issues/4")?.path).toBe("group/notes");
  });

  it("reads a self-hosted host as neither provider, and still clones it", () => {
    expect(parseRepo("git@git.example.com:infra/notes.git")).toMatchObject({
      provider: "other",
      host: "git.example.com",
      clone: "https://git.example.com/infra/notes.git",
    });
  });

  it("returns null for what is not a repository yet, rather than throwing", () => {
    for (const input of ["", "   ", "https://", "notes", "github.com/me", "https://github.com/me"]) {
      expect(parseRepo(input), input).toBeNull();
    }
  });

  it("refuses a path segment that is not a path segment", () => {
    expect(parseRepo("https://github.com/me/no tes")).toBeNull();
    expect(parseRepo("https://github.com/me/../etc")).toBeNull();
  });
});

describe("what the form offers", () => {
  it("names the skill after the first repository", () => {
    expect(suggestName([repo("https://github.com/me/Notes_Core")])).toBe("notes-core");
    expect(suggestName([])).toBe("");
  });

  it("slugs a name down to what a directory would accept", () => {
    expect(slugify("My Notes!")).toBe("my-notes");
    expect(slugify("---")).toBe("");
  });

  it("lists the repositories in the description, and stops counting at two", () => {
    const one = suggestDescription([repo("https://github.com/me/notes")]);
    expect(one).toContain("me/notes");

    const three = suggestDescription([
      repo("https://github.com/me/a"),
      repo("https://github.com/me/b"),
      repo("https://github.com/me/c"),
    ]);
    expect(three).toContain("me/a, me/b and 1 more");
  });
});

describe("cache directories", () => {
  it("leaves a name alone when nothing else wants it", () => {
    const dirs = withUniqueDirs([repo("https://github.com/me/notes"), repo("https://github.com/me/wiki")]);
    expect(dirs.map((item) => item.dir)).toEqual(["notes", "wiki"]);
  });

  it("renames both sides of a collision, not just the second", () => {
    // `me/notes` and `work/notes` both end in `notes`. Renaming only the loser would
    // leave a citation of `notes/x.md` ambiguous between two repositories.
    const dirs = withUniqueDirs([repo("https://github.com/me/notes"), repo("https://github.com/work/notes")]);
    expect(dirs.map((item) => item.dir)).toEqual(["me-notes", "work-notes"]);
  });
});

describe("the generated SKILL.md", () => {
  const base = {
    name: "my-notes",
    description: "Notes kept in git.",
    access: "public" as const,
    history: "shallow" as const,
  };

  it("opens with frontmatter the skill loader will accept", () => {
    const content = buildKnowledgeSkill({ ...base, repos: [repo("https://github.com/me/notes")] });
    // Pi skips a skill whose frontmatter does not parse, so the shape matters more than
    // anything below it: a generated skill that silently never loads is the worst outcome.
    expect(content.startsWith("---\n")).toBe(true);
    expect(content).toContain("\nname: my-notes\n");
    expect(content).toContain("\ndescription: Notes kept in git.\n");
    expect(content.split("---\n").length).toBeGreaterThanOrEqual(3);
  });

  it("quotes a description YAML would otherwise read as structure", () => {
    const content = buildKnowledgeSkill({
      ...base,
      description: "Notes: everything I know",
      repos: [repo("https://github.com/me/notes")],
    });
    expect(content).toContain('description: "Notes: everything I know"');
  });

  it("clones each repository into the shared cache, by its own directory name", () => {
    const content = buildKnowledgeSkill({
      ...base,
      repos: [repo("https://github.com/me/notes"), repo("https://gitlab.com/group/team/wiki")],
    });
    expect(content).toContain("git clone -q --depth 1 https://github.com/me/notes.git notes");
    expect(content).toContain("git clone -q --depth 1 https://gitlab.com/group/team/wiki.git wiki");
    expect(content).toContain(`mkdir -p ${CACHE_ROOT}`);
  });

  it("says why it contradicts the GitHub skill about $HOME", () => {
    // Without this the two skills disagree inside one context window and the model
    // resolves it by guessing — usually by cloning into the workspace, which throws the
    // cache away at the end of the conversation.
    const content = buildKnowledgeSkill({ ...base, repos: [repo("https://github.com/me/notes")] });
    expect(content).toContain("$AI_AGENT_SESSION_WORKSPACE_DIR");
    expect(content).toContain("not where the GitHub skill says to clone");
  });

  it("names the connector a private repository needs, and says not to ask for a token", () => {
    const content = buildKnowledgeSkill({
      ...base,
      access: "private",
      repos: [repo("https://github.com/me/notes")],
    });
    expect(content).toContain("gh auth status");
    expect(content).toContain("Do not ask anybody to paste a token");
  });

  it("offers the parallel pull only when there is more than one repository", () => {
    const one = buildKnowledgeSkill({ ...base, repos: [repo("https://github.com/me/a")] });
    const two = buildKnowledgeSkill({
      ...base,
      repos: [repo("https://github.com/me/a"), repo("https://github.com/me/b")],
    });
    expect(one).not.toContain("xargs -P");
    expect(two).toContain("xargs -P");
  });

  it("only promises history archaeology when the clone actually has the history", () => {
    const shallow = buildKnowledgeSkill({ ...base, repos: [repo("https://github.com/me/a")] });
    expect(shallow).toContain("--depth 1");
    expect(shallow).not.toContain("log -S");

    const full = buildKnowledgeSkill({
      ...base,
      history: "full",
      repos: [repo("https://github.com/me/a")],
    });
    expect(full).not.toContain("--depth 1");
    expect(full).toContain("log -S");
  });
});
