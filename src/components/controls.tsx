import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, IconName } from "./icons";
import { Spinner } from "./ui";
import { useToast } from "./toast";

/**
 * Put a value on the clipboard, by whichever route this browser allows.
 *
 * `navigator.clipboard` exists only on a secure origin, so over plain HTTP — which is
 * how this console is served on a LAN — it is simply not there, and the promise route
 * cannot work at all. The old `execCommand` is the fallback: a selection is made in an
 * off-screen textarea and copied from it. Reports whether it actually worked, because a
 * silent failure here is worse than none: the caller says "Copied" over a clipboard that
 * still holds something else, and what gets pasted is whatever was there before.
 */
async function writeClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return true; }
  } catch { /* fall through to the selection route */ }
  try {
    const box = document.createElement("textarea");
    box.value = value;
    // Off-screen rather than hidden: a display:none element cannot hold a selection.
    box.setAttribute("readonly", "");
    box.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0";
    document.body.appendChild(box);
    box.select();
    box.setSelectionRange(0, value.length);
    const done = document.execCommand("copy");
    box.remove();
    return done;
  } catch { return false; }
}

/**
 * Copy to the clipboard, and remember for a moment that it worked.
 *
 * Shared by every copy control: a button that gives nothing back leaves you pressing it
 * twice to be sure. `copy` resolves to whether the value reached the clipboard, so a
 * caller can say what actually happened rather than assuming.
 */
export function useCopy(): { copied: boolean; copy: (value: string) => Promise<boolean> } {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    copied,
    copy: async (value: string) => {
      const done = await writeClipboard(value);
      if (done) setCopied(true);
      return done;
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
    onClick={() => void copy(value).then((done) => toast(done
      ? "Copied"
      : "This browser will not let the page copy — select the text and press Ctrl/Cmd+C."))}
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
 *
 * Positioned `fixed` and measured after mounting, rather than absolutely inside the row
 * it belongs to. Most of these live in a `.table-wrap`, and a container that scrolls in
 * one axis scrolls in both as far as CSS is concerned — so an absolutely positioned menu
 * hanging past the last row grew the table's scroll area instead of floating over it,
 * and opening one on the account lists made the page jump taller. Fixed also lets the
 * menu flip above the trigger when it is near the bottom of the window.
 */
export function OverflowMenu({ label = "More actions", children, align = "right" }: {
  label?: string; children: ReactNode; align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  // Where it lands: below the trigger by preference, above it when the window ends
  // first, and never past either edge.
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const anchor = trigger.current?.getBoundingClientRect();
    const size = menu.current?.getBoundingClientRect();
    if (!anchor || !size) return;
    const gap = 4;
    const below = anchor.bottom + gap;
    const top = below + size.height > window.innerHeight - gap
      ? Math.max(gap, anchor.top - size.height - gap)
      : below;
    const start = align === "right" ? anchor.right - size.width : anchor.left;
    setPlace({ top, left: Math.max(gap, Math.min(start, window.innerWidth - size.width - gap)) });
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
    items()[0]?.focus();
    // The menu is no longer inside the wrapper as far as the pointer is concerned, so
    // both have to count as "not away" — otherwise mousedown closes it before the click
    // it started ever reaches the item.
    const away = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
    };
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
    // A fixed menu does not travel with what it was opened from, so scrolling closes it
    // rather than leaving it stranded over the page.
    const scrolled = () => setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", scrolled);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", scrolled);
    };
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
    {open && <div
      ref={menu}
      className="menu"
      role="menu"
      style={place ? { top: place.top, left: place.left } : { top: 0, left: 0, visibility: "hidden" }}
      onClick={() => setOpen(false)}
    >{children}</div>}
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
