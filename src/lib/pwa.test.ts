import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker, SERVICE_WORKER_URL } from "./pwa";

/** A container shaped like the browser's, with only what registration touches. */
function container(options: {
  controller?: boolean;
  waiting?: boolean;
  fails?: boolean;
} = {}) {
  const listeners: Record<string, (() => void)[]> = {};
  const registration = {
    waiting: options.waiting ? ({ postMessage: vi.fn() } as unknown as ServiceWorker) : null,
    installing: null,
    addEventListener: (event: string, handler: () => void) => {
      (listeners[event] ??= []).push(handler);
    },
  };
  const register = vi.fn(async () =>
    options.fails ? Promise.reject(new Error("no worker here")) : registration);
  return {
    container: {
      controller: options.controller ? {} : null,
      register,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as ServiceWorkerContainer,
    register,
    fire: (event: string) => listeners[event]?.forEach((handler) => handler()),
  };
}

describe("registering the service worker", () => {
  it("does nothing without a worker to register or a secure context to do it in", async () => {
    expect(await registerServiceWorker(undefined, true, vi.fn())).toBeNull();
    const plain = container();
    // Plain HTTP: the browser would refuse, so the console does not ask.
    expect(await registerServiceWorker(plain.container, false, vi.fn())).toBeNull();
    expect(plain.register).not.toHaveBeenCalled();
  });

  it("registers from the site root, where a worker's scope can cover the app", async () => {
    const browser = container();
    expect(await registerServiceWorker(browser.container, true, vi.fn())).not.toBeNull();
    expect(browser.register).toHaveBeenCalledWith(SERVICE_WORKER_URL);
  });

  it("announces a worker that is waiting to replace the one in charge", async () => {
    const waiting = vi.fn();
    const browser = container({ waiting: true, controller: true });
    await registerServiceWorker(browser.container, true, waiting);
    expect(waiting).toHaveBeenCalledTimes(1);
  });

  it("says nothing about a first install, which replaces nothing", async () => {
    const waiting = vi.fn();
    // Installed and waiting, but no worker is controlling the page yet: what it would
    // serve is what the page is already running, so there is nothing to reload for.
    const browser = container({ waiting: true, controller: false });
    await registerServiceWorker(browser.container, true, waiting);
    expect(waiting).not.toHaveBeenCalled();
  });

  it("stays quiet when registration fails — the console works without one", async () => {
    const browser = container({ fails: true });
    await expect(registerServiceWorker(browser.container, true, vi.fn())).resolves.toBeNull();
  });
});
