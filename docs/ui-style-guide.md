# Zidane console — UI style guide

One design system, applied everywhere. The console should read as a single professional
developer tool: calm, compact, information-dense, and easy to scan for hours at a time.

Everything here already exists in the code. Before writing new markup, reach for
`src/components/ui.tsx`, `src/components/controls.tsx`, `src/lib/format.ts`, and the
primitives in `src/styles.css`. **Do not add page-specific CSS where a shared component
or class already solves the problem.**

---

## 1. Principles

1. **Consistency beats cleverness.** A screen that looks slightly better but unlike the
   rest of the product makes the product worse.
2. **Colour carries meaning, never decoration.** Teal is action, green is success, blue
   is in-progress, amber needs attention, red is failure or destruction. Everything else
   is neutral.
3. **Status is never colour alone.** A dot or a glyph *and* a word, always.
4. **One primary action per surface.** Everything else is secondary or ghost.
5. **Destructive actions hide and confirm.** They live in an overflow menu and go
   through `useConfirm`.
6. **Borders, not shadows.** A 1px border separates a surface from the page. Shadows
   belong only to things that float — menus, dialogs, toasts.
7. **The exact value goes in a tooltip.** Show `6.7 KB` and `Aug 28 · 4:50 PM`; keep
   `6,867 bytes` and the full timestamp in `title`.

---

## 2. Tokens

All defined on `:root` in `src/styles.css`, with a dark palette under
`prefers-color-scheme` and `:root.dark`. Never hard-code a colour, radius, or gap in a
component — if a value is missing, add a token.

### Space

`--s1: 4px`, `--s2: 8px`, `--s3: 12px`, `--s4: 16px`, `--s5: 20px`, `--s6: 24px`,
`--s7: 32px`.

| Where | Value |
| --- | --- |
| Page padding | `--s6` / `--s7` (24–32px) |
| Gap between major sections | `--s5` (20px) |
| Card padding | `--s5` (20px) |
| Gap between related controls | `--s2`–`--s3` (8–12px) |

### Radius

`--radius-lg: 10px` (cards, dialogs) · `--radius: 8px` (buttons, inputs) ·
`--radius-sm: 6px` · `--radius-xs: 4px` (chips) · `--radius-pill: 999px` (badges).

### Control heights

