import { ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

/**
 * Copy to the clipboard, and remember for a moment that it worked.
 *
 * Shared by every copy control: a button that gives nothing back leaves you pressing it
 * twice to be sure. A refused clipboard is not worth an error banner — the value is on
 * screen anyway — so it simply does not report success.
 */
export function useCopy(): { copied: boolean; copy: (value: string) => Promise<void> } {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    copied,
    copy: async (value: string) => {
      try { await navigator.clipboard.writeText(value); setCopied(true); } catch { /* ignore */ }
    },
  };
}

/**
 * Copy a value, and say so.
 *
 * A copy control that gives nothing back leaves you pressing it twice to be sure, so the
 * icon turns into a tick and a flag announces the result to a screen reader. The flag is
 * positioned out of flow: feedback that resizes the button moves whatever sits beside it.
 */
export function CopyButton({ value, label, text }: { value: string; label: string; text?: string }) {
  const { copied, copy } = useCopy();
  return <span className="copy-wrap">
    <button
      type="button"
      className={`sm copy-button${copied ? " copied" : ""}${text ? "" : " icon-only"}`}
      onClick={() => void copy(value)}
      title={copied ? "Copied" : `Copy ${label}`}
      aria-label={`Copy ${label}`}
    >
      <Icon name={copied ? "check" : "copy"} />
      {text && <span>{copied ? "Copied" : text}</span>}
    </button>
    {copied && !text && <span className="copy-flag" role="status">Copied</span>}
    <span className="sr-only" role="status">{copied ? `${label} copied` : ""}</span>
  </span>;
}

/**
 * The actions that should not sit in the row.
 *
 * Anything destructive lives behind this: a row of equal buttons makes the irreversible
 * one as easy to hit as the rest. Escape and a click away both close it, and opening it
 * moves focus inside so the menu can be worked from the keyboard.
 */
export function OverflowMenu({ label = "More actions", children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLButtonElement>(".menu button")?.focus();
    const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div className="menu-wrap" ref={box}>
    <button
      type="button"
      className="sm icon-only"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={label}
      title={label}
      onClick={() => setOpen(!open)}
    ><Icon name="more" /></button>
    {open && <div className="menu" role="menu" onClick={() => setOpen(false)}>{children}</div>}
  </div>;
}
