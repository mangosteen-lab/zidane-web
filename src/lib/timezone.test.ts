// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeCron, fromLocalInput, toLocalInput } from "./cron";
import { TIMEZONE_KEY, offsetLabel, setTimezone, timeZone, zoneOffset } from "./timezone";

afterEach(() => { setTimezone(""); localStorage.removeItem(TIMEZONE_KEY); });

describe("the chosen zone", () => {
  it("follows the browser until something is chosen", () => {
    expect(timeZone()).toBeUndefined();
    setTimezone("Asia/Shanghai");
    expect(timeZone()).toBe("Asia/Shanghai");
  });

  it("refuses a zone the browser cannot use rather than storing it", () => {
    setTimezone("Mars/Olympus");
    expect(timeZone()).toBeUndefined();
  });

  it("measures the offset of a zone at an instant", () => {
    // A fixed-offset zone, so this says the same thing in January and July.
    expect(zoneOffset(Date.UTC(2026, 0, 15, 12), "Asia/Shanghai")).toBe(480);
    expect(zoneOffset(Date.UTC(2026, 0, 15, 12), "UTC")).toBe(0);
    // Half-hour zones are the reason this is minutes rather than hours.
    expect(zoneOffset(Date.UTC(2026, 0, 15, 12), "Asia/Kolkata")).toBe(330);
  });

  it("follows daylight saving rather than assuming one offset a year", () => {
    const winter = zoneOffset(Date.UTC(2026, 0, 15, 12), "Europe/London");
    const summer = zoneOffset(Date.UTC(2026, 6, 15, 12), "Europe/London");
    expect(winter).toBe(0);
    expect(summer).toBe(60);
  });

  it("writes an offset the way a person reads one", () => {
    expect(offsetLabel(Date.UTC(2026, 0, 15, 12), "UTC")).toBe("UTC");
    expect(offsetLabel(Date.UTC(2026, 0, 15, 12), "Asia/Shanghai")).toBe("UTC+08:00");
    expect(offsetLabel(Date.UTC(2026, 0, 15, 12), "Asia/Kolkata")).toBe("UTC+05:30");
    expect(offsetLabel(Date.UTC(2026, 0, 15, 12), "America/New_York")).toBe("UTC-05:00");
  });
});

describe("a cron expression read in a zone", () => {
  // The local reading is computed from *today's* offset, so the clock has to be held
  // still or half these assertions change with the seasons.
  const on = (iso: string) => { vi.useFakeTimers(); vi.setSystemTime(new Date(iso)); };
  afterEach(() => { vi.useRealTimers(); });

  it("keeps UTC as the statement and adds the local reading", () => {
    const description = describeCron("0 2 * * *", "Asia/Shanghai");
    expect(description.ok).toBe(true);
    // The agent fires on UTC, so that has to stay the thing the row asserts.
    expect(description.ok && description.text).toContain("At 02:00 UTC");
    expect(description.ok && description.text).toContain("10:00");
  });

  it("says nothing extra to somebody already reading UTC", () => {
    const description = describeCron("0 2 * * *", "UTC");
    expect(description.ok && description.text).toBe("At 02:00 UTC");
  });

  it("shifts the date as well as the clock where the offset crosses midnight", () => {
    on("2026-01-15T00:00:00Z");
    // 02:00 UTC is 21:00 the previous day in New York; the clock is what is shown, and
    // it must not silently read 02:00.
    const description = describeCron("0 2 * * *", "America/New_York");
    expect(description.ok && description.text).toContain("21:00");
  });

  it("reads an hour later in the same zone once the clocks go forward", () => {
    // The honest limit of a repeating expression: one row cannot be right all year, so
    // it says what is true today and the field help says the rest.
    on("2026-01-15T00:00:00Z");
    const winter = describeCron("0 2 * * *", "Europe/London");
    // On GMT the offset is zero, so there is nothing to add beside the UTC statement.
    expect(winter.ok && winter.text).toBe("At 02:00 UTC");
    on("2026-07-15T00:00:00Z");
    const summer = describeCron("0 2 * * *", "Europe/London");
    expect(summer.ok && summer.text).toContain("03:00 Europe/London");
  });

  it("handles a half-hour zone, which an hour-based shift would not", () => {
    const description = describeCron("0 2 * * *", "Asia/Kolkata");
    expect(description.ok && description.text).toContain("07:30");
  });

  it("still reports a malformed expression rather than a time", () => {
    expect(describeCron("nonsense", "Asia/Shanghai").ok).toBe(false);
  });
});

describe("a schedule window typed into a form", () => {
  it("round-trips an instant through the chosen zone", () => {
    const at = Date.UTC(2026, 5, 15, 12, 30);
    for (const zone of ["UTC", "Asia/Shanghai", "Asia/Kolkata", "Europe/London", "America/New_York"]) {
      expect(fromLocalInput(toLocalInput(at, zone), zone), zone).toBe(at);
    }
  });

  it("writes the wall clock of the zone, not of the browser", () => {
    expect(toLocalInput(Date.UTC(2026, 5, 15, 12, 0), "Asia/Shanghai")).toBe("2026-06-15T20:00");
    expect(toLocalInput(Date.UTC(2026, 5, 15, 12, 0), "UTC")).toBe("2026-06-15T12:00");
  });

  it("round-trips across a daylight-saving boundary", () => {
    // British summer time starts on 29 March 2026; an offset taken at the wrong instant
    // lands this an hour out.
    const at = Date.UTC(2026, 2, 29, 10, 0);
    expect(fromLocalInput(toLocalInput(at, "Europe/London"), "Europe/London")).toBe(at);
  });

  it("stays empty for an empty field", () => {
    expect(toLocalInput(null, "UTC")).toBe("");
    expect(fromLocalInput("", "UTC")).toBeNull();
  });
});
