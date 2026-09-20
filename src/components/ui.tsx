/**
 * The shared vocabulary every page is built from.
 *
 * Before this existed each page grew its own header, its own card heading, its own
 * badge and its own way of asking "are you sure" — so the same idea looked different
 * depending on which screen you happened to be on. Everything here is deliberately
 * small and unopinionated about data: a page composes these, and a change to how the
 * product looks is a change in one place rather than nine.
 *
 * The rules the whole system follows:
 *   - one primary action per surface, everything else secondary or ghost;
 *   - destructive actions live behind an overflow menu and always confirm;
 *   - status is a dot *and* a word, never a colour on its own;
 *   - an icon-only control always carries a `title` and an `aria-label`, which is the
 *     tooltip mechanism used throughout — a CSS tooltip would be clipped by the
 *     scrolling panes this app is full of.
 */

import {
  Children, ReactElement, ReactNode, cloneElement, isValidElement, useEffect, useId, useRef, useState,
} from "react";
import { Icon, IconName } from "./icons";
import { avatarTone, initials } from "../lib/chatFormat";

/* ------------------------------------------------------------------ tone */

/** The semantic tones. Colour never carries meaning alone; each pairs with a word. */
export type Tone = "neutral" | "ok" | "info" | "warn" | "danger" | "accent";

/* ---------------------------------------------------------------- errors */

/**
 * What to put in front of a person when something failed.
 *
 * The control plane already answers with a written sentence, so an `ApiError` is shown
 * as-is. Anything else — a dropped connection, a bug — is not something a user can act
 * on, so it becomes one plain line instead of a stack trace.
 *
 * An `ApiError` is recognised by its shape rather than by importing the class: this
 * module is the design system, and nothing in it should drag the API client — and the
 * `localStorage` it reads on import — into a component that only wanted a button.
 */
export function errorMessage(value: unknown, fallback = "Something went wrong. Try again."): string {
  if (!value) return "";
  if (value instanceof globalThis.Error) {
    if ("status" in value && "code" in value) return value.message;
    return /fetch|network|load failed/i.test(value.message) ? "Unable to reach the server." : value.message;
  }
  return typeof value === "string" && value ? value : fallback;
}

/* ------------------------------------------------------------ page header */

/**
 * One page header, everywhere.
 *
 * Title, a sentence saying what the page is for, and the page's own actions on the
 * right. `back` renders the return link above the title, which is how every editor
 * gets out of itself.
 */
export function PageHeader({ title, description, actions, back, meta }: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { label: string; onClick: () => void };
  /** Badges or identifiers that belong beside the title rather than in the sentence. */
  meta?: ReactNode;
}) {
  return <header className="page-header">
    <div className="page-header-main">
      {back && <button className="btn-ghost btn-sm page-back" onClick={back.onClick}>
        <Icon name="back" /> {back.label}
      </button>}
      <div className="page-title-row">
        <h1>{title}</h1>
        {meta}
      </div>
      {description && <p className="page-description">{description}</p>}
    </div>
    {actions && <div className="page-actions">{actions}</div>}
  </header>;
}

/** The strip of filters and search that sits under a header or above a table. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`toolbar${className ? ` ${className}` : ""}`}>{children}</div>;
}

/* ------------------------------------------------------------------ card */

export function Card({ children, className, as: Tag = "section" }: {
  children: ReactNode; className?: string; as?: "section" | "div" | "article" | "aside";
}) {
  return <Tag className={`card${className ? ` ${className}` : ""}`}>{children}</Tag>;
}

