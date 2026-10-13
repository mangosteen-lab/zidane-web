import { ReactNode } from "react";

/**
 * The handful of glyphs the console draws, as inline paths.
 *
 * An icon package would be a dependency and a bundle for a dozen shapes, so the shapes
 * live here instead. Every path is stroked or filled with `currentColor`, which is what
 * lets one icon read as accent, success, or muted purely from the class around it.
 */
const PATHS = {
  clock: <>
    <circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M8 4.6V8.2l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </>,
  play: <path d="M5.6 3.7 12 8l-6.4 4.3z" fill="currentColor" />,
  check: <path d="m3.3 8.5 3 3 6.4-6.7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  cross: <path d="m4.4 4.4 7.2 7.2M11.6 4.4 4.4 11.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />,
  minus: <path d="M4 8h8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />,
  agents: <>
    <circle cx="6" cy="5.6" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M1.9 13.4c0-2.2 1.8-3.6 4.1-3.6s4.1 1.4 4.1 3.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    <path d="M11 4.1a2.3 2.3 0 0 1 0 4.4M12.1 13.4c0-1.6-.5-2.7-1.5-3.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  signal: <>
    <path d="M2.6 9.6a7 7 0 0 1 10.8 0M4.9 12a4 4 0 0 1 6.2 0" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <circle cx="8" cy="13.6" r="1.1" fill="currentColor" />
  </>,
  calendar: <>
    <rect x="2.2" y="3.4" width="11.6" height="10.4" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M2.2 6.6h11.6M5.4 1.9v2.6M10.6 1.9v2.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  pulse: <path d="M1.6 8h3l1.7-4.4L9.1 12l1.6-4h3.7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />,
  copy: <>
    <rect x="5.6" y="5.6" width="8.2" height="8.2" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M10.9 3.9a1.8 1.8 0 0 0-1.7-1.7H4a1.8 1.8 0 0 0-1.8 1.8v5.2c0 .8.5 1.5 1.3 1.7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  key: <>
    <circle cx="5.6" cy="10.4" r="3.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="m7.9 8.2 5.7-5.7M11.2 4.9l1.5 1.5M10 6.1l1.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  plus: <path d="M8 3.4v9.2M3.4 8h9.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />,
  smiley: <>
    <circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="5.9" cy="6.6" r="0.85" fill="currentColor" />
    <circle cx="10.1" cy="6.6" r="0.85" fill="currentColor" />
    <path d="M5.3 9.8a3.2 3.2 0 0 0 5.4 0" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  thread: <>
    <path d="M13.6 9.4a1.7 1.7 0 0 1-1.7 1.7H6.3L3.2 13.6V4a1.7 1.7 0 0 1 1.7-1.7h7a1.7 1.7 0 0 1 1.7 1.7z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </>,
  search: <>
    <circle cx="7.2" cy="7.2" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="m10.6 10.6 3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </>,
  inbox: <>
    <path d="M2.2 9.2 4 3.4h8L13.8 9.2v3.4H2.2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M2.2 9.2h3.2a2.6 2.6 0 0 0 5.2 0h3.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </>,
  stack: <>
    <path d="M8 1.9 14.2 5 8 8.1 1.8 5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="m1.8 8 6.2 3.1L14.2 8M1.8 11l6.2 3.1L14.2 11" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </>,
  refresh: <>
    <path d="M13.4 7.1a5.5 5.5 0 1 0-.3 3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M13.7 3.2v3.9h-3.9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </>,
  edit: <>
    <path d="M11.1 2.6a1.6 1.6 0 0 1 2.3 2.3l-7 7-3 .7.7-3z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M9.9 3.8 12.2 6.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </>,
  trash: <>
    <path d="M2.9 4.4h10.2M6.4 4.4V3.1a1 1 0 0 1 1-1h1.2a1 1 0 0 1 1 1v1.3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    <path d="M4.2 4.4v8a1.4 1.4 0 0 0 1.4 1.4h4.8a1.4 1.4 0 0 0 1.4-1.4v-8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M6.6 7v4.1M9.4 7v4.1" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
  </>,
  pause: <path d="M5.8 3.6v8.8M10.2 3.6v8.8" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />,
  chevron: <path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />,
  down: <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />,
  back: <path d="M12.4 8H3.9m0 0 3.4-3.4M3.9 8l3.4 3.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />,
  warn: <>
    <path d="M8 2.6 14.3 13H1.7z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M8 6.4v3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <circle cx="8" cy="11.2" r="0.8" fill="currentColor" />
  </>,
  info: <>
    <circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M8 7.3v4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <circle cx="8" cy="4.9" r="0.85" fill="currentColor" />
  </>,
  org: <>
    <rect x="3" y="2.2" width="7" height="11.6" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M10 6.4h2a1.2 1.2 0 0 1 1.2 1.2v6.2M1.8 13.8h12.4M5.4 5h2.2M5.4 7.8h2.2M5.4 10.6h2.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  user: <>
    <circle cx="8" cy="5.6" r="2.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M2.6 14c0-2.7 2.4-4.4 5.4-4.4s5.4 1.7 5.4 4.4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  chat: <>
    <path d="M13.8 8.6c0 2.6-2.6 4.7-5.8 4.7-.7 0-1.4-.1-2-.3l-3.4 1.2 1.1-2.8C2.8 10.5 2.2 9.6 2.2 8.6c0-2.6 2.6-4.7 5.8-4.7s5.8 2.1 5.8 4.7Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </>,
  sliders: <>
    <path d="M2.6 4.6h10.8M2.6 11.4h10.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    <circle cx="6" cy="4.6" r="1.7" fill="var(--surface)" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="10.4" cy="11.4" r="1.7" fill="var(--surface)" stroke="currentColor" strokeWidth="1.3" />
  </>,
  book: <>
    <path d="M2.6 3.4a1 1 0 0 1 1-1h3.1A1.3 1.3 0 0 1 8 3.8v9.4a1.1 1.1 0 0 0-1.1-1H2.6z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M13.4 3.4a1 1 0 0 0-1-1H9.3A1.3 1.3 0 0 0 8 3.8v9.4a1.1 1.1 0 0 1 1.1-1h4.3z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </>,
  git: <>
    <circle cx="4.6" cy="4" r="1.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="4.6" cy="12.4" r="1.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <circle cx="11.4" cy="6.4" r="1.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M4.6 5.9v4.6M9.6 7.6c-.6 1.6-2 2.4-5 2.9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  external: <>
    <path d="M9.4 2.6h4v4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M13.4 2.6 7.7 8.3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    <path d="M11.6 9.7v2.6a1.4 1.4 0 0 1-1.4 1.4H3.7a1.4 1.4 0 0 1-1.4-1.4V5.8a1.4 1.4 0 0 1 1.4-1.4h2.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </>,
  lock: <>
    <rect x="3.2" y="7" width="9.6" height="6.6" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M5.6 7V5.2a2.4 2.4 0 0 1 4.8 0V7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  eye: <>
    <path d="M1.6 8S3.9 4.1 8 4.1 14.4 8 14.4 8 12.1 11.9 8 11.9 1.6 8 1.6 8Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <circle cx="8" cy="8" r="1.9" fill="none" stroke="currentColor" strokeWidth="1.3" />
  </>,
  download: <>
    <path d="M8 2.6v7.2m0 0 2.8-2.8M8 9.8 5.2 7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M2.8 11.4v1a1.4 1.4 0 0 0 1.4 1.4h7.6a1.4 1.4 0 0 0 1.4-1.4v-1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  upload: <>
    <path d="M8 10.2V3m0 0L5.2 5.8M8 3l2.8 2.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M2.8 11.4v1a1.4 1.4 0 0 0 1.4 1.4h7.6a1.4 1.4 0 0 0 1.4-1.4v-1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  filter: <path d="M2.4 3.6h11.2l-4.3 5v4.2l-2.6 1.2V8.6z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />,
  spark: <path d="M8 1.9 9.6 6l4.1 1.6L9.6 9.2 8 13.3 6.4 9.2 2.3 7.6 6.4 6z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />,
  sun: <>
    <circle cx="8" cy="8" r="3.1" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M8 1.3v1.6M8 13.1v1.6M1.3 8h1.6M13.1 8h1.6M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M12.7 3.3l-1.1 1.1M4.4 11.6l-1.1 1.1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  moon: <path d="M13.3 9.7A5.7 5.7 0 0 1 6.3 2.7a5.7 5.7 0 1 0 7 7Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />,
  display: <>
    <rect x="1.9" y="2.7" width="12.2" height="8.3" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
    <path d="M5.7 13.8h4.6M8 11v2.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </>,
  more: <>
    <circle cx="3.4" cy="8" r="1.25" fill="currentColor" />
    <circle cx="8" cy="8" r="1.25" fill="currentColor" />
    <circle cx="12.6" cy="8" r="1.25" fill="currentColor" />
  </>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg
    className={`icon${className ? ` ${className}` : ""}`}
    viewBox="0 0 16 16" width="16" height="16"
    aria-hidden="true" focusable="false"
  >{PATHS[name]}</svg>;
}
