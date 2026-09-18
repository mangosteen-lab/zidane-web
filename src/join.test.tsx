// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lib/api";
import { App } from "./main";

let authenticated = true;
vi.mock("./lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  download: vi.fn(),
  blobUrl: vi.fn(async () => "blob:icon"),
  isAuthenticated: () => authenticated,
  login: vi.fn(), logout: vi.fn(), signup: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

/**
 * An invite link is a hash route, so it has to survive the sign-in that usually comes
 * first: the person it was sent to has no account yet, and lands on the login form with
 * the invite still in the address bar.
 */
describe("an invite link", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    authenticated = true;
    location.hash = "#join/abc-_09";
    window.matchMedia = ((query: string) => ({
      media: query, matches: false, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/invites/abc-_09") return { org: { org_id: "o1", name: "Mangosteen", created: 1 } };
      if (path === "/org") return { org: null, membership: null };
      if (path === "/users/me") return { user_id: "u2", email: "bob@example.test", display_name: "Bob", created: 1 };
      throw new Error(`unexpected ${path}`);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); location.hash = ""; vi.clearAllMocks(); });

  async function mount() {
    await act(async () => { root.render(<App />); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
  }

  it("opens the organization it leads to", async () => {
    await mount();
    expect(host.textContent).toContain("You are invited to Mangosteen");
  });

  it("is still there after signing in first", async () => {
    authenticated = false;
    await mount();
    expect(host.textContent).toContain("Sign in");
    const inputs = [...host.querySelectorAll("input")];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(inputs[0], "bob@example.test");
      inputs[0].dispatchEvent(new Event("input", { bubbles: true }));
      setter.call(inputs[1], "a-long-enough-password");
      inputs[1].dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain("You are invited to Mangosteen");
  });
});