/** A card's or a section's own heading: what it is, why, and its one action. */
export function SectionHeader({ title, description, actions, level = 2 }: {
  title: ReactNode; description?: ReactNode; actions?: ReactNode; level?: 2 | 3;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return <div className="section-header">
    <div className="section-header-text">
      <Heading>{title}</Heading>
      {description && <p className="section-description">{description}</p>}
    </div>
    {actions && <div className="section-actions">{actions}</div>}
  </div>;
}

/* ----------------------------------------------------------------- forms */

/**
 * A labelled control.
 *
 * Label above, help under, error replacing the help when there is one — the same shape
 * for every input in the app, so a form never has to invent its own spacing.
 *
 * When the field holds a single control it is bound to the label and to its help text,
 * so clicking the label focuses it and a screen reader reads the explanation with it.
 * A field holding several controls (a date range, a picker) keeps its own labels, and
 * this only draws the heading — a `<label>` cannot own two inputs anyway.
 */
export function Field({ label, help, error, hint, children, className, wide }: {
  label: ReactNode; help?: ReactNode; error?: ReactNode; hint?: string;
  children: ReactNode; className?: string; wide?: boolean;
}) {
  const base = useId();
  const single = Children.count(children) === 1 && isValidElement(children) ? children as ReactElement<Record<string, unknown>> : null;
  const bindable = single && typeof single.type === "string" && ["input", "select", "textarea"].includes(single.type);
  const controlId = bindable ? (single.props.id as string | undefined) ?? `${base}-control` : undefined;
  const noteId = error || help ? `${base}-note` : undefined;
  const control = bindable
    ? cloneElement(single, {
      id: controlId,
      ...(noteId ? { "aria-describedby": [single.props["aria-describedby"], noteId].filter(Boolean).join(" ") } : {}),
      ...(error ? { "aria-invalid": true } : {}),
    })
    : children;
  return <div className={`field${wide ? " field-wide" : ""}${className ? ` ${className}` : ""}`}>
    <label className="field-label" htmlFor={controlId}>
      {label}
      {hint && <span className="field-hint" title={hint} aria-label={hint}>?</span>}
    </label>
    {control}
    {error ? <p className="field-error" id={noteId}>{error}</p>
      : help ? <p className="field-help" id={noteId}>{help}</p> : null}
  </div>;
}

/** A checkbox with its label on the same line, where a stacked one would read oddly. */
export function CheckField({ label, checked, onChange, disabled }: {
  label: ReactNode; checked: boolean; onChange: (next: boolean) => void; disabled?: boolean;
}) {
  return <label className="check-field">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    <span>{label}</span>
  </label>;
}

/**
 * The search box, identical on every page that has one.
 *
 * `/` focuses it, the way it does in every list of this size; Escape clears it.
 */
export function SearchField({ value, onChange, placeholder, label, shortcut = true, inputRef }: {
  value: string; onChange: (next: string) => void; placeholder: string; label?: string;
  shortcut?: boolean; inputRef?: React.MutableRefObject<HTMLInputElement | null>;
}) {
  const own = useRef<HTMLInputElement | null>(null);
  const box = inputRef ?? own;
  useEffect(() => {
    if (!shortcut) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      event.preventDefault();
      box.current?.focus();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [shortcut, box]);
  return <label className="search-field">
    <Icon name="search" className="search-icon" />
    <input
      ref={box}
      value={value}
      placeholder={placeholder}
      aria-label={label ?? placeholder}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => { if (event.key === "Escape") onChange(""); }}
    />
    {shortcut && <kbd title="Press / to search">/</kbd>}
  </label>;
}

/** A labelled select that sits inline in a toolbar rather than stacked in a form. */
export function FilterSelect({ label, value, onChange, children }: {
  label: string; value: string; onChange: (next: string) => void; children: ReactNode;
}) {
  return <label className="filter-field">
    <span>{label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </label>;
}

/* ---------------------------------------------------------------- status */

/** A compact tinted label. Sentence case — a table of shouting pills reads as noise. */
export function Badge({ tone = "neutral", children, title, className }: {
  tone?: Tone; children: ReactNode; title?: string; className?: string;
}) {
  return <span className={`badge tone-${tone}${className ? ` ${className}` : ""}`} title={title}>{children}</span>;
}

/** Presence and lifecycle, as a dot and a word — never as a colour on its own. */
export function StatusBadge({ tone, label, title, pulse, className }: {
  tone: Tone; label: ReactNode; title?: string; pulse?: boolean;
  /** For a state that has to carry further than the rest — see `.status-working`. */
  className?: string;
}) {
  return <span className={`badge status-badge tone-${tone}${className ? ` ${className}` : ""}`} title={title}>
    <span className={`dot tone-${tone}${pulse ? " pulsing" : ""}`} aria-hidden="true" />
    {label}
  </span>;
}

/** The same idea without the pill, for a dense row that already has enough boxes. */
export function StatusText({ tone, label, title }: { tone: Tone; label: ReactNode; title?: string }) {
  return <span className={`status-text tone-${tone}`} title={title}>
    <span className={`dot tone-${tone}`} aria-hidden="true" />
    {label}
  </span>;
}

/** An outcome with its glyph: a tick, a cross, a dash for "never happened". */
export function Outcome({ state, children }: { state: "ok" | "bad" | "none"; children: ReactNode }) {
  const icon: IconName = state === "ok" ? "check" : state === "bad" ? "cross" : "minus";
  const tone = state === "ok" ? "ok" : state === "bad" ? "danger" : "neutral";
  return <span className={`outcome tone-${tone}`}><Icon name={icon} className="outcome-icon" />{children}</span>;
}

/* --------------------------------------------------------------- avatars */

/**
 * An agent's or a person's mark.
 *
 * Initials on a tone chosen from the name, so the same agent is the same colour on
 * every screen and between sessions. Deterministic on purpose — an avatar that changes
 * colour when the page re-renders is worse than no avatar.
 *
 * `icon` is what an agent has been given instead: an emoji, or a picture already
 * resolved to a URL. Resolving one is the caller's job — this module is the design
 * system, and nothing in it should reach for the API client.
 */
export function Avatar({ name, size = "md", icon }: {
  name: string; size?: "xs" | "sm" | "md" | "lg";
  icon?: { emoji?: string; src?: string } | null;
}) {
  const broadcast = name === "all";
  const you = name === "You";
  const tone = broadcast ? "all" : you ? "you" : `tone-${avatarTone(name)}`;
  if (icon?.src) {
    return <img className={`avatar avatar-${size} avatar-image`} src={icon.src} alt="" aria-hidden="true" />;
  }
  if (icon?.emoji) {
    return <span className={`avatar avatar-${size} avatar-emoji`} aria-hidden="true">{icon.emoji}</span>;
  }
  return <span className={`avatar avatar-${size} ${tone}`} aria-hidden="true">
    {broadcast ? "@" : initials(name)}
  </span>;
}

/* ------------------------------------------------------- notices & state */

/** An inline message with a tone, for something that belongs in the page's flow. */
export function Banner({ tone = "info", children, onDismiss, action }: {
  tone?: Tone; children: ReactNode; onDismiss?: () => void; action?: ReactNode;
}) {
  const icon: IconName = tone === "danger" ? "warn" : tone === "warn" ? "warn" : tone === "ok" ? "check" : "info";
  return <div className={`banner tone-${tone}`} role={tone === "danger" ? "alert" : undefined}>
    <Icon name={icon} className="banner-icon" />
    <div className="banner-text">{children}</div>
    {action}
    {onDismiss && <button className="btn-ghost btn-icon banner-close" onClick={onDismiss} title="Dismiss" aria-label="Dismiss"><Icon name="cross" /></button>}
  </div>;
}

/** An error that stopped something from loading, with the way to try again. */
export function ErrorNotice({ error, retry, title }: { error: unknown; retry?: () => void; title?: string }) {
  if (!error) return null;
  return <Banner tone="danger" action={retry ? <button className="btn-secondary btn-sm" onClick={retry}>Retry</button> : undefined}>
    {title ? <><b>{title}</b> {errorMessage(error)}</> : errorMessage(error)}
  </Banner>;
}

/** Nothing here yet, and the one thing worth doing about it. */
export function EmptyState({ icon = "stack", title, blurb, action, compact }: {
  icon?: IconName; title: ReactNode; blurb?: ReactNode; action?: ReactNode; compact?: boolean;
}) {
  return <div className={`empty-state${compact ? " compact" : ""}`}>
    <Icon name={icon} className="empty-icon" />
    <b>{title}</b>
    {blurb && <span className="muted small">{blurb}</span>}
    {action}
  </div>;
}

/** A spinner small enough to sit inside a button or beside a line of text. */
export function Spinner({ label }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label ?? "Loading"} />;
}

/** Rows that keep a table's shape while the first load is in flight. */
export function SkeletonRows({ columns, rows = 4 }: { columns: number; rows?: number }) {
  return <>{Array.from({ length: rows }, (_, row) => <tr key={row} className="skeleton-row">
    {Array.from({ length: columns }, (_, column) => <td key={column}><span className="skeleton" /></td>)}
  </tr>)}</>;
}

/** The same idea outside a table: a few grey lines where content will land. */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return <div className="skeleton-list">{Array.from({ length: rows }, (_, row) => <span className="skeleton" key={row} />)}</div>;
}

