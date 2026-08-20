// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("authenticated API client", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("shares one refresh across concurrent 401 responses and replays both requests", async () => {
    localStorage.setItem("zidane.access", "expired-access");
    localStorage.setItem("zidane.refresh", "single-use-refresh");
    let refreshes = 0;
    let resourceCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) {
        refreshes += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return json({ access_token: "new-access", refresh_token: "new-refresh" });
      }
      resourceCalls += 1;
      return resourceCalls <= 2 ? json({ detail: "expired" }, 401) : json({ ok: true });
    }));
    const { api } = await import("./api");
    const [first, second] = await Promise.all([
      api.get<{ok: boolean}>("/first"),
      api.get<{ok: boolean}>("/second"),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(refreshes).toBe(1);
    expect(localStorage.getItem("zidane.refresh")).toBe("new-refresh");
  });

  it("renders FastAPI field validation details as a useful error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({
      detail: [{ loc: ["body", "password"], msg: "String should have at least 10 characters" }],
    }, 422)));
    const { login } = await import("./api");
    await expect(login("user@example.test", "short")).rejects.toThrow(
      "password: String should have at least 10 characters",
    );
  });
});
