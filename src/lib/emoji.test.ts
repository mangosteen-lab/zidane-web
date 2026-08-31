import { describe, expect, it } from "vitest";
import { ALL_EMOJI, EMOJI, emojiLabel, searchEmoji } from "./emoji";

describe("emoji", () => {
  it("searches on meaning rather than on the official name", () => {
    expect(searchEmoji("ship").map(([symbol]) => symbol)).toContain("🚀");
    expect(searchEmoji("ok").map(([symbol]) => symbol)).toContain("👍");
    expect(searchEmoji("bug").map(([symbol]) => symbol)).toEqual(["🐛"]);
  });

  it("matches a keyword by prefix, not by substring", () => {
    // "on" is the start of "online", but is also buried in "conversation".
    expect(searchEmoji("on").map(([symbol]) => symbol)).toContain("🟢");
    expect(searchEmoji("on").map(([symbol]) => symbol)).not.toContain("🧵");
  });

  it("answers nothing for an empty query, so the picker shows its groups", () => {
    expect(searchEmoji("   ")).toEqual([]);
  });

  it("holds every symbol exactly once, with keywords to find it by", () => {
    const symbols = ALL_EMOJI.map(([symbol]) => symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
    expect(ALL_EMOJI.every(([, keywords]) => keywords.trim().length > 0)).toBe(true);
    expect(EMOJI.every((group) => group.items.length > 0)).toBe(true);
    expect(emojiLabel("thumbsup yes ok")).toBe("thumbsup");
  });
});