/* ------------------------------------------------------------------ tabs */

/** A segmented control: several views of one thing, not several destinations. */
export function Tabs<T extends string>({ items, value, onChange, label }: {
  items: readonly (readonly [T, string, number?])[];
  value: T; onChange: (next: T) => void; label?: string;
}) {
  return <div className="tabs" role="tablist" aria-label={label}>
    {items.map(([key, text, count]) => <button
      key={key}
      role="tab"
      aria-selected={value === key}
      className={`tab${value === key ? " active" : ""}`}
      onClick={() => onChange(key)}
    >{text}{count !== undefined && <span className="tab-count">{count}</span>}</button>)}
  </div>;
}

/* ---------------------------------------------------------------- metric */

/** One counter: what it counts and the number, with the number leading. */
export function Metric({ label, value, icon, tone }: {
  label: string; value: ReactNode; icon?: IconName; tone?: "ok" | "live";
}) {
  return <div className={`stat${tone ? ` ${tone}` : ""}`}>
    <div className="stat-head">
      <small>{label}</small>
      {icon && <Icon name={icon} className="stat-icon" />}
    </div>
    <b>{value}</b>
  </div>;
}

/* ---------------------------------------------------------------- dialog */

/**
 * A modal dialog.
 *
 * Escape and the backdrop close it, focus moves inside on open and returns to whatever
 * opened it on close, and Tab is held inside while it is up — a dialog you can tab
 * behind is a dialog a keyboard user cannot use.
 */
