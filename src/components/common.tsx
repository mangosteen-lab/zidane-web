import { useEffect, useState, type ReactNode } from "react";
import { ApiError } from "../lib/api";

export function Badge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{status}</span>;
}

export function Dot({ status }: { status: string }) {
  return <span className={`dot ${status}`} title={status} />;
}

export function Labels({ labels }: { labels: Record<string, string> }) {
  const entries = Object.entries(labels ?? {});
  if (!entries.length) return <span className="muted small">—</span>;
  return (
    <>
      {entries.map(([key, value]) => (
        <span className="chip" key={key}>
          {key}={value}
        </span>
      ))}
    </>
  );
}

/** Capacity as a meter — the number alone hides how close to saturated an agent is. */
export function Capacity({ used, total }: { used: number; total: number }) {
  const ratio = total ? used / total : 0;
  const level = ratio >= 1 ? "full" : ratio >= 0.75 ? "hot" : "";
  return (
    <div className="row" style={{ gap: 8 }}>
      <div className={`meter ${level}`} style={{ width: 64 }}>
        <div style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </div>
      <span className="small muted">
        {used}/{total}
      </span>
    </div>
  );
}

export function Since({ at }: { at: number }) {
  const [, force] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => force((n) => n + 1), 15_000);
    return () => clearInterval(timer);
  }, []);
  if (!at) return <span className="muted">—</span>;
  return <span title={new Date(at * 1000).toLocaleString()}>{relative(at)}</span>;
}

export function relative(at: number): string {
  if (!at) return "—";
  const seconds = Math.max(0, Date.now() / 1000 - at);
  if (seconds < 60) return `${Math.floor(seconds)}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function duration(from: number, to: number): string {
  if (!from) return "—";
  const seconds = Math.max(0, (to || Date.now() / 1000) - from);
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${Math.floor(seconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function Banner({ kind, children }: { kind: "error" | "warn" | "ok"; children: ReactNode }) {
  return <div className={`banner ${kind}`}>{children}</div>;
}

export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const message =
    error instanceof ApiError
      ? `${error.message}${error.code ? ` (${error.code})` : ""}`
      : String((error as Error)?.message ?? error);
  return <Banner kind="error">{message}</Banner>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Loading() {
  return <div className="empty">Loading…</div>;
}

/** Fetch-on-mount with reload, used by every list page. */
export function useLoad<T>(
  loader: () => Promise<T>,
  deps: unknown[] = [],
): { data: T | null; error: unknown; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loader()
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setError(null);
        }
      })
      .catch((exc) => !cancelled && setError(exc))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  return { data, error, loading, reload: () => setNonce((n) => n + 1) };
}

/** Poll while a predicate holds — used for lists that change without an SSE stream. */
export function usePoll(fn: () => void, ms: number, active = true) {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(fn, ms);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, active]);
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)",
        display: "grid", placeItems: "center", zIndex: 50, padding: 20,
      }}
    >
      <div
        className="card"
        onClick={(event) => event.stopPropagation()}
        style={{ width: "min(640px, 100%)", maxHeight: "85vh", overflow: "auto", margin: 0 }}
      >
        <div className="spread" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="sm" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
