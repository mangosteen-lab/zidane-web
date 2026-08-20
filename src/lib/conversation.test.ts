import { describe, expect, it } from "vitest";
import { conversationFromEvents } from "./conversation";

const sent = (id: string, text: string, created: number, conversation = "c1") => ({ type: "PROMPT_SENT", delivery_id: id, conversation_id: conversation, text, created });
const chunk = (id: string, text: string, conversation = "c1") => ({ type: "PROMPT_EVENT", event: "text", delivery_id: id, conversation_id: conversation, text });

describe("direct chat transcript", () => {
  it("joins streamed chunks into one answer per delivery, oldest first", () => {
    const turns = conversationFromEvents([
      sent("d2", "second question", 200),
      sent("d1", "first question", 100),
      chunk("d1", "Hello "),
      chunk("d1", "world"),
      { type: "PROMPT_DONE", delivery_id: "d1", status: "completed" },
      chunk("d2", "Working on it"),
    ]);
    expect(turns.map((turn) => turn.delivery_id)).toEqual(["d1", "d2"]);
    expect(turns[0]).toMatchObject({ prompt: "first question", answer: "Hello world", status: "completed" });
    expect(turns[1]).toMatchObject({ answer: "Working on it", status: "running" });
  });

  it("falls back to the final text when nothing streamed", () => {
    const turns = conversationFromEvents([
      sent("d1", "ask", 1),
      { type: "PROMPT_DONE", delivery_id: "d1", status: "completed", final_text: "the whole answer" },
    ]);
    expect(turns[0].answer).toBe("the whole answer");
  });

  it("keeps the failure reason and ignores unrelated agent events", () => {
    const turns = conversationFromEvents([
      sent("d1", "ask", 1),
      { type: "STATE_APPLIED", revision: "r1" },
      { type: "KNOWLEDGE_SYNCED", source_id: "s1" },
      { type: "PROMPT_DONE", delivery_id: "d1", status: "error", error: "no model configured" },
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ status: "error", error: "no model configured" });
  });

  it("still shows a reply whose prompt has aged out of retention", () => {
    const turns = conversationFromEvents([chunk("d9", "orphaned answer")]);
    expect(turns[0]).toMatchObject({ prompt: "", answer: "orphaned answer" });
  });
});

describe("conversation scoping", () => {
  it("shows only the turns of the conversation the agent is currently in", () => {
    const events = [
      sent("d1", "older question", 100, "c1"),
      chunk("d1", "older answer", "c1"),
      sent("d2", "current question", 200, "c2"),
      chunk("d2", "current answer", "c2"),
    ];
    expect(conversationFromEvents(events, "c2").map((turn) => turn.prompt)).toEqual([
      "current question",
    ]);
    expect(conversationFromEvents(events, "c1").map((turn) => turn.prompt)).toEqual([
      "older question",
    ]);
    expect(conversationFromEvents(events)).toHaveLength(2);
  });

  it("hides turns recorded before conversations were tracked", () => {
    const legacy = [{ type: "PROMPT_SENT", delivery_id: "d0", text: "no conversation", created: 1 }];
    expect(conversationFromEvents(legacy, "c1")).toEqual([]);
    expect(conversationFromEvents(legacy)).toHaveLength(1);
  });
});
