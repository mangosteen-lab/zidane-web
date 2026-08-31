import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "./markdown";

describe("markdown blocks", () => {
  it("separates headings, paragraphs, lists, quotes, and rules", () => {
    const blocks = parseMarkdown("# Title\n\nSome text\nwrapped over lines.\n\n- one\n- two\n\n> quoted\n\n---\n");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "paragraph", "list", "quote", "rule"]);
    expect(blocks[0]).toMatchObject({ level: 1, text: "Title" });
    expect(blocks[1]).toMatchObject({ text: "Some text wrapped over lines." });
    expect(blocks[2]).toMatchObject({ ordered: false, items: ["one", "two"] });
  });

  it("keeps fenced code verbatim, including its blank lines", () => {
    const blocks = parseMarkdown("run this:\n\n```bash\nls -la\n\necho done\n```\n\nafter");
    expect(blocks[1]).toEqual({ kind: "code", language: "bash", content: "ls -la\n\necho done" });
    expect(blocks[2]).toMatchObject({ kind: "paragraph", text: "after" });
  });

  it("treats a fence still being streamed as code to the end of the text", () => {
    const blocks = parseMarkdown("```python\nprint(1)");
    expect(blocks).toEqual([{ kind: "code", language: "python", content: "print(1)" }]);
  });

  it("numbers an ordered list separately from a bulleted one", () => {
    expect(parseMarkdown("1. first\n2. second")).toEqual([
      { kind: "list", ordered: true, items: ["first", "second"] },
    ]);
  });
});

describe("markdown inline spans", () => {
  it("reads code, emphasis, and links", () => {
    expect(parseInline("run `ls` for **all** the *files*")).toEqual([
      { kind: "text", text: "run " },
      { kind: "code", text: "ls" },
      { kind: "text", text: " for " },
      { kind: "strong", text: "all" },
      { kind: "text", text: " the " },
      { kind: "em", text: "files" },
    ]);
    expect(parseInline("see [docs](https://example.test/x)")).toContainEqual({
      kind: "link",
      text: "docs",
      href: "https://example.test/x",
    });
  });

  it("refuses a link scheme that is not http(s) or mailto", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("https://example.test")).toBe("https://example.test");
    expect(parseInline("[click](javascript:alert(1)")).toEqual([
      { kind: "text", text: "[click](javascript:alert(1)" },
    ]);
  });

  it("leaves an underscore inside a word alone", () => {
    expect(parseInline("ZIDANE_AGENT_CONFIG_FILE")).toEqual([
      { kind: "text", text: "ZIDANE_AGENT_CONFIG_FILE" },
    ]);
  });
});

describe("tables", () => {
  const source = [
    "| Build | P/F/S | Links |",
    "|---|:---:|---:|",
    "| 11.6.1000 | 141/0/0 | [log](https://ci.example/1) |",
    "| 11.6.1001 | 261/194/0 |",
  ].join("\n");

  it("reads a header, its alignment, and its body", () => {
    const [block] = parseMarkdown(source);
    expect(block).toEqual({
      kind: "table",
      header: ["Build", "P/F/S", "Links"],
      align: ["left", "center", "right"],
      rows: [
        ["11.6.1000", "141/0/0", "[log](https://ci.example/1)"],
        // A ragged row is padded rather than dropped.
        ["11.6.1001", "261/194/0", ""],
      ],
    });
  });

  it("does not swallow the paragraph above it", () => {
    const blocks = parseMarkdown(`Behave summary\n${source}`);
    expect(blocks.map((block) => block.kind)).toEqual(["paragraph", "table"]);
    expect(blocks[0]).toEqual({ kind: "paragraph", text: "Behave summary" });
  });

  it("leaves a pipe table with no delimiter row as prose", () => {
    expect(parseMarkdown("| just | text |").map((block) => block.kind)).toEqual(["paragraph"]);
  });
});
