import { describe, expect, it } from "vitest";
import { describeCron, fromLocalInput, toLocalInput } from "./cron";

describe("describeCron", () => {
  it("reads a schedule back in plain English", () => {
    expect(describeCron("0 2 * * *")).toEqual({ ok: true, text: "At 02:00 UTC" });
    expect(describeCron("30 9 * * mon-fri")).toEqual({ ok: true, text: "At 09:30 UTC on Mon, Tue, Wed, Thu, Fri" });
    expect(describeCron("*/15 * * * *")).toEqual({ ok: true, text: "At minute 0, 15, 30, 45 of every hour" });
    expect(describeCron("* * * * *")).toEqual({ ok: true, text: "Every minute" });
    expect(describeCron("0 0 1 jan *")).toEqual({ ok: true, text: "At 00:00 UTC on day 1 of the month in Jan" });
    // Standard cron unions two restricted day fields, so the wording must not say "and".
    expect(describeCron("0 0 1 * mon").ok && describeCron("0 0 1 * mon")).toMatchObject({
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
