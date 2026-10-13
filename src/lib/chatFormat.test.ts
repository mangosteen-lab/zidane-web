import { describe, expect, it } from "vitest";
import {
  AVATAR_TONES, avatarTone, commandKey, commandToken, conversationTotals, dayLabel, initials,
  inboxEntries, mergeSeen, opensNewDay, sameBlock, scopeUnread, splitCommand, unreadCount,
} from "./chatFormat";
import type { ChatActivity, ConversationActivity } from "./chatFormat";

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
  /** The facts a row carries beside its counter; irrelevant to the arithmetic. */
  const quiet = { newest: null, mention: false };
  const conversation = (thread_id: string, messages: number, scope: Partial<ConversationActivity>) => ({
    thread_id, messages, room_id: null, agent_id: null, title: thread_id,
    status: "live" as const, last_message_at: 9, working: false, ...quiet, ...scope,
  });
  const activity: ChatActivity = {
    rooms: [{ room_id: "r1", messages: 12, last_message_at: 4, ...quiet }],
    agents: [
      { agent_id: "a1", messages: 3, last_message_at: 9, ...quiet },
      { agent_id: "a2", messages: 0, last_message_at: null, ...quiet },
    ],
  };

  it("keys rooms, agents and conversations apart, so a shared id cannot collide", () => {
    expect(conversationTotals(activity)).toEqual({ "room:r1": 12, "agent:a1": 3, "agent:a2": 0 });
    expect(conversationTotals({ rooms: [], agents: [] })).toEqual({});
    expect(conversationTotals({
      ...activity,
      threads: [conversation("t1", 2, { room_id: "r1" })],
    })["thread:t1"]).toBe(2);
  });

  it("adds a room's unread conversations to its own, so opening a list reads the list", () => {
    const withThreads: ChatActivity = {
      ...activity,
      threads: [
        conversation("t1", 4, { room_id: "r1" }),
        conversation("t2", 1, { room_id: "r1" }),
        conversation("t3", 5, { agent_id: "a1" }),
      ],
    };
    const totals = conversationTotals(withThreads);
    // The room's main stream read, both conversations in it still unread.
    const seen = { "room:r1": 12, "thread:t2": 1 };
    expect(scopeUnread(withThreads, totals, seen, "room:r1")).toBe(4);
    expect(scopeUnread(withThreads, totals, seen, "agent:a1")).toBe(8);
  });

  it("takes the larger of what this browser and the account have read", () => {
    expect(mergeSeen({ "room:r1": 12, "agent:a1": 1 }, { "room:r1": 4, "thread:t1": 7 }))
      .toEqual({ "room:r1": 12, "agent:a1": 1, "thread:t1": 7 });
    expect(mergeSeen({ "room:r1": 2 }, undefined)).toEqual({ "room:r1": 2 });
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

describe("the inbox", () => {
  const said = (text: string, extra: Record<string, unknown> = {}) => ({
    author_type: "agent", author_name: "jeff", text, kind: null, outcome: null,
    created: 100, ...extra,
  });
  const conversation = (id: string, over: Record<string, unknown>) => ({
    thread_id: id, room_id: null, agent_id: "a1", title: id, status: "live" as const,
    messages: 1, last_message_at: 100, working: false, mention: false,
    newest: said("something happened"), ...over,
  });

  const activity: ChatActivity = {
    rooms: [],
    agents: [{
      agent_id: "a1", messages: 1, last_message_at: 400, mention: false,
      // An event with no conversation: a scheduled run that failed lands on the stream.
      newest: said("Scheduled task “Reindex” failed.", {
        kind: "task_report", outcome: "error", created: 400,
      }),
    }],
    threads: [
      conversation("ordinary", { last_message_at: 500, newest: said("done", { created: 500 }) }),
      conversation("busy", { working: true, last_message_at: 200 }),
      conversation("named", { mention: true, last_message_at: 100 }),
      conversation("read-already", { messages: 3, last_message_at: 900 }),
    ],
  };
  const totals = conversationTotals(activity);
  const entries = inboxEntries(activity, totals, { "thread:read-already": 3 });

  it("puts what is waiting on a person above what is merely new", () => {
    expect(entries.map((entry) => [entry.key, entry.tier, entry.cause])).toEqual([
      // Everything that wants a person first — newest of those at the top — then what
      // is being answered, and only then what is merely new, however recent it is.
      ["agent:a1", "attention", "failure"],
      ["thread:named", "attention", "mention"],
      ["thread:busy", "working", "working"],
      ["thread:ordinary", "new", ""],
    ]);
  });

  it("leaves out what has been read, and keeps newest first inside a tier", () => {
    expect(entries.some((entry) => entry.key === "thread:read-already")).toBe(false);
    const fresh = inboxEntries(
      { ...activity, agents: [], threads: (activity.threads ?? []).slice(0, 2) },
      totals,
      {},
    );
    expect(fresh.map((entry) => entry.key)).toEqual(["thread:busy", "thread:ordinary"]);
  });

  it("titles a main stream by what landed on it, since it has no title of its own", () => {
    const stream = entries.find((entry) => entry.key === "agent:a1")!;
    expect(stream.title).toBe("Scheduled task “Reindex” failed.");
    expect(stream.threadId).toBe("");
    expect(stream.agentId).toBe("a1");
  });

  it("never reads a row its own title twice", () => {
    // A main stream's title *is* its newest message, so the line under it is what is
    // left of that message — the detail under the headline — and not the headline back.
    const detailed = inboxEntries(
      { rooms: [], agents: [{
        agent_id: "a9", messages: 1, last_message_at: 10, mention: false,
        newest: said("Scheduled task “Reindex” failed.\n\nError: shard 3 unreachable", {
          kind: "task_report", outcome: "error",
        }),
      }], threads: [] },
      { "agent:a9": 1 },
      {},
    );
    expect(detailed[0].title).toBe("Scheduled task “Reindex” failed.");
    expect(detailed[0].preview).toBe("Error: shard 3 unreachable");
    // A conversation has a title already, so its line is the whole of what was said.
    expect(entries.find((entry) => entry.key === "thread:ordinary")!.preview).toBe("done");
  });

  it("does not call a conversation broken because somebody said the word", () => {
    const talking = inboxEntries(
      { rooms: [], agents: [], threads: [conversation("t9", {
        newest: said("the deploy hit an error, retrying", { outcome: "error" }),
      })] },
      { "thread:t9": 1 },
      {},
    );
    // No `kind`, so nobody generated it: an agent talking about a failure is talking.
    expect(talking[0].tier).toBe("new");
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
