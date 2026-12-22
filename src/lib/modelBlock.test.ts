import { describe, expect, it } from "vitest";
import { modelBlockAdvice, modelBlockState, remainingWait } from "./modelBlock";

const NOW = Date.parse("2026-12-21T12:00:00Z");

describe("model block state", () => {
  it("separates what passes from what needs a person", () => {
    // Amber: the provider will serve again on its own, so this is information.
    const limited = modelBlockState({ reason: "rate_limit", since: NOW - 60_000 }, NOW)!;
    expect(limited.tone).toBe("warn");
    expect(limited.passes).toBe(true);
    expect(modelBlockState({ reason: "overloaded", since: NOW }, NOW)!.tone).toBe("warn");

    // Red: nothing changes until somebody pays or signs in. An online agent in this
    // state cannot answer at all, which is the closest thing to unhealthy it has.
    const quota = modelBlockState({ reason: "quota", since: NOW }, NOW)!;
    expect(quota.tone).toBe("danger");
    expect(quota.passes).toBe(false);
    expect(quota.title).toContain("Waiting will not help");
    expect(modelBlockState({ reason: "auth", since: NOW }, NOW)!.tone).toBe("danger");
  });

  it("counts down to the time the provider named", () => {
    const block = { reason: "rate_limit", since: NOW, until: NOW + 14 * 60_000 };
    expect(modelBlockState(block, NOW)!.label).toBe("Rate limited · 14m");
    expect(modelBlockState({ ...block, until: NOW + 2 * 3_600_000 }, NOW)!.label)
      .toBe("Rate limited · 2h 0m");
    // The last minute still reads as a minute rather than as zero.
    expect(remainingWait({ ...block, until: NOW + 10_000 }, NOW)).toBe("1m");
  });

  it("says only the state when the provider named no time", () => {
    // Inventing an end would have the console announce a recovery that never happened.
    expect(modelBlockState({ reason: "rate_limit", since: NOW }, NOW)!.label)
      .toBe("Rate limited");
    expect(remainingWait({ reason: "quota", since: NOW, until: null }, NOW)).toBe("");
  });

  it("draws nothing for no block, or for a reason it has no copy for", () => {
    expect(modelBlockState(null)).toBeNull();
    expect(modelBlockState(undefined)).toBeNull();
    // A badge that says something is wrong without saying what cannot be acted on.
    expect(modelBlockState({ reason: "teapot", since: NOW }, NOW)).toBeNull();
  });

  it("tells the reader whether anything else can answer", () => {
    const limited = modelBlockState({ reason: "rate_limit", since: NOW }, NOW)!;
    const quota = modelBlockState({ reason: "quota", since: NOW }, NOW)!;
    expect(modelBlockAdvice(limited, 1)).toContain("switch to it");
    expect(modelBlockAdvice(limited, 0)).toContain("until the limit resets");
    expect(modelBlockAdvice(quota, 2)).toContain("Make it the default");
    expect(modelBlockAdvice(quota, 0)).toContain("cannot answer anything");
  });
});