`--control-sm: 28px` · `--control: 32px` (the default for every button and input) ·
`--control-lg: 36px` (the login form's submit, and nothing else so far).

### Type

| Role | Token | Weight |
| --- | --- | --- |
| Page title | `--text-2xl` (25px) | 600 |
| Section / card title | `--text-lg` / `--text-xl` (15–17px) | 600 |
| Item name in a list | `--text-md` (14px) | 600 |
| Body | `--text-md` / `--text-base` (13.5–14px) | 400 |
| Metadata | `--text-sm` (12.5px), `.muted` | 400 |
| Micro-label | `--text-xs` (11.5px) | 500–700 |

Monospace (`--mono`, or the `.mono` class) is for **technical values only**: IDs,
hashes, prefixes, branches, cron expressions, keys, code. Never for prose, names, or
email addresses.

### Colour

| Meaning | Token |
| --- | --- |
| Primary action / accent | `--accent` (teal) |
| Brand mark | `--brand` (navy) |
| Success | `--ok` / `--ok-bg` / `--ok-border` |
| Running, informational | `--info` |
| Warning, paused, needs attention | `--warn` |
| Failure, destructive | `--fail` |
| Neutral, offline, resting | `--skip`, `--muted` |
| Page / surface / border | `--bg` / `--surface` / `--border` |

Offline is **neutral grey, not red** — an agent that is not connected has not failed,
and a page of red pills teaches people to ignore red.

---

## 3. Layout

```
App shell
 ├── Sidebar (dark, fixed identity)
 └── Main
      ├── PageHeader   title · description · actions
      ├── Toolbar      search · filters · counts        (optional)
      └── Content      cards, tables, panels
```

Content width is chosen per page, by class on the page's root `<section>`:

| Class | Max width | Use for |
| --- | --- | --- |
| `page-narrow` | 1200px | Settings and forms (Account) |
| `page` | 1400px | Editors, Schedule, the agent page |
| `page-wide` | 1680px | Data-heavy lists (Agents, Resources) |
| `page-full` | none | Chat, which fills what it is given |

Content is left-aligned. Only the login screen is centred.

---

## 4. Components

### Page header — `PageHeader`

```tsx
<PageHeader
  title="Resources"
  description="The skills, configuration, and knowledge available to your agents."
  meta={<Presence agent={agent} />}                       // badges beside the title
  back={{ label: "Resources", onClick: cancel }}          // editors only
  actions={<button className="btn-primary">New skill</button>}
/>
```

Every page uses it. Never hand-roll a title row.

### Buttons

| Variant | Class | Use |
| --- | --- | --- |
| Primary | `btn-primary` | The one action this surface exists for |
| Secondary | `btn-secondary` (also the bare `<button>` default) | Ordinary operations |
| Ghost | `btn-ghost` | Low-priority and icon-only controls |
| Danger | `btn-danger` | Destructive, outlined |
| Danger solid | `btn-danger btn-solid` | **Only** a confirmation dialog's final button |
| Link | `btn-link` | Inline text actions |

Modifiers: `btn-sm`, `btn-lg`, `btn-icon`, `btn-block`.

Never place several equally prominent buttons side by side. The house pattern for a row
is `Run now · Edit · ⋯`, with pause and delete inside the overflow menu.

Icon-only buttons must go through `IconButton` (or carry both `title` and `aria-label`).

### Status — `StatusBadge`, `Badge`, `Outcome`

```tsx
<StatusBadge tone="ok" label="Online" />
<StatusBadge tone="info" label="Running" pulse />
<Badge tone="info">Imported</Badge>
<Outcome state="bad">Last failure</Outcome>
```

Tones: `neutral · ok · info · warn · danger · accent`. Sentence case — `All agents`,
not `ALL AGENTS`. `pulse` is reserved for something happening *right now*.

### Cards and sections — `Card`, `SectionHeader`

A card is a meaningful conceptual group, not a wrapper for every row. `card-flush`
removes the padding when the content owns its edges (a table, the chat pane). Never nest
a grey card inside a grey card; use `.subcard` for an inset group.

### Tables — `.data-table`

One table style: `--surface-2` header, 48px rows, subtle separators, hover, right-aligned
actions. Add `stackable` so the table becomes one card per row below 640px. Column body:

- name is the only strong thing in the row (`.row-name` + `.name-link`, which opens it);
- everything else is `.muted`;
- sizes and dates are human-readable with the exact value in `title`;
- actions are `Edit` + `OverflowMenu`, right-aligned, in a `.row-actions` cell.

Use `SkeletonRows` for the first load — never blank the table under the pointer.

### Forms — `Field`, `CheckField`, `SearchField`, `FilterSelect`

```tsx
<Field label="Repository URL" help="GitHub or GitLab, self-hosted included.">
  <input value={url} onChange={…} />
</Field>
```

`Field` binds the label and the help text to a single control automatically. Labels sit
above; help sits under; `error` replaces `help` and marks the control invalid. Every
input is one height (`--control`) and shares one focus ring.

### Overflow menus — `OverflowMenu`, `MenuItem`

`⋯` on the right of a row. Arrow keys move, Escape closes and returns focus. Destructive
items go last, with `danger`, and their label ends in `…` because they open a dialog.

### Dialogs — `Modal`, `ConfirmDialog`, `useConfirm`

Escape and the backdrop close; focus is trapped and returned; nested dialogs close
innermost-first. Footers are `[Cancel] [Primary]`.

Never use `window.confirm`, `window.prompt`, or `window.alert`. Every destructive action
goes through `useConfirm`:

```tsx
const confirm = useConfirm(setError);
confirm.ask({
  title: "Delete skill?",
  name: item.name,
  blurb: "Copies already imported are not removed. This cannot be undone.",
  confirm: "Delete skill",
  run: async () => { await api.del(`/skills/${item.skill_id}`); toast("Skill deleted"); },
});
// …render {confirm.dialog}
```

### Toasts — `useToast`

Lightweight acknowledgements only: “Skill created”, “Copied”, “Task paused”. They
auto-dismiss. Anything a person must act on is a `Banner` or a dialog.

### Empty, loading, and error states

- `EmptyState` — a title, one sentence, and the one action worth offering.
- `SkeletonRows` / `SkeletonList` / `Spinner` — never a full-page spinner.
- `ErrorNotice` — a friendly sentence plus `Retry`. Raw exceptions are filtered through
  `errorMessage()`; stack traces never reach the screen.

### Avatars — `Avatar`

Initials on a tone derived deterministically from the name, so an agent keeps one colour
everywhere and between sessions. Sizes `xs · sm · md · lg`; `md` (30px) in dense contexts.

### Row actions

A row's actions read left to right as: the quick operational one (icon-only, with a
tooltip that says what it does or why it is unavailable), the one that opens the thing,
then `⋯` for everything else. The Agents list is the reference — sync, Manage, overflow.
An action that takes a moment sets `busy` on its `IconButton`, which swaps the glyph for
a spinner in place rather than moving anything.

