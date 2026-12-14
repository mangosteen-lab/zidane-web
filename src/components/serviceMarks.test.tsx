// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SERVICE_MARKS, ServiceMark, hasServiceMark } from "./serviceMarks";

describe("service marks", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  const render = (node: React.ReactNode) => act(() => { root.render(node); });

  it("knows the services that have a mark, and admits the ones that do not", () => {
    expect(hasServiceMark("github")).toBe(true);
    expect(hasServiceMark("jira")).toBe(true);
    expect(hasServiceMark("confluence")).toBe(true);
    expect(hasServiceMark("gitlab")).toBe(true);
    expect(hasServiceMark("jenkins")).toBe(true);
    expect(hasServiceMark("http-bearer")).toBe(false);
    expect(hasServiceMark("")).toBe(false);
  });

  it("draws a real path, not a placeholder", () => {
    render(<ServiceMark template="github" />);
    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    // currentColor, so the brand token on the parent decides the colour and the mark
    // stays visible on a dark surface.
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.querySelector("path")!.getAttribute("d")!.length).toBeGreaterThan(300);
  });

  it("renders nothing rather than an empty box for a service with no mark", () => {
    render(<ServiceMark template="http-bearer" />);
    expect(host.querySelector("svg")).toBeNull();
  });

  it("is hidden from screen readers — the connector's name is always beside it", () => {
    render(<ServiceMark template="jira" />);
    expect(host.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("carries only complete single-path marks", () => {
    for (const [name, path] of Object.entries(SERVICE_MARKS)) {
      // Either case: a relative moveto is as valid a start as an absolute one, and
      // GitLab's official mark happens to use it.
      expect(/^[Mm]/.test(path), `${name} starts with a move`).toBe(true);
      expect(path).not.toContain('"');
      expect(/[Zz]$|\d$/.test(path.trim()), `${name} ends closed`).toBe(true);
    }
  });
});
