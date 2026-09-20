// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TIMEZONE_KEY, setTimezone, timeZone } from "../lib/timezone";
import { TimezoneSelect } from "./timezone";

/**
 * The native `<select>` this replaced rendered the platform's own popup — white over a
 * dark sidebar, and searchable only by the first letters of `America/…`. These are the
 * things it could not do.
 */
describe("the timezone picker", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    setTimezone("");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    setTimezone("");
    localStorage.removeItem(TIMEZONE_KEY);
  });

  const settle = async () => { await act(async () => { await Promise.resolve(); }); };
  const doc = () => host.ownerDocument;
  const trigger = () => doc().querySelector<HTMLButtonElement>(".tz-trigger")!;
  const search = () => doc().querySelector<HTMLInputElement>(".tz-search input")!;
  const options = () => [...doc().querySelectorAll<HTMLButtonElement>(".tz-option")];
  const click = async (node?: Element | null) => {
    await act(async () => { node?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await settle();
  };
  const type = async (value: string) => {
    const box = search();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  };
  const press = async (key: string) => {
    await act(async () => {
      search().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    await settle();
  };

  const mount = async () => {
    await act(async () => { root.render(<TimezoneSelect />); });
    await settle();
  };

  it("shows the zone in force, and that it is the machine's", async () => {
    await mount();
    expect(trigger().textContent).toContain("System timezone");
  });

  it("opens a panel of our own rather than the platform's select", async () => {
    await mount();
    expect(doc().querySelector(".tz-panel")).toBeNull();
    await click(trigger());
    expect(doc().querySelector(".tz-panel")).not.toBeNull();
    expect(doc().querySelector("select")).toBeNull();
    expect(options().length).toBeGreaterThan(1);
  });

  it("searches by city, by zone name, and by offset", async () => {
    await mount();
    await click(trigger());

    await type("shanghai");
    expect(options().every((node) => node.textContent?.includes("Shanghai"))).toBe(true);

    await type("asia/shang");
    expect(options().length).toBeGreaterThan(0);

    // The offset is the one people know when they do not know the city name.
    await type("UTC+08:00");
    expect(options().length).toBeGreaterThan(0);
    expect(options()[0].textContent).toContain("UTC+08:00");
  });

  it("says so when a search matches nothing", async () => {
    await mount();
    await click(trigger());
    await type("zzzz not a place");
    expect(options()).toHaveLength(0);
    expect(doc().querySelector(".tz-empty")?.textContent).toContain("No matching timezones");
  });

  it("walks the list with the arrows and chooses with enter", async () => {
    await mount();
    await click(trigger());
    await type("shanghai");
    await press("ArrowDown");
    await press("Enter");

    expect(timeZone()).toBe("Asia/Shanghai");
    // Choosing closes it, and the trigger now says what was chosen.
    expect(doc().querySelector(".tz-panel")).toBeNull();
    expect(trigger().textContent).toContain("Shanghai");
    expect(trigger().textContent).not.toContain("System timezone");
  });

  it("closes on escape without changing anything", async () => {
    await mount();
    setTimezone("Asia/Tokyo");
    await settle();
    await click(trigger());
    await press("Escape");

    expect(doc().querySelector(".tz-panel")).toBeNull();
    expect(timeZone()).toBe("Asia/Tokyo");
    expect(doc().activeElement).toBe(trigger());
  });

  it("marks the chosen zone in the list", async () => {
    await mount();
    setTimezone("Asia/Tokyo");
    await settle();
    await click(trigger());
    await type("tokyo");

    const selected = options().filter((node) => node.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0].textContent).toContain("Asia/Tokyo");
  });
});
