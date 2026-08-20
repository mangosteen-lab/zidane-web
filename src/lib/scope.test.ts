import { describe, expect, it } from "vitest";
import { describeScope, toggleAgent, visibleToAgent } from "./scope";

describe("account resource visibility", () => {
  it("treats a resource saved before the setting existed as visible to everyone", () => {
    expect(visibleToAgent(undefined, "agent-1")).toBe(true);
    expect(visibleToAgent({}, "agent-1")).toBe(true);
  });

  it("limits a narrowed resource to the agents on its list", () => {
    const scope = { visibility: "selected" as const, agent_ids: ["agent-1"] };
    expect(visibleToAgent(scope, "agent-1")).toBe(true);
    expect(visibleToAgent(scope, "agent-2")).toBe(false);
    expect(visibleToAgent({ visibility: "none", agent_ids: ["agent-1"] }, "agent-1")).toBe(false);
  });

  it("describes and toggles the selection", () => {
    expect(describeScope({ visibility: "all", agent_ids: [] })).toBe("All agents");
    expect(describeScope({ visibility: "selected", agent_ids: ["a"] })).toBe("1 agent");
    expect(describeScope({ visibility: "selected", agent_ids: ["a", "b"] })).toBe("2 agents");
    const toggled = toggleAgent({ visibility: "selected", agent_ids: ["a"] }, "b");
    expect(toggled.agent_ids).toEqual(["a", "b"]);
    expect(toggleAgent(toggled, "a").agent_ids).toEqual(["b"]);
  });
});