An action that fails is not a page that failed to load: keep the two errors apart, so a
failed sync does not claim the list is broken.

### Chat conversations

Chat is a list of conversations, not a transcript. A room or a direct message shows the
topics opened on it (`TopicList`); opening one shows that conversation and nothing else
(`TopicView`). The rules that follow from it:

- the composer always says where the message is going — "Start a conversation with Jeff
  Dean" on a list, "Reply in <topic>" inside one;
- a row carries how much is behind it (`.topic-open`: `6 replies · Last reply 4:50 PM`);
- a `$skill` command renders as a chip (`.command-chip`), never as raw text;
- leaving a conversation is one control in the header, in the place a back link goes.

### Copy — `CopyButton`, `CopyableId`

Any identifier a person might need elsewhere is copyable: user ID, key prefix, agent ID,
branch, code block. The glyph becomes a tick and a toast says “Copied”.

---

## 5. Dates, sizes, counts

Always from `src/lib/format.ts` — never `toLocaleString()` in a component.

| Function | Output |
| --- | --- |
| `formatDay` | `Aug 28, 2026` |
| `formatStamp` | `Aug 28 · 4:50 PM` (year only when it is not this one) |
| `formatAgo` | `2 hours ago`, falling back to a stamp after a week |
| `clockTime` | `4:50 PM` |
| `formatDuration` / `formatElapsed` | `4h 12m` / `1m 9s` |
| `formatBytes` / `exactBytes` | `6.7 KB` / `6,867 bytes` (tooltip) |
| `exactTime` | full timestamp, for `title` |
| `plural` | `1 task` / `3 tasks` |

Seconds are never shown in the UI.

---

## 6. Icons

`src/components/icons.tsx` is the only icon set — inline paths on `currentColor`, no
dependency. 14–16px, and they never carry meaning alone. Add new glyphs there rather
than pasting SVG into a page.

---

## 7. Motion

Transitions are 150–200ms (`--fast`, `--slow`) on hover, focus, and colour. The only
looping animations are the presence pulse, the run pulse, and skeleton shimmer — all
disabled under `prefers-reduced-motion`.

---

## 8. Responsive

Break points: **1200px** (the thread panel drops under the conversation), **900px**
(sidebar becomes a top bar, side navs go horizontal, low-priority columns hide),
**640px** (`stackable` tables become cards, detail grids go single-column), **560px**
(tighter page padding and avatars).

Adapt, don't shrink. A table that cannot be read at 400px becomes a list of cards; it
never asks the page to scroll sideways.

---

## 9. Accessibility

- Visible focus rings on every interactive element — never remove the outline without
  replacing it.
- Icon-only controls carry `title` **and** `aria-label`. Native `title` is the tooltip
  mechanism throughout: a CSS tooltip would be clipped by the scrolling panes this app
  is full of.
- Dialogs and menus are keyboard-operable; Escape closes the innermost one.
- Status is a dot plus a word; a colour never carries meaning alone.
- Live regions announce copies and toasts.

---

## 10. Adding a page

1. Root `<section>` with the right width class.
2. `PageHeader` with a title, one sentence, and at most one primary action.
3. `Toolbar` with `SearchField` / `FilterSelect` if the page lists many things.
4. `Card` + `SectionHeader` for each group; `.data-table stackable` for lists.
5. `EmptyState`, `SkeletonRows`, and `ErrorNotice` for the three states that are not
   "loaded and full".
6. `useConfirm` for anything destructive, `useToast` for anything that merely worked.
7. If you find yourself writing new CSS, first check whether a primitive already covers
   it — and if you must add some, put it in the right section of `styles.css` with a
   comment saying why the shared rule was not enough.
