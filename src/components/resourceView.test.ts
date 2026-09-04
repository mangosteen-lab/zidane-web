import { describe, expect, it } from "vitest";
import { splitFrontmatter } from "./resourceView";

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
