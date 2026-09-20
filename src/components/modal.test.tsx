// @vitest-environment jsdom
import { useState } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Modal } from "./ui";

/**
 * A dialog steals focus once, when it opens.
 *
 * Almost every caller passes an inline `onClose={() => setOpen(false)}`, which is a new
 * function on each render. With `onClose` in the focus effect's dependencies that made
 * the effect re-run on every keystroke typed inside the dialog, re-focusing its first
 * control — so a long body scrolled back to the top between one letter and the next,
 * and the caret left the field being typed into.
 */
describe("Modal focus", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  /** A dialog shaped like the Git one: a field above, and the field being typed into. */
  function Dialog() {
    const [first, setFirst] = useState("");
    const [branch, setBranch] = useState("");
    return <Modal title="Git integration" onClose={() => setFirst("")}>
      <input aria-label="url" value={first} onChange={(event) => setFirst(event.target.value)} />
      <input aria-label="branch" value={branch} onChange={(event) => setBranch(event.target.value)} />
    </Modal>;
  }

  const input = (label: string) =>
    host.ownerDocument.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const type = async (node: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("focuses the first control when it opens", async () => {
    await act(async () => { root.render(<Dialog />); });
    expect(document.activeElement).toBe(input("url"));
  });

  it("leaves the caret where it is while a later field is typed into", async () => {
    await act(async () => { root.render(<Dialog />); });

    const branch = input("branch");
    branch.focus();
    for (const value of ["d", "de", "dev"]) {
      await type(input("branch"), value);
      // The regression: focus jumping back to the first control mid-word, which in a
      // scrolling dialog takes the whole body back to the top with it.
      expect(document.activeElement).toBe(input("branch"));
    }
    expect(input("branch").value).toBe("dev");
  });
});
