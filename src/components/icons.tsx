import { ReactNode } from "react";

/**
 * The handful of glyphs the console draws, as inline paths.
 *
 * An icon package would be a dependency and a bundle for a dozen shapes, so the shapes
 * live here instead. Every path is stroked or filled with `currentColor`, which is what
 * lets one icon read as accent, success, or muted purely from the class around it.
 */
const PATHS: Record<string, ReactNode> = {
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
  stack: <>
    <path d="M8 1.9 14.2 5 8 8.1 1.8 5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="m1.8 8 6.2 3.1L14.2 8M1.8 11l6.2 3.1L14.2 11" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </>,
  more: <>
    <circle cx="3.4" cy="8" r="1.25" fill="currentColor" />
    <circle cx="8" cy="8" r="1.25" fill="currentColor" />
    <circle cx="12.6" cy="8" r="1.25" fill="currentColor" />
  </>,
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg
    className={`icon${className ? ` ${className}` : ""}`}
    viewBox="0 0 16 16" width="16" height="16"
    aria-hidden="true" focusable="false"
  >{PATHS[name]}</svg>;
}
