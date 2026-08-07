import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Remote access.
 *
 * The dev and preview servers bind every interface, so the console is reachable from
 * another machine and not only from a browser running on the same box. Everything is
 * overridable by environment variable (also read from `.env` / `.env.local`):
 *
 *   ZIDANE_WEB_HOST           bind address                      (default 0.0.0.0)
 *   ZIDANE_WEB_PORT           listen port                       (default 17000)
 *   ZIDANE_WEB_ALLOWED_HOSTS  comma-separated Host allowlist,
 *                             or "*" for any                    (default *)
 *   ZIDANE_BACKEND_URL        proxy target for /api and /metrics
 *                                                               (default http://127.0.0.1:17001)
 *   ZIDANE_WEB_HMR_HOST       host the browser opens the HMR socket to
 *   ZIDANE_WEB_HMR_PORT       public port for that socket
 *   ZIDANE_WEB_HMR_PROTOCOL   ws | wss
 *
 * The last three matter only when a reverse proxy or tunnel sits in front of the dev
 * server: HMR is a WebSocket the browser dials itself, so when the public hostname,
 * port, or scheme differs from what Vite listens on, it has to be told.
 */
export default defineConfig(({ mode }) => {
  const env: Record<string, string | undefined> = {
    ...loadEnv(mode, process.cwd(), "ZIDANE_"),
    ...process.env,
  };

  const host = env.ZIDANE_WEB_HOST || "0.0.0.0";
  const port = Number(env.ZIDANE_WEB_PORT || 17000);
  const backend = env.ZIDANE_BACKEND_URL || "http://127.0.0.1:17001";

  // Vite rejects requests whose Host header it does not recognise (DNS-rebinding
  // protection), which blocks every access by hostname rather than by IP. An ops console
  // on an internal network is normally reached by name, so the default is to allow any
  // host; set ZIDANE_WEB_ALLOWED_HOSTS to pin it down when the server is more exposed.
  const allowed = (env.ZIDANE_WEB_ALLOWED_HOSTS || "*").trim();
  const allowedHosts: true | string[] =
    allowed === "*" ? true : allowed.split(",").map((h) => h.trim()).filter(Boolean);

  const hmrHost = env.ZIDANE_WEB_HMR_HOST;
  const hmrPort = env.ZIDANE_WEB_HMR_PORT;
  const hmrProtocol = env.ZIDANE_WEB_HMR_PROTOCOL;
  const hmr =
    hmrHost || hmrPort || hmrProtocol
      ? {
          ...(hmrHost ? { host: hmrHost } : {}),
          ...(hmrPort ? { clientPort: Number(hmrPort) } : {}),
          ...(hmrProtocol ? { protocol: hmrProtocol } : {}),
        }
      : undefined;

  // Both servers proxy to the backend so the browser sees one origin: SSE works without
  // CORS preflight games, and a remote browser never needs a route to the backend port.
  const proxy = {
    "/api": { target: backend, changeOrigin: true, ws: true },
    "/metrics": { target: backend, changeOrigin: true },
  };

  return {
    plugins: [react()],
    // info | warn | error | silent. `make dev` tees this to logs/web.log.
    logLevel: (env.ZIDANE_WEB_LOG_LEVEL || "info") as "info" | "warn" | "error" | "silent",
    server: { host, port, strictPort: true, allowedHosts, proxy, ...(hmr ? { hmr } : {}) },
    // `vite preview` serves the production build; it needs the same proxy, or the built
    // app has no API to talk to.
    preview: { host, port, strictPort: true, allowedHosts, proxy },
    build: { outDir: "dist", sourcemap: true },
  };
});
