import { useEffect, useState } from "react";
import { Icon, IconName } from "./icons";

/**
 * What the console has been *asked* to look like — not what it currently looks like.
 *
 * `system` is a real answer rather than the absence of one, and the default: a screen
 * that follows the machine at dusk is what most people want, and it is what the
 * stylesheet already does on its own. The two overrides are for the other case — a dark
 * desk and a light document, or the reverse — and, like unread counts and the width of
 * the conversation panel, the choice belongs to a browser rather than to an account:
 * the laptop and the wall display in the same office do not want the same answer.
 */
export type Theme = "system" | "light" | "dark";

/** Also read by the inline script in `index.html`, which applies it before first paint. */
export const THEME_KEY = "zidane.theme";

const THEMES: [Theme, string, IconName][] = [
  ["system", "System", "display"],
  ["light", "Light", "sun"],
  ["dark", "Dark", "moon"],
];

function isTheme(value: unknown): value is Theme {
  return value === "system" || value === "light" || value === "dark";
}

export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return isTheme(stored) ? stored : "system";
  } catch { return "system"; }
}

/**
 * Put the choice on the root element, where the stylesheet is waiting for it.
 *
 * `system` is the *absence* of both classes: the dark tokens live behind
 * `prefers-color-scheme` guarded with `:not(.light)`, so a bare root element is exactly
 * what lets the machine decide. Nothing here knows a colour — one class, and every rule
 * in the sheet re-reads its tokens.
 */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.classList.toggle("light", theme === "light");
}

/** The chosen theme, applied to the document and remembered for the next visit. */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => { applyTheme(theme); }, [theme]);
  return [theme, (next: Theme) => {
    setTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* a full quota is not worth an error */ }
  }];
}

/**
 * The switch, in the sidebar footer beside signing out.
 *
 * Three states rather than two, because "follow the machine" is the one most people
 * want and a two-way switch cannot express it — once flipped, a plain toggle stops
 * following the OS forever without ever saying so. Icon-only: the sidebar is 216px
 * wide, and a sun, a moon and a screen need no caption.
 */
export function ThemeToggle({ theme, onChange }: { theme: Theme; onChange: (next: Theme) => void }) {
  return <div className="theme-toggle" role="radiogroup" aria-label="Colour theme">
    {THEMES.map(([value, label, icon]) => <button
      key={value}
      type="button"
      role="radio"
      aria-checked={theme === value}
      aria-label={`${label} theme`}
      title={value === "system" ? "Follow the system theme" : `${label} theme`}
      className={theme === value ? "active" : ""}
      onClick={() => onChange(value)}
    ><Icon name={icon} /></button>)}
  </div>;
}
