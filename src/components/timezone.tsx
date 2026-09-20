/**
 * Choosing the zone the console writes times in.
 *
 * A listbox of our own rather than a `<select>`. The list runs to a few hundred entries,
 * which a native control renders in the platform's own popup — white, unthemed, and
 * enormous over a dark sidebar — and which cannot be searched by anything but the first
 * letters of a string most people do not know starts with `America/`.
 *
 * It takes the sidebar's palette rather than the page's, for the reason the theme switch
 * does: the sidebar is dark in both themes, so a panel hanging off it that used the page
 * tokens would be the only white thing in the corner.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { browserZone, offsetLabel, setTimezone, useTimezone, zoneNames } from "../lib/timezone";
import { Icon } from "./icons";

/** `Asia/Shanghai` → `Shanghai`, which is the half anybody scans for. */
export function place(zone: string): string {
  return zone.split("/").slice(1).join(" / ").replace(/_/g, " ") || zone;
}

type Option = { zone: string; city: string; offset: string; haystack: string };

/** Everything somebody might type: the city, the full name, and the offset. */
function haystackOf(zone: string, city: string, offset: string): string {
  return `${city} ${zone} ${offset} ${offset.replace("UTC", "")}`.toLowerCase().replace(/_/g, " ");
}

export function matches(options: Option[], query: string): Option[] {
  const needle = query.trim().toLowerCase().replace(/_/g, " ");
  if (!needle) return options;
  return options.filter((option) => option.haystack.includes(needle));
}

export function TimezoneSelect() {
  const preference = useTimezone();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [place_, setPlace] = useState<{ left: number; bottom: number } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);

  // Offsets hold until the clocks change, and asking a few hundred zones costs enough
  // to be worth doing once rather than on every keystroke.
  const options = useMemo<Option[]>(() => {
    const now = Date.now();
    return zoneNames().map((zone) => {
      const city = place(zone);
      const offset = offsetLabel(now, zone);
      return { zone, city, offset, haystack: haystackOf(zone, city, offset) };
    }).sort((left, right) => left.city.localeCompare(right.city));
  }, []);

  // "System" is an option like any other, so one set of arrow keys covers the whole list.
  const shown = useMemo(() => {
    const system: Option = {
      zone: "", city: "System", offset: offsetLabel(Date.now(), browserZone()),
      haystack: haystackOf("system", place(browserZone()), offsetLabel(Date.now(), browserZone())),
    };
    return matches([system, ...options], query);
  }, [options, query]);

  // The secondary line is the offset alone, not the full zone name: the sidebar is
  // ~230px and `Asia/Shanghai · UTC+08:00` truncates, losing the offset — the half that
  // is not already spelled out on the line above. The full name is in the title.
  const current = preference
    ? { primary: place(preference), secondary: offsetLabel(Date.now(), preference), full: preference }
    : { primary: place(browserZone()), secondary: "System timezone", full: `System · ${browserZone()}` };

  useLayoutEffect(() => {
    if (!open) { setPlace(null); return; }
    const anchor = trigger.current?.getBoundingClientRect();
    if (!anchor) return;
    // It hangs off the bottom-left corner, so it opens upward from the trigger. Both
    // edges are clamped: a short window, or an anchor that measured as nothing, would
    // otherwise place it off the top of the screen where there is no way back to it.
    const gap = 8;
    const highest = window.innerHeight - gap - 120;
    setPlace({
      left: Math.max(gap, Math.min(anchor.left, window.innerWidth - 320 - gap)),
      bottom: Math.max(gap, Math.min(window.innerHeight - anchor.top + 6, highest)),
    });
  }, [open]);

  useEffect(() => { setActive(0); }, [query]);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !panel.current?.contains(target)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", away);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  /** Keep the highlighted row in view when the arrows walk past the visible window. */
  useEffect(() => {
    if (!open) return;
    // Optional: not every environment rendering this implements it, and a list that
    // does not scroll itself is a far smaller problem than one that throws on open.
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);

  function dismiss() {
    setOpen(false);
    setQuery("");
    trigger.current?.focus();
  }

  function choose(zone: string) {
    setTimezone(zone);
    dismiss();
  }

  function onKey(event: React.KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); dismiss(); return; }
    if (event.key === "Enter") {
      event.preventDefault();
      if (shown[active]) choose(shown[active].zone);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!shown.length) return;
    const step = event.key === "ArrowDown" ? 1 : -1;
    setActive((at) => (at + step + shown.length) % shown.length);
  }

  return <div className="tz">
    <button
      type="button"
      ref={trigger}
      className={`tz-trigger${open ? " open" : ""}`}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-label={`Timezone: ${current.primary}`}
      title={`Times are shown in ${current.full}`}
      onClick={() => setOpen((was) => !was)}
    >
      <Icon name="clock" />
      <span className="tz-trigger-text">
        <span className="tz-trigger-primary">{current.primary}</span>
        <span className="tz-trigger-secondary">{current.secondary}</span>
      </span>
      <Icon name="down" className="tz-chevron" />
    </button>

    {open && <div
      ref={panel}
      className="tz-panel"
      style={place_ ? { left: place_.left, bottom: place_.bottom } : { left: 0, bottom: 0, visibility: "hidden" }}
      onKeyDown={onKey}
    >
      <div className="tz-search">
        <Icon name="search" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search timezone…"
          aria-label="Search timezone"
          aria-controls="tz-listbox"
          aria-activedescendant={shown[active] ? `tz-option-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      <div className="tz-list" role="listbox" id="tz-listbox" aria-label="Timezone" ref={list}>
        {shown.map((option, index) => {
          const selected = option.zone === preference;
          return <button
            type="button"
            key={option.zone || "system"}
            id={`tz-option-${index}`}
            role="option"
            aria-selected={selected}
            data-active={index === active}
            className={`tz-option${selected ? " selected" : ""}`}
            onMouseEnter={() => setActive(index)}
            onClick={() => choose(option.zone)}
          >
            <span className="tz-option-text">
              <span className="tz-option-primary">{option.city}</span>
              <span className="tz-option-secondary">
                {option.zone ? `${option.zone} · ${option.offset}` : `${place(browserZone())} · ${option.offset}`}
              </span>
            </span>
            {selected && <Icon name="check" />}
          </button>;
        })}
        {!shown.length && <div className="tz-empty">
          <b>No matching timezones</b>
          <span>Try a city, a zone name, or an offset like UTC+08:00.</span>
        </div>}
      </div>
    </div>}
  </div>;
}
