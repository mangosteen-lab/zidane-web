import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 17000,
    // Dev server proxies to the backend so the browser sees one origin and SSE works
    // without CORS preflight games.
    proxy: {
      "/api": { target: "http://127.0.0.1:17001", changeOrigin: true },
      "/metrics": { target: "http://127.0.0.1:17001", changeOrigin: true },
    },
  },
  preview: { port: 17000 },
  build: { outDir: "dist", sourcemap: true },
});
