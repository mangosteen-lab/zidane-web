import { describe, expect, it } from "vitest";
import { describeCron, filterSkills, fromLocalInput, relativeTime, toLocalInput } from "./cron";

describe("describeCron", () => {
  it("reads a schedule back in plain English", () => {
    expect(describeCron("0 2 * * *", "UTC")).toEqual({ ok: true, text: "At 02:00 UTC" });
    expect(describeCron("30 9 * * mon-fri", "UTC")).toEqual({ ok: true, text: "At 09:30 UTC on Mon, Tue, Wed, Thu, Fri" });
    expect(describeCron("*/15 * * * *", "UTC")).toEqual({ ok: true, text: "At minute 0, 15, 30, 45 of every hour" });
    expect(describeCron("* * * * *", "UTC")).toEqual({ ok: true, text: "Every minute" });
    expect(describeCron("0 0 1 jan *", "UTC")).toEqual({ ok: true, text: "At 00:00 UTC on day 1 of the month in Jan" });
    // Standard cron unions two restricted day fields, so the wording must not say "and".
    expect(describeCron("0 0 1 * mon", "UTC").ok && describeCron("0 0 1 * mon", "UTC")).toMatchObject({
      text: "At 00:00 UTC on Mon or on day 1 of the month",
    });
  });

  it("explains what is wrong instead of failing silently", () => {
    expect(describeCron("0 2 * *")).toEqual({ ok: false, error: "Five fields: minute hour day-of-month month day-of-week" });
    expect(describeCron("")).toMatchObject({ ok: false });
    expect(describeCron("99 * * * *")).toMatchObject({ ok: false, error: expect.stringContaining("minute must be between 0 and 59") });
    expect(describeCron("0 2 * * funday")).toMatchObject({ ok: false, error: expect.stringContaining("day of week") });
    expect(describeCron("5-1 * * * *")).toMatchObject({ ok: false, error: expect.stringContaining("runs backwards") });
  });
});

describe("the datetime-local round trip", () => {
  it("survives a return journey through the input's local wall-clock format", () => {
    const at = fromLocalInput("2026-09-01T14:30");
    expect(at).not.toBeNull();
    expect(toLocalInput(at)).toBe("2026-09-01T14:30");
    expect(toLocalInput(null)).toBe("");
    expect(fromLocalInput("")).toBeNull();
    expect(fromLocalInput("not a date")).toBeNull();
  });
});

describe("filterSkills", () => {
  const skills = ["release-notes", "Dev CVE Fix", "jira_triage", "deploy"];

  it("finds a skill however its name is punctuated", () => {
    // The naming convention differs between hand-placed and imported skills; searching
    // should not require remembering which one you are looking at.
    expect(filterSkills(skills, "release notes")).toEqual(["release-notes"]);
    expect(filterSkills(skills, "RELEASE-NOTES")).toEqual(["release-notes"]);
    expect(filterSkills(skills, "cve")).toEqual(["Dev CVE Fix"]);
    expect(filterSkills(skills, "jira triage")).toEqual(["jira_triage"]);
    expect(filterSkills(skills, "e")).toHaveLength(4);
  });

  it("returns everything for an empty query and nothing for a miss", () => {
    expect(filterSkills(skills, "")).toEqual(skills);
    expect(filterSkills(skills, "   ")).toEqual(skills);
    expect(filterSkills(skills, "nonexistent")).toEqual([]);
  });
});

describe("relativeTime", () => {
  it("says how long is left, at the coarseness that is actually useful", () => {
    const now = Date.now();
    expect(relativeTime(null)).toBe("Never");
    expect(relativeTime(now - 60_000)).toBe("Due now");
    expect(relativeTime(now + 30_000)).toBe("in 30s");
    expect(relativeTime(now + 20 * 60_000)).toBe("in 20 min");
    expect(relativeTime(now + 6 * 3_600_000)).toBe("in 6 h");
    expect(relativeTime(now + 3 * 86_400_000)).toBe("in 3 days");
  });
});
