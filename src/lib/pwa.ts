/**
 * Installing the console, and keeping an installed one current.
 *
 * Two small things the browser will only do if it is asked. A service worker makes the
 * console installable — a home-screen launch on a phone, its own window on a desktop —
 * and `beforeinstallprompt` is the browser offering to run that install, which it will
 * only let the page do inside a gesture. Everything here degrades to nothing: no worker
 * support, no HTTPS, a browser that never offers an install, and the console is exactly
 * what it was before.
 *
 * What the worker itself does is in `public/sw.js`, and the short version is: it caches
 * the shell and never the API.
 */

import { useCallback, useEffect, useState } from "react";

/** Served from the root, because a worker's scope cannot rise above its own path. */
export const SERVICE_WORKER_URL = "/sw.js";

/**
 * The event Chromium fires instead of installing by itself.
 *
 * Not in the DOM library — it is not in a specification every engine implements — so
 * the shape the console depends on is named here rather than cast away at the use.
 */
export type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * Register the worker, and say when a newer one is waiting to take over.
 *
 * `onWaiting` is called for a worker that is installed and holding, which is the only
 * moment worth telling somebody about: the page they are looking at is running the old
 * code and a reload would run the new. A first install is not one of those moments —
 * nothing is being replaced — so it passes silently.
 *
 * Takes its container rather than reaching for `navigator`, so the decision not to
 * register is testable without a browser.
 */
export async function registerServiceWorker(
  container: ServiceWorkerContainer | undefined,
  secure: boolean,
  onWaiting: (worker: ServiceWorker) => void,
): Promise<ServiceWorkerRegistration | null> {
  // A worker needs a secure context, and the dev server has no built worker to serve.
  if (!container || !secure) return null;
  try {
    const registration = await container.register(SERVICE_WORKER_URL);
    const announce = () => {
      // Only ever a *replacement*: with no controller this is the first install, and
      // the page is already running what the worker would serve.
      if (registration.waiting && container.controller) onWaiting(registration.waiting);
    };
    announce();
    registration.addEventListener("updatefound", () => {
      const next = registration.installing;
      next?.addEventListener("statechange", () => {
        if (next.state === "installed") announce();
      });
    });
    return registration;
  } catch {
    // A worker that will not register is not a reason to show anybody an error: the
    // console works without one, which is the whole point of it being an enhancement.
    return null;
  }
}

/**
 * Whether an update is waiting, and whether this browser will offer to install.
 *
 * The update is applied by asking the waiting worker to take over and reloading when it
 * does — on `controllerchange` rather than on a timer, so the reload lands on the new
 * code rather than racing it.
 */
export function usePwa(): {
  updateReady: boolean;
  applyUpdate: () => void;
  installable: boolean;
  install: () => Promise<void>;
} {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [offer, setOffer] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const container = typeof navigator === "undefined" ? undefined : navigator.serviceWorker;
    let live = true;
    // Built assets only: `vite dev` serves no worker, and registering one there would
    // cache a shell the dev server is about to replace.
    if (import.meta.env.PROD) {
      void registerServiceWorker(container, window.isSecureContext, (worker) => {
        if (live) setWaiting(worker);
      });
    }
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const offered = (event: Event) => {
      // Keep the event: it is the only handle on the browser's own install flow, and it
      // is offered once, long before anybody clicks anything.
      event.preventDefault();
      setOffer(event as InstallPromptEvent);
    };
    const installed = () => setOffer(null);
    window.addEventListener("beforeinstallprompt", offered);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", offered);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    if (!waiting) return;
    const reload = () => window.location.reload();
    navigator.serviceWorker?.addEventListener("controllerchange", reload, { once: true });
    waiting.postMessage("skip-waiting");
  }, [waiting]);

  const install = useCallback(async () => {
    if (!offer) return;
    await offer.prompt();
    await offer.userChoice;
    // Spent either way: the browser will not replay a prompt that has been shown.
    setOffer(null);
  }, [offer]);

  return { updateReady: Boolean(waiting), applyUpdate, installable: Boolean(offer), install };
}
