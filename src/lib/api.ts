/**
 * Backend client.
 *
 * Two things worth knowing:
 *  - The access token is short-lived; a 401 triggers exactly one refresh attempt and the
 *    original request is replayed. Concurrent 401s share a single in-flight refresh, or
 *    a page with six panels would burn six refresh tokens on load.
 *  - SSE endpoints are consumed with fetch + a ReadableStream reader rather than
 *    EventSource, because EventSource cannot send an Authorization header.
 */

const BASE = "/api/v1";

export type Tokens = { access_token: string; refresh_token: string };

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let accessToken = localStorage.getItem("zidane.access") ?? "";
let refreshToken = localStorage.getItem("zidane.refresh") ?? "";
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

export function onAuthChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  listeners.forEach((fn) => fn());
}

export function setTokens(tokens: Partial<Tokens>) {
  if (tokens.access_token !== undefined) {
    accessToken = tokens.access_token;
    localStorage.setItem("zidane.access", accessToken);
  }
  if (tokens.refresh_token !== undefined) {
    refreshToken = tokens.refresh_token;
    localStorage.setItem("zidane.refresh", refreshToken);
  }
  notify();
}

export function clearTokens() {
  accessToken = "";
  refreshToken = "";
  localStorage.removeItem("zidane.access");
  localStorage.removeItem("zidane.refresh");
  notify();
}

export function isAuthenticated(): boolean {
  return Boolean(accessToken);
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return accessToken ? { ...extra, Authorization: `Bearer ${accessToken}` } : extra;
}

async function refreshOnce(): Promise<boolean> {
  if (!refreshToken) return false;
  // Share one in-flight refresh: refresh tokens are single-use, so parallel attempts
  // would invalidate each other and log the user out.
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const response = await fetch(`${BASE}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
        if (!response.ok) {
          clearTokens();
          return false;
        }
        const data = await response.json();
        setTokens(data);
        return true;
      } catch {
        return false;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

/** One entry of a FastAPI validation error: `{loc: ["body", "email"], msg: "..."}`. */
function fieldError(item: any): string {
  const loc = Array.isArray(item?.loc)
    ? item.loc.filter((part: unknown) => !["body", "query", "path", "header"].includes(part as string))
    : [];
  const message = item?.msg ?? "invalid value";
  return loc.length ? `${loc.join(".")}: ${message}` : String(message);
}

async function parseError(response: Response): Promise<ApiError> {
  let code = "http.error";
  let message = `${response.status} ${response.statusText}`;
  let details: unknown;
  try {
    const body = await response.json();
    const error = body?.detail?.error ?? body?.error ?? body?.detail;
    if (Array.isArray(error)) {
      // FastAPI reports request-validation failures as a list under `detail`, which the
      // object branch below would skip — leaving the banner showing a bare
      // "422 Unprocessable Entity" that names neither the field nor the reason.
      code = "request.invalid";
      message = error.map(fieldError).join("; ") || message;
      details = error;
    } else if (error && typeof error === "object") {
      code = error.code ?? code;
      message = error.message ?? message;
      details = error;
    } else if (typeof error === "string") {
      message = error;
    }
  } catch {
    /* non-JSON body; keep the status line */
  }
  return new ApiError(response.status, code, message, details);
}

export async function request<T = unknown>(
  path: string,
  options: RequestInit & { raw?: boolean } = {},
): Promise<T> {
  const { raw, ...init } = options;
  const url = path.startsWith("/api") || path.startsWith("/metrics") ? path : BASE + path;

  const send = () =>
    fetch(url, {
      ...init,
      headers: authHeaders({
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...((init.headers as Record<string, string>) ?? {}),
      }),
    });

  let response = await send();
  if (response.status === 401 && refreshToken) {
    if (await refreshOnce()) response = await send();
  }
  if (!response.ok) throw await parseError(response);
  if (raw) return (await response.text()) as unknown as T;
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  get: <T,>(path: string) => request<T>(path),
  post: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  put: <T,>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  patch: <T,>(path: string, body: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  del: <T,>(path: string) => request<T>(path, { method: "DELETE" }),
  text: (path: string) => request<string>(path, { raw: true }),
};

export async function login(email: string, password: string) {
  const response = await fetch(`${BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await parseError(response);
  const data = await response.json();
  setTokens(data);
  return data.user;
}

/**
 * Create an account and sign it in.
 *
 * The backend gives each sign-up its own org, which is the isolation boundary for every
 * resource — a new account starts empty and never sees another account's fleet.
 */
export async function signup(email: string, password: string, displayName = "") {
  const response = await fetch(`${BASE}/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, display_name: displayName }),
  });
  if (!response.ok) throw await parseError(response);
  const data = await response.json();
  setTokens(data);
  return data.user;
}

/** Whether the server offers public sign-up; the login page hides the link if not. */
export async function signupAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${BASE}/auth/signup-available`);
    if (!response.ok) return false;
    return Boolean((await response.json()).enabled);
  } catch {
    return false;
  }
}

export async function logout() {
  try {
    await api.post("/auth/logout");
  } catch {
    /* logging out locally matters more than the round trip succeeding */
  }
  clearTokens();
}

/**
 * Consume a server-sent-event stream.
 *
 * Returns an abort function. `onEvent` receives each parsed `data:` payload; the promise
 * resolves when the stream ends.
 */
export function streamSSE(
  path: string,
  onEvent: (event: any) => void,
  onDone?: () => void,
): () => void {
  const controller = new AbortController();
  const url = path.startsWith("/api") ? path : BASE + path;

  (async () => {
    try {
      const response = await fetch(url, {
        headers: authHeaders({ Accept: "text/event-stream" }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        // SSE frames are separated by a blank line; a partial frame stays in the buffer.
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          for (const line of frame.split("\n")) {
            if (!line.startsWith("data:")) continue;
            try {
              onEvent(JSON.parse(line.slice(5).trim()));
            } catch {
              /* keepalive comment or partial frame */
            }
          }
        }
      }
    } catch {
      /* aborted or network drop; the caller re-subscribes if it still cares */
    } finally {
      onDone?.();
    }
  })();

  return () => controller.abort();
}
