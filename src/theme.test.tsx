// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { THEME_KEY, ThemeToggle, readTheme, useTheme } from "./components/theme";

function Harness() {
  const [theme, setTheme] = useTheme();
  return <ThemeToggle theme={theme} onChange={setTheme} />;
}

describe("theme", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.documentElement.className = "";
    localStorage.clear();
  });

  const mount = async () => { await act(async () => { root.render(<Harness />); }); };
  const choose = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((node) => node.getAttribute("aria-label") === label);
    await act(async () => { button!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  };
  const classes = () => [...document.documentElement.classList];

  it("follows the machine until it is told otherwise", async () => {
    await mount();
    // `system` is the absence of both classes: that is what lets the media query decide.
    expect(readTheme()).toBe("system");
    expect(classes()).toEqual([]);
    expect(host.querySelector('button[aria-checked="true"]')!.getAttribute("aria-label")).toBe("System theme");
  });

  it("overrides the machine in both directions, and remembers which", async () => {
    await mount();
    await choose("Dark theme");
    expect(classes()).toEqual(["dark"]);
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");

    // Light is not "no override": on a dark machine it has to win, which is the class.
    await choose("Light theme");
    expect(classes()).toEqual(["light"]);
    expect(localStorage.getItem(THEME_KEY)).toBe("light");

    await choose("System theme");
    expect(classes()).toEqual([]);
    expect(localStorage.getItem(THEME_KEY)).toBe("system");
  });

  it("applies what was stored on the last visit, and ignores anything else", async () => {
    localStorage.setItem(THEME_KEY, "dark");
    expect(readTheme()).toBe("dark");
    await mount();
    expect(classes()).toEqual(["dark"]);

    localStorage.setItem(THEME_KEY, "solarized");
    expect(readTheme()).toBe("system");
  });
});
