import { describe, expect, it } from "vitest";
import {
  AVATAR_TONES, avatarTone, commandKey, commandToken, conversationTotals, dayLabel, initials,
  opensNewDay, sameBlock, splitCommand, unreadCount,
} from "./chatFormat";

const at = (iso: string) => new Date(iso).getTime() / 1000;

describe("initials", () => {
  it("takes the first and last word", () => {
    expect(initials("worker one")).toBe("WO");
    expect(initials("release-audit-bot")).toBe("RB");
  });

  it("takes two letters from a single word", () => {
    expect(initials("auditor")).toBe("AU");
    expect(initials("x")).toBe("X");
  });

  it("survives a name with nothing usable in it", () => {
    expect(initials("   ")).toBe("?");
  });
});

describe("avatarTone", () => {
  it("is stable for a name and stays in range", () => {
    for (const name of ["worker-1", "auditor", "You", "", "🙂"]) {
      const tone = avatarTone(name);
      expect(tone).toBe(avatarTone(name));
      expect(tone).toBeGreaterThanOrEqual(0);
      expect(tone).toBeLessThan(AVATAR_TONES);
    }
  });

  it("spreads similar names across tones", () => {
    const tones = new Set(["worker-1", "worker-2", "worker-3", "worker-4"].map(avatarTone));
    expect(tones.size).toBeGreaterThan(1);
  });
});

describe("sameBlock", () => {
  const base = { author: "worker-1", time: at("2026-08-20T10:00:00Z") };

  it("continues a block for the same author within the window", () => {
    expect(sameBlock(base, { author: "worker-1", time: base.time + 60 })).toBe(true);
  });

  it("breaks on a different author", () => {
    expect(sameBlock(base, { author: "You", time: base.time + 60 })).toBe(false);
  });

  it("breaks after a long pause", () => {
    expect(sameBlock(base, { author: "worker-1", time: base.time + 600 })).toBe(false);
  });

  it("starts a block when there is nothing before it", () => {
    expect(sameBlock(undefined, base)).toBe(false);
  });
});

describe("opensNewDay", () => {
  it("opens on the first message", () => {
    expect(opensNewDay(undefined, at("2026-08-20T10:00:00Z"))).toBe(true);
  });

  it("stays closed within one local day", () => {
    const morning = at("2026-08-20T09:00:00");
    const evening = at("2026-08-20T21:00:00");
    expect(opensNewDay(morning, evening)).toBe(false);
  });

  it("opens across a local midnight", () => {
    expect(opensNewDay(at("2026-08-20T23:00:00"), at("2026-08-21T01:00:00"))).toBe(true);
  });
});

describe("dayLabel", () => {
  const now = new Date("2026-08-20T12:00:00").getTime();

  it("names the recent days", () => {
    expect(dayLabel(at("2026-08-20T09:00:00"), now)).toBe("Today");
    expect(dayLabel(at("2026-08-19T23:30:00"), now)).toBe("Yesterday");
  });

  it("writes out anything older", () => {
    const label = dayLabel(at("2026-08-01T09:00:00"), now);
    expect(label).not.toBe("Today");
    expect(label).not.toBe("Yesterday");
    expect(label).toMatch(/1/);
  });
});

describe("unread counts", () => {
  const activity = {
    rooms: [{ room_id: "r1", messages: 12, last_message_at: 4 }],
    agents: [
      { agent_id: "a1", messages: 3, last_message_at: 9 },
      { agent_id: "a2", messages: 0, last_message_at: null },
    ],
  };

  it("keys rooms and agents apart, so an id shared between them cannot collide", () => {
    expect(conversationTotals(activity)).toEqual({ "room:r1": 12, "agent:a1": 3, "agent:a2": 0 });
    expect(conversationTotals({ rooms: [], agents: [] })).toEqual({});
  });

  it("counts what has arrived since the conversation was last read", () => {
    const totals = conversationTotals(activity);
    expect(unreadCount(totals, { "room:r1": 10 }, "room:r1")).toBe(2);
    expect(unreadCount(totals, { "room:r1": 12 }, "room:r1")).toBe(0);
  });

  it("treats a conversation never opened as entirely unread", () => {
    expect(unreadCount(conversationTotals(activity), {}, "agent:a1")).toBe(3);
    expect(unreadCount(conversationTotals(activity), {}, "agent:a2")).toBe(0);
  });

  it("clamps at nothing when history was deleted under a read count", () => {
    expect(unreadCount({ "room:r1": 2 }, { "room:r1": 12 }, "room:r1")).toBe(0);
    expect(unreadCount({}, { "room:gone": 4 }, "room:gone")).toBe(0);
  });
});

describe("$skill and \\built-in commands", () => {
  it("offers completion only while the name is being typed at the front", () => {
    expect(commandToken("$", 1)).toEqual({ sigil: "$", name: "" });
    expect(commandToken("$pr-fi", 6)).toEqual({ sigil: "$", name: "pr-fi" });
    // A backslash completes the built-ins instead, under the same rules.
    expect(commandToken("\\w", 2)).toEqual({ sigil: "\\", name: "w" });
    // Settled: a space after the name ends the completion.
    expect(commandToken("$pr-fill ", 9)).toBe(null);
    // A dollar or a backslash anywhere but the front is ordinary text, as on the agent.
    expect(commandToken("run $pr-fill", 12)).toBe(null);
    expect(commandToken("$5", 2)).toBe(null);
  });

  it("matches a name however it was capitalised or joined", () => {
    expect(commandKey("PR_Fill")).toBe("pr-fill");
    expect(commandKey(" Deploy Notes ")).toBe("deploy-notes");
  });

  it("splits a sent message into its command and the rest", () => {
    expect(splitCommand("$pr-fill https://example.test/pull/1")).toEqual({
      sigil: "$", name: "pr-fill", rest: "https://example.test/pull/1",
    });
    expect(splitCommand("$deploy")).toEqual({ sigil: "$", name: "deploy", rest: "" });
    // The sigil is carried through, so the chip shows what was actually typed.
    expect(splitCommand("\\watch 15 the build")).toEqual({
      sigil: "\\", name: "watch", rest: "15 the build",
    });
    expect(splitCommand("no command here")).toBe(null);
  });
});