/**
 * Which dialogs are open, innermost last.
 *
 * Escape must close the one on top and nothing else — a confirmation opened from inside
 * a dialog would otherwise close both, since every open dialog listens on the document.
 */
const openDialogs: symbol[] = [];

export function Modal({ title, description, onClose, children, footer, width = "md", bodyClassName }: {
  title: ReactNode; description?: ReactNode; onClose: () => void; children?: ReactNode;
  footer?: ReactNode; width?: "sm" | "md" | "lg" | "xl";
  /** For a body that manages its own scrolling, such as a picker with a fixed search. */
  bodyClassName?: string;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  /**
   * Held in a ref so the effect below can run once, on mount.
   *
   * Depending on `onClose` directly re-runs the whole effect on every render, because
   * almost every caller passes an inline `() => setOpen(false)` that is a new function
   * each time. Re-running it re-focuses the dialog's first control — which scrolls a
   * long body back to the top on every keystroke typed anywhere in it.
   */
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    const self = Symbol("dialog");
    openDialogs.push(self);
    const opener = document.activeElement as HTMLElement | null;
    const focusable = () => [...(box.current?.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ) ?? [])].filter((node) => !node.hasAttribute("disabled"));
    // The first control that is not the close button, so a dialog opens on its content.
    const first = focusable();
    (first.find((node) => !node.classList.contains("modal-close")) ?? first[0] ?? box.current)?.focus();
    const key = (event: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== self) return;
      if (event.key === "Escape") { event.stopPropagation(); close.current(); return; }
      if (event.key !== "Tab") return;
      const nodes = focusable();
      if (!nodes.length) return;
      const edge = event.shiftKey ? nodes[0] : nodes[nodes.length - 1];
      if (document.activeElement === edge || !box.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? nodes[nodes.length - 1] : nodes[0]).focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      const at = openDialogs.indexOf(self);
      if (at >= 0) openDialogs.splice(at, 1);
      opener?.focus?.();
    };
  }, []);

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`modal modal-${width}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={box}>
      <div className="modal-head">
        <div>
          <h2 id={titleId}>{title}</h2>
          {description && <p className="modal-description">{description}</p>}
        </div>
        <button className="btn-ghost btn-icon modal-close" onClick={onClose} title="Close" aria-label="Close"><Icon name="cross" /></button>
      </div>
      {children !== undefined && <div className={`modal-body${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</div>}
      {footer && <div className="modal-foot">{footer}</div>}
    </div>
  </div>;
}

/** What a destructive action needs said about it before it happens. */
export type Confirmation = {
  title: string;
  /** The thing being acted on, shown on its own line so it cannot be misread. */
  name?: string;
  blurb: ReactNode;
  confirm: string;
  tone?: "danger" | "primary";
  run: () => Promise<void> | void;
};

/**
 * One confirmation dialog for the whole app.
 *
 * Every irreversible action goes through this — deleting a resource or a task, revoking
 * a key, disconnecting a repository — so the words differ and nothing else does.
 */
export function ConfirmDialog({ pending, onClose, busy }: {
  pending: Confirmation; onClose: () => void; busy?: boolean;
}) {
  const tone = pending.tone ?? "danger";
  return <Modal
    title={pending.title}
    onClose={busy ? () => undefined : onClose}
    width="sm"
    footer={<>
      <button className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button
        className={tone === "danger" ? "btn-danger btn-solid" : "btn-primary"}
        onClick={() => void pending.run()}
        disabled={busy}
      >{busy ? "Working…" : pending.confirm}</button>
    </>}
  >
    {pending.name && <p className="confirm-subject">{pending.name}</p>}
    <p className="muted small">{pending.blurb}</p>
  </Modal>;
}

/**
 * Drive a confirmation from a page without each page re-implementing the state.
 *
 * `ask(confirmation)` opens it; the dialog runs the action, keeps the button busy while
 * it is in flight, and closes on success. A failure is handed back to the caller, which
 * is the one that owns the error banner.
 */
export function useConfirm(onError?: (error: unknown) => void) {
  const [pending, setPending] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const dialog = pending ? <ConfirmDialog
    pending={{
      ...pending,
      run: async () => {
        setBusy(true);
        try { await pending.run(); setPending(null); }
        catch (exception) { onError?.(exception); setPending(null); }
        finally { setBusy(false); }
      },
    }}
    busy={busy}
    onClose={() => setPending(null)}
  /> : null;
  return { ask: setPending, dialog, busy };
}
