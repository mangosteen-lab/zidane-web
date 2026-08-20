/**
 * Backend client.
 *
 * The access token is short-lived; a 401 triggers exactly one refresh attempt and the
 * original request is replayed. Concurrent 401s share a single in-flight refresh, or a
 * page with six panels would burn six refresh tokens on load.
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

export function setTokens(tokens: Partial<Tokens>) {
  if (tokens.access_token !== undefined) {
    accessToken = tokens.access_token;
    localStorage.setItem("zidane.access", accessToken);
  }
  if (tokens.refresh_token !== undefined) {
    refreshToken = tokens.refresh_token;
    localStorage.setItem("zidane.refresh", refreshToken);
  }
}

export function clearTokens() {
  accessToken = "";
  refreshToken = "";
  localStorage.removeItem("zidane.access");
  localStorage.removeItem("zidane.refresh");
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
  init: RequestInit = {},
): Promise<T> {
  const url = path.startsWith("/api") ? path : BASE + path;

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
  del: <T,>(path: string) => request<T>(path, { method: "DELETE" }),
};

export async function download(path: string, filename: string): Promise<void> {
  const url = path.startsWith("/api") ? path : BASE + path;
  const send = () => fetch(url, { headers: authHeaders() });
  let response = await send();
  if (response.status === 401 && refreshToken && await refreshOnce()) response = await send();
  if (!response.ok) throw await parseError(response);
  const href = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = href; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1_000);
}

/** POST that yields a file rather than JSON, for archives built on demand. */
export async function downloadPost(path: string, body: unknown, filename: string): Promise<void> {
  const send = () => fetch(BASE + path, {
    method: "POST",
    headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let response = await send();
  if (response.status === 401 && refreshToken && await refreshOnce()) response = await send();
  if (!response.ok) throw await parseError(response);
  const href = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = href; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1_000);
}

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

/** Create a user account and sign in with its email address. */
export async function signup(email: string, password: string) {
  const response = await fetch(`${BASE}/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await parseError(response);
  const data = await response.json();
  setTokens(data);
  return data.user;
}

export async function logout() {
  try {
    await api.post("/auth/logout");
  } catch {
    /* logging out locally matters more than the round trip succeeding */
  }
  clearTokens();
}
