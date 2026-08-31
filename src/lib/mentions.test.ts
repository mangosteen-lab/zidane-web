import { describe, expect, it } from "vitest";
import { applyMention, mentionMatches, mentionToken, splitMentions } from "./mentions";

describe("mentionToken", () => {
  it("finds the token being typed at the caret", () => {
    expect(mentionToken("@wo", 3)).toEqual({ query: "wo", start: 0 });
    expect(mentionToken("hey @wo", 7)).toEqual({ query: "wo", start: 4 });
    expect(mentionToken("@", 1)).toEqual({ query: "", start: 0 });
  });

  it("ignores an @ that does not start a word", () => {
    expect(mentionToken("mail me@host", 12)).toBeNull();
  });

  it("closes the token once the name is followed by a space", () => {
    expect(mentionToken("@worker-1 do it", 15)).toBeNull();
  });

  it("reads the token at the caret, not the one after it", () => {
    // Caret sits right after "@wo" while "@other" trails behind it.
    expect(mentionToken("@wo and @other", 3)).toEqual({ query: "wo", start: 0 });
  });
});

describe("mentionMatches", () => {
  const names = ["worker-1", "worker-2", "auditor"];

  it("offers every target for a bare @", () => {
    expect(mentionMatches({ query: "", start: 0 }, names)).toEqual([
      "all", "worker-1", "worker-2", "auditor",
    ]);
  });

  it("filters by prefix, case-insensitively", () => {
    expect(mentionMatches({ query: "WOR", start: 0 }, names)).toEqual(["worker-1", "worker-2"]);
    expect(mentionMatches({ query: "a", start: 0 }, names)).toEqual(["all", "auditor"]);
    expect(mentionMatches({ query: "zzz", start: 0 }, names)).toEqual([]);
  });

  it("returns nothing when no token is open", () => {
    expect(mentionMatches(null, names)).toEqual([]);
  });
});

describe("applyMention", () => {
  it("replaces the partial name without doubling the separator after it", () => {
    const token = mentionToken("hey @wo please", 7)!;
    expect(applyMention("hey @wo please", token, 7, "worker-1")).toEqual({
      text: "hey @worker-1 please",
      caret: 13,
    });
  });

  it("leaves the caret after the inserted space", () => {
    const result = applyMention("@wo", { query: "wo", start: 0 }, 3, "worker-1");
    expect(result.text).toBe("@worker-1 ");
    expect(result.text.slice(0, result.caret)).toBe("@worker-1 ");
  });
});

describe("splitMentions", () => {
  const roster = ["Cem Kaner", "Jeff Dean"];

  it("marks the mentions the dispatcher would act on, and leaves the rest as text", () => {
    expect(splitMentions("hey @Jeff Dean can you look?", roster)).toEqual([
      { text: "hey ", mention: null },
      { text: "@Jeff Dean", mention: "Jeff Dean" },
      { text: " can you look?", mention: null },
    ]);
  });

  it("takes the longest matching name, so a two-word agent is not cut in half", () => {
    expect(splitMentions("@Cem Kaner ping", ["Cem", "Cem Kaner"])).toEqual([
      { text: "@Cem Kaner", mention: "Cem Kaner" },
      { text: " ping", mention: null },
    ]);
  });

  it("matches case-insensitively but reports the roster's spelling", () => {
    expect(splitMentions("@jeff dean", roster)[0]).toEqual({ text: "@jeff dean", mention: "Jeff Dean" });
  });

  it("knows the broadcast target without it being on the roster", () => {
    expect(splitMentions("@all stand by", []).map((run) => run.mention)).toEqual(["all", null]);
  });

  it("leaves a name that is not registered, and an address, alone", () => {
    expect(splitMentions("@nobody there", roster).map((run) => run.mention)).toEqual([null]);
    expect(splitMentions("mail me at sean@Jeff Dean", roster).map((run) => run.mention)).toEqual([null]);
  });

  it("does not match a mention that runs into another word", () => {
    expect(splitMentions("@Jeff Deanington", roster).map((run) => run.mention)).toEqual([null]);
  });

  it("keeps text whole when there is nothing to mark", () => {
    expect(splitMentions("no mentions here", roster)).toEqual([{ text: "no mentions here", mention: null }]);
    expect(splitMentions("", roster)).toEqual([{ text: "", mention: null }]);
  });
});
