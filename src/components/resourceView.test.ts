import { describe, expect, it } from "vitest";
import { categoryOf, splitFrontmatter } from "./resourceView";

describe("splitFrontmatter", () => {
  it("separates a skill's declared fields from what it says", () => {
    const { fields, body } = splitFrontmatter(
      "---\nname: pr-fill\ndescription: Fill in a pull request.\nid: sk_123\n---\n\n# PR fill\n\nWrite the body.\n",
    );
    expect(fields).toEqual([
      ["name", "pr-fill"],
      ["description", "Fill in a pull request."],
      ["id", "sk_123"],
    ]);
    expect(body).toBe("\n# PR fill\n\nWrite the body.\n");
  });

  it("leaves a file with no frontmatter exactly as it is", () => {
    const content = "# Just markdown\n\nNo frontmatter here.\n";
    expect(splitFrontmatter(content)).toEqual({ fields: [], body: content });
  });

  it("keeps a horizontal rule from being mistaken for frontmatter", () => {
    // The opening fence has to be the first line; a rule further down is content.
    const content = "# Title\n\n---\n\nBelow the rule.\n";
    expect(splitFrontmatter(content).fields).toEqual([]);
    expect(splitFrontmatter(content).body).toBe(content);
  });

  it("drops the quotes a value may be written with, and keeps colons inside it", () => {
    const { fields } = splitFrontmatter('---\nname: "pr-fill"\ndescription: Use it: always\n---\nbody\n');
    expect(fields).toEqual([["name", "pr-fill"], ["description", "Use it: always"]]);
  });
});

describe("a skill's metadata block", () => {
  // The shape a real SKILL.md uses: what the skill records about itself is filed one
  // level down, under `metadata:`.
  const SKILL = `---
name: mstr-latest-ga-release
description: Get the latest MSTR GA release branch.

metadata:
  category: mstr
  connectors: github,mstr-dev-service
---

# Latest GA release
`;

  it("lists what is nested under metadata, and not the empty parent", () => {
    const { fields, body } = splitFrontmatter(SKILL);
    expect(fields).toEqual([
      ["name", "mstr-latest-ga-release"],
      ["description", "Get the latest MSTR GA release branch."],
      // A row reading "metadata —" says nothing while hiding the two that do.
      ["category", "mstr"],
      ["connectors", "github,mstr-dev-service"],
    ]);
    expect(body).toBe("\n# Latest GA release\n");
  });

  it("reads the category from where a skill actually files it", () => {
    expect(categoryOf(SKILL)).toBe("mstr");
    // Written by hand at the top level, it still counts — being strict there would
    // only produce a skill that silently has no category.
    expect(categoryOf("---\nname: x\ncategory: ops\n---\nbody\n")).toBe("ops");
    expect(categoryOf("---\nname: x\n---\nbody\n")).toBe("");
    expect(categoryOf("# no frontmatter\n")).toBe("");
  });

  it("does not mistake a scalar for a mapping, or content for metadata", () => {
    // `metadata: none` is a value, so nothing below it is nested under it.
    expect(categoryOf("---\nmetadata: none\ncategory: ops\n---\nbody\n")).toBe("ops");
    // An indented line that is not inside a mapping is not a field of its own.
    const { fields } = splitFrontmatter("---\nname: x\n  category: sneaky\n---\nbody\n");
    expect(fields).toEqual([["name", "x"]]);
  });
});
