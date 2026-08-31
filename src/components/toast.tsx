/**
 * Lightweight confirmations.
 *
 * "Skill created", "Copied", "Task paused" — acknowledgements, not records. They used
 * to be inline banners each page dismissed for itself, which pushed the content down
 * and stayed on screen long after they meant anything.
 *
 * Deliberately not a framework: a context, a list, and a timer. Anything a person has
 * to act on is still a banner or a dialog, because a toast can be missed.
 */

import { ReactNode, createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { Icon, IconName } from "./icons";
import { Tone } from "./ui";

type Toast = { id: number; message: ReactNode; tone: Tone };

/** No provider (a component test, say) means the acknowledgement is simply dropped. */
const ToastContext = createContext<(message: ReactNode, tone?: Tone) => void>(() => undefined);

export function useToast() {
  return useContext(ToastContext);
}

const ICON: Record<string, IconName> = { ok: "check", danger: "warn", warn: "warn", info: "info", neutral: "info", accent: "info" };
const LIFETIME = 4_000;
/** Older ones fall off rather than stacking into a wall. */
const MAX_VISIBLE = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);

  const push = useCallback((message: ReactNode, tone: Tone = "ok") => {
    const id = next.current++;
    setItems((current) => [...current, { id, message, tone }].slice(-MAX_VISIBLE));
    setTimeout(() => dismiss(id), LIFETIME);
  }, [dismiss]);

  const value = useMemo(() => push, [push]);
  return <ToastContext.Provider value={value}>
    {children}
    <div className="toast-host" role="status" aria-live="polite">
      {items.map((item) => <div className={`toast tone-${item.tone}`} key={item.id}>
        <Icon name={ICON[item.tone] ?? "info"} className="toast-icon" />
        <span className="toast-text">{item.message}</span>
        <button className="btn-ghost btn-icon toast-close" onClick={() => dismiss(item.id)} title="Dismiss" aria-label="Dismiss">
          <Icon name="cross" />
        </button>
      </div>)}
    </div>
  </ToastContext.Provider>;
}
