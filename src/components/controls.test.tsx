// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyButton } from "./controls";
import { ToastProvider } from "./toast";

/**
 * The console is served over plain HTTP on a LAN, where `navigator.clipboard` does not
 * exist at all — so the only route that works there is the selection one, and a button
 * that quietly did nothing while claiming to have copied sent people links they had
 * never actually copied.
 */
describe("CopyButton", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    vi.restoreAllMocks();
  });

  async function press() {
    await act(async () => { root.render(<ToastProvider><CopyButton value="http://box:17000/#join/abc" label="invite link" text="Copy link" /></ToastProvider>); });
    await act(async () => { host.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
  }

  it("falls back to a selection where there is no clipboard API", async () => {
    const copied: string[] = [];
    // What a copy would take: the value of the box holding the selection, mid-call.
    document.execCommand = vi.fn(() => {
      copied.push(document.querySelector("textarea")!.value);
      return true;
    });
    await press();
    expect(copied).toEqual(["http://box:17000/#join/abc"]);
    expect(host.textContent).toContain("Copied");
    // The off-screen textarea is not left behind in the page.
    expect(document.querySelectorAll("textarea").length).toBe(0);
  });

  it("says so rather than claiming a copy that did not happen", async () => {
    document.execCommand = vi.fn(() => false);
    await press();
    expect(document.body.textContent).toContain("select the text and press Ctrl/Cmd+C");
    expect(host.textContent).not.toContain("Copied");
  });
});
