/**
 * A deliberately small Markdown renderer for agent replies.
 *
 * It builds React elements rather than HTML, so nothing the model writes can inject
 * markup, and no sanitizer is needed. Only the subset that shows up in agent output is
 * supported: headings, fenced and inline code, lists, quotes, rules, emphasis, links.
 * Inline spans do not nest — a bold link renders as one or the other, not both.
 */

import { JSX } from "react";
import { splitMentions } from "./mentions";
import { useCopy } from "../components/controls";

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "code"; language: string; content: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "table"; header: string[]; align: ("left" | "right" | "center")[]; rows: string[][] }
  | { kind: "rule" };

export type Span =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "link"; text: string; href: string };

const FENCE = /^\s*```(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
// A table is a header row, a delimiter row of dashes and colons, then its body. Agent
// output is full of them — a result matrix is the natural shape for a test report — and
// rendered as a paragraph they are unreadable.
const TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const TABLE_RULE = /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/;

function tableCells(line: string): string[] {
  return TABLE_ROW.exec(line)![1].split("|").map((cell) => cell.trim());
}

export function parseMarkdown(source: string): Block[] {
  const lines = String(source ?? "").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const fence = FENCE.exec(line);
    if (fence) {
      const content: string[] = [];
      index += 1;
      // An unterminated fence is normal mid-stream; run it to the end of what we have.
      while (index < lines.length && !FENCE.test(lines[index])) content.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push({ kind: "code", language: fence[1].trim(), content: content.join("\n") });
      continue;
    }
    if (!line.trim()) { index += 1; continue; }
    if (TABLE_ROW.test(line) && index + 1 < lines.length && TABLE_RULE.test(lines[index + 1])) {
      const header = tableCells(line);
      const align = tableCells(lines[index + 1]).map((cell) =>
        cell.endsWith(":") ? (cell.startsWith(":") ? "center" : "right") : "left");
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && TABLE_ROW.test(lines[index]) && !TABLE_RULE.test(lines[index])) {
        // A ragged row is normal in hand-written markdown; pad it rather than drop it.
        const cells = tableCells(lines[index++]);
        rows.push(header.map((_, column) => cells[column] ?? ""));
      }
      blocks.push({ kind: "table", header, align: header.map((_, column) => align[column] ?? "left"), rows });
      continue;
    }
    if (RULE.test(line)) { blocks.push({ kind: "rule" }); index += 1; continue; }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2].trim() });
      index += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && QUOTE.test(lines[index])) quoted.push(QUOTE.exec(lines[index++])![1]);
      blocks.push({ kind: "quote", text: quoted.join(" ").trim() });
      continue;
    }
    const ordered = NUMBERED.test(line);
    if (ordered || BULLET.test(line)) {
      const items: string[] = [];
      while (index < lines.length) {
        const match = (ordered ? NUMBERED : BULLET).exec(lines[index]);
        if (!match) break;
        items.push(match[1].trim());
        index += 1;
      }
      blocks.push({ kind: "list", ordered, items });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length) {
      const next = lines[index];
      if (!next.trim() || FENCE.test(next) || HEADING.test(next) || BULLET.test(next) || NUMBERED.test(next) || QUOTE.test(next) || RULE.test(next)) break;
      if (TABLE_ROW.test(next) && TABLE_RULE.test(lines[index + 1] ?? "")) break;
      paragraph.push(next.trim());
      index += 1;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}

// Underscore emphasis has to be flanked by non-word characters, or every
// SCREAMING_SNAKE_CASE identifier in an agent reply turns into italics.
const INLINE = new RegExp(
  [
    "(`+)([\\s\\S]*?)\\1",
    "\\[([^\\]]*)\\]\\(([^)\\s]+)\\)",
    "\\*\\*([\\s\\S]+?)\\*\\*",
    "(?<![A-Za-z0-9])__([\\s\\S]+?)__(?![A-Za-z0-9])",
    "\\*([^*]+?)\\*",
    "(?<![A-Za-z0-9])_([^_]+?)_(?![A-Za-z0-9])",
  ].join("|"),
  "g",
);

export function safeHref(value: string): string | null {
  const href = value.trim();
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : null;
}

