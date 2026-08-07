# zidane-web

Operations console for Zidane: agents, workflows, live executions with streaming logs,
hubs, schedules, and the LLM assistant.

## Quick start

```bash
make install
make dev        # http://localhost:17000, proxying the API to :17001
make check      # typecheck + production build
```

The dev server proxies `/api` to `http://127.0.0.1:17001`, so the browser sees one origin
and SSE works without CORS preflight.

## Layout

```
src/
  main.tsx              app shell, routing, login, settings
  lib/api.ts            fetch client: token refresh, SSE reader
  lib/types.ts          backend record shapes
  components/common.tsx badges, meters, modal, load/poll hooks
  pages/Agents.tsx      fleet, capacity meters, drain/upgrade, install one-liners
  pages/Workflows.tsx   list, editor with validation, run dialog
  pages/Executions.tsx  list, live step graph, per-task streaming log + grep
  pages/Resources.tsx   hubs, scripts, skills + compiled plans, config-maps, schedules
  pages/Chat.tsx        assistant with the approval gate
```

## Two things that shape the code

**SSE is read with `fetch` + a stream reader, not `EventSource`.** `EventSource` cannot
send an `Authorization` header, and the API is bearer-authenticated.

**A 401 triggers one shared refresh.** Refresh tokens are single-use on the backend, so
parallel refreshes would invalidate each other and sign the user out. `lib/api.ts` funnels
every concurrent 401 into one in-flight refresh and replays the original requests.

## Not built

- Drag-and-drop workflow canvas — the editor is a validated JSON/YAML pane. Validation,
  including the `depends_on` binding check, runs against the same endpoint the API and
  the assistant use.
- Saving a workflow authored as YAML (validation accepts YAML; saving needs JSON).
- Per-user preferences, dark/light toggle (it follows the OS), i18n.
