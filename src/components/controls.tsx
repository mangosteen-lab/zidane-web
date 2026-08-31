import { ReactNode, useEffect, useRef, useState } from "react";
import { Icon, IconName } from "./icons";
import { Spinner } from "./ui";
import { useToast } from "./toast";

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
 * The icon turns into a tick, a toast confirms it for anyone looking elsewhere, and a
 * live region announces it to a screen reader. The button's own width never changes:
 * feedback that resizes a control moves whatever sits beside it.
 */
export function CopyButton({ value, label, text, size = "sm" }: {
  value: string; label: string; text?: string; size?: "sm" | "md";
}) {
  const { copied, copy } = useCopy();
  const toast = useToast();
  return <button
    type="button"
    className={`btn-ghost${size === "sm" ? " btn-sm" : ""} copy-button${copied ? " copied" : ""}${text ? "" : " btn-icon"}`}
    onClick={() => void copy(value).then(() => toast("Copied"))}
    title={copied ? "Copied" : `Copy ${label}`}
    aria-label={`Copy ${label}`}
  >
    <Icon name={copied ? "check" : "copy"} />
    {text && <span>{copied ? "Copied" : text}</span>}
    <span className="sr-only" role="status">{copied ? `${label} copied` : ""}</span>
  </button>;
}

/** A technical identifier: monospace, truncated to its line, and copyable. */
export function CopyableId({ value, label, title }: { value: string; label: string; title?: string }) {
  return <span className="copy-id">
    <code className="mono ellipsis" title={title ?? value}>{value}</code>
    <CopyButton value={value} label={label} />
  </span>;
}

/**
 * An icon-only control.
 *
 * Always labelled: the tooltip and the accessible name come from the same string, so
 * one cannot be added without the other.
 */
export function IconButton({ icon, label, onClick, disabled, variant = "ghost", active, busy, className, title }: {
  icon: IconName; label: string; onClick: () => void; disabled?: boolean;
  variant?: "ghost" | "secondary"; active?: boolean;
  /** Work in flight: the glyph becomes a spinner and the control stops accepting clicks. */
  busy?: boolean;
  className?: string;
  /** A longer explanation than the label, when the label alone does not say enough. */
  title?: string;
}) {
  return <button
    type="button"
    className={`btn-${variant} btn-icon${active ? " active" : ""}${className ? ` ${className}` : ""}`}
    onClick={onClick}
    disabled={disabled || busy}
    title={title ?? label}
    aria-label={label}
  >{busy ? <Spinner label={label} /> : <Icon name={icon} />}</button>;
}

/**
 * The actions that should not sit in the row.
 *
 * Anything destructive lives behind this: a row of equal buttons makes the irreversible
 * one as easy to hit as the rest. It works from the keyboard the way a menu is expected
 * to — arrows move, Escape closes and returns focus, a click away dismisses it.
 */
export function OverflowMenu({ label = "More actions", children, align = "right" }: {
  label?: string; children: ReactNode; align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [...(box.current?.querySelectorAll<HTMLButtonElement>(".menu button:not([disabled])") ?? [])];
    items()[0]?.focus();
    const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); return; }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const nodes = items();
      if (!nodes.length) return;
      event.preventDefault();
      const at = nodes.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      nodes[(at + step + nodes.length) % nodes.length].focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]);

  return <div className="menu-wrap" ref={box}>
    <button
      type="button"
      ref={trigger}
      className={`btn-ghost btn-icon${open ? " active" : ""}`}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={label}
      title={label}
      onClick={() => setOpen(!open)}
    ><Icon name="more" /></button>
    {open && <div className={`menu menu-${align}`} role="menu" onClick={() => setOpen(false)}>{children}</div>}
  </div>;
}

/** One line in an overflow menu, with its glyph so the list scans as fast as a toolbar. */
export function MenuItem({ icon, children, onClick, danger, disabled }: {
  icon?: IconName; children: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean;
}) {
  return <button
    type="button"
    role="menuitem"
    className={`menu-item${danger ? " danger" : ""}`}
    onClick={onClick}
    disabled={disabled}
  >{icon && <Icon name={icon} />}<span>{children}</span></button>;
}