export function parseInline(source: string): Span[] {
  const spans: Span[] = [];
  const text = String(source ?? "");
  let cursor = 0;
  INLINE.lastIndex = 0;
  let match = INLINE.exec(text);
  while (match) {
    if (match.index > cursor) spans.push({ kind: "text", text: text.slice(cursor, match.index) });
    if (match[1]) spans.push({ kind: "code", text: match[2].trim() });
    else if (match[4] !== undefined) {
      const href = safeHref(match[4]);
      // A link to anything but http(s)/mailto keeps its literal text and loses the href.
      spans.push(href ? { kind: "link", text: match[3] || href, href } : { kind: "text", text: `[${match[3]}](${match[4]})` });
    } else if (match[5] !== undefined) spans.push({ kind: "strong", text: match[5] });
    else if (match[6] !== undefined) spans.push({ kind: "strong", text: match[6] });
    else if (match[7] !== undefined) spans.push({ kind: "em", text: match[7] });
    else if (match[8] !== undefined) spans.push({ kind: "em", text: match[8] });
    cursor = match.index + match[0].length;
    match = INLINE.exec(text);
  }
  if (cursor < text.length) spans.push({ kind: "text", text: text.slice(cursor) });
  return spans;
}

/**
 * Plain text with the mentions picked out.
 *
 * Only in the runs that stayed text: an `@name` inside a code span is a literal, and a
 * link's label belongs to the link.
 */
/**
 * @param mentionProps Handlers to hang on a mention of a given name — what makes an
 *   `@agent` in a transcript open the same card its name opens anywhere else. The card
 *   itself belongs to whoever knows the roster; this only marks where it was pointed at.
 */
export function MentionText({ text, mentions, mentionProps }: {
  text: string; mentions?: string[];
  mentionProps?: (name: string) => Record<string, unknown> | undefined;
}) {
  if (!mentions?.length) return <>{text}</>;
  return <>{splitMentions(text, mentions).map((run, index) => (run.mention
    ? <b
        key={index}
        className={`mention${mentionProps?.(run.mention) ? " mention-known" : ""}`}
        title={run.mention === "all" ? "Every agent in this room" : run.mention}
        {...(run.mention === "all" ? {} : mentionProps?.(run.mention) ?? {})}
      >{run.text}</b>
    : <span key={index}>{run.text}</span>))}</>;
}

function Inline({ text, mentions, mentionProps }: {
  text: string; mentions?: string[];
  mentionProps?: (name: string) => Record<string, unknown> | undefined;
}) {
  return <>{parseInline(text).map((span, index) => {
    if (span.kind === "code") return <code key={index}>{span.text}</code>;
    if (span.kind === "strong") return <strong key={index}>{span.text}</strong>;
    if (span.kind === "em") return <em key={index}>{span.text}</em>;
    if (span.kind === "link") return <a key={index} href={span.href} target="_blank" rel="noreferrer noopener">{span.text}</a>;
    return <MentionText key={index} text={span.text} mentions={mentions} mentionProps={mentionProps} />;
  })}</>;
}

/** @param mentions The agent roster, so an `@name` that would dispatch is marked as one. */
/**
 * A fenced block, with the two things a reader wants from one: what language it is, and
 * a way to take it. Long lines scroll rather than wrap — a wrapped log is a worse log.
 */
function CodeBlock({ language, content }: { language: string; content: string }) {
  const { copied, copy } = useCopy();
  return <div className="code-block">
    <div className="code-bar">
      <span className="code-language">{language || "text"}</span>
      <button
        className={`btn-ghost btn-sm code-copy${copied ? " done" : ""}`}
        onClick={() => void copy(content)}
        title={copied ? "Copied" : "Copy this code block"}
        aria-label="Copy this code block"
      >{copied ? "Copied" : "Copy"}</button>
    </div>
    <pre><code>{content}</code></pre>
  </div>;
}

export function Markdown({ text, mentions, mentionProps }: {
  text: string; mentions?: string[];
  mentionProps?: (name: string) => Record<string, unknown> | undefined;
}) {
  const inline = (key: number | string, value: string) => <Inline text={value} mentions={mentions} mentionProps={mentionProps} key={key as number} />;
  return <div className="markdown">{parseMarkdown(text).map((block, index) => {
    if (block.kind === "code") return <CodeBlock key={index} language={block.language} content={block.content} />;
    if (block.kind === "table") return <div className="table-scroll" key={index}><table className="md-table">
      <thead><tr>{block.header.map((cell, column) => <th key={column} style={{ textAlign: block.align[column] }}>{inline(0, cell)}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>
        {row.map((cell, column) => <td key={column} style={{ textAlign: block.align[column] }}>{inline(0, cell)}</td>)}
      </tr>)}</tbody>
    </table></div>;
    if (block.kind === "rule") return <hr key={index} />;
    if (block.kind === "quote") return <blockquote key={index}>{inline(0, block.text)}</blockquote>;
    if (block.kind === "list") {
      const items = block.items.map((item, position) => <li key={position}>{inline(0, item)}</li>);
      return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
    }
    if (block.kind === "heading") {
      const Tag = `h${Math.min(block.level + 2, 6)}` as keyof JSX.IntrinsicElements;
      return <Tag key={index}>{inline(0, block.text)}</Tag>;
    }
    return <p key={index}>{inline(0, block.text)}</p>;
  })}</div>;
}
