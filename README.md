# zidane-web

Operations console for Zidane: agents, workflows, live executions with streaming logs,
hubs, schedules, and the LLM assistant.

## Quick start

```bash
make install
make dev        # http://<this-host>:17000, proxying the API to :17001
make check      # typecheck + production build
```

The dev server proxies `/api` and `/metrics` to `http://127.0.0.1:17001`, so the browser
sees one origin and SSE works without CORS preflight.

## Remote access

`make dev` and `make preview` bind `0.0.0.0`, so the console is reachable from another
machine as soon as port 17000 is open. Only the web port needs to be exposed — the browser
never talks to the backend directly, the server-side proxy does.

Settings come from the environment, or from a `.env.local` copied off `.env.example`:

| Variable | Default | |
| --- | --- | --- |
| `ZIDANE_WEB_HOST` | `0.0.0.0` | bind address; `127.0.0.1` to keep it local |
| `ZIDANE_WEB_PORT` | `17000` | listen port (strict — startup fails if taken) |
| `ZIDANE_WEB_ALLOWED_HOSTS` | `*` | `Host` allowlist, comma-separated; leading dot covers subdomains |
| `ZIDANE_BACKEND_URL` | `http://127.0.0.1:17001` | proxy target for `/api` and `/metrics` |
| `ZIDANE_WEB_HMR_HOST` / `_PORT` / `_PROTOCOL` | — | only behind a proxy or tunnel |

Two things that bite:

**Host allowlist.** Vite refuses requests whose `Host` it does not recognise, which blocks
access by hostname (IPs are always allowed). The default here is `*` because an internal
console is normally reached by name; setting `ZIDANE_WEB_ALLOWED_HOSTS` to the real
hostnames restores the DNS-rebinding protection that `*` gives up.

**HMR behind a proxy.** Hot reload is a WebSocket the browser dials on its own. When the
public hostname, port, or scheme differs from what Vite listens on — a TLS terminator, an
SSH tunnel, a Codespaces-style forwarder — set `ZIDANE_WEB_HMR_*` accordingly (`wss` and
port `443` for an HTTPS front). The app itself works without this; only live reload breaks.

The dev server is still a dev server: no TLS, no auth in front of it. For anything past a
trusted network, serve the built assets from the container and terminate TLS ahead of it.

## Log file

`make dev` and `make preview` run vite through `scripts/with-logfile.mjs`, which mirrors
its output to the terminal and to a rotating file — vite logs only to the console, and
Node has no rotating stream in its standard library:

| Variable | Default | |
| --- | --- | --- |
| `ZIDANE_WEB_LOG_FILE` | `logs/web.log` | relative to the package root |
| `ZIDANE_WEB_LOG_LEVEL` | `info` | vite's own level: `info`/`warn`/`error`/`silent` |
| `ZIDANE_WEB_LOG_MAX_MB` | `50` | rotate past this size |
| `ZIDANE_WEB_LOG_FILE_COUNT` | `5` | files kept, live one included → 250MB ceiling |

Rotation is `web.log` → `web.log.1` … `web.log.4`, the same shape Python's
`RotatingFileHandler` gives the backend and the agent. Lines are timestamped and
ANSI-stripped in the file; the terminal keeps its colours. `npm run dev` still runs vite
bare, with no log file.

There is no browser-side log: this is the dev server's output, not the app's. In the
container, nginx logs to stdout and rotation is the docker log driver's job —
`zidane-backend/docker-compose.yml` sets `max-size: 50m, max-file: 5` to match.

### Container

The image renders its nginx config at start-up, so the same build serves any deployment:

```bash
docker build -t zidane-web .
docker run -p 17000:17000 -e ZIDANE_BACKEND_URL=http://10.0.0.5:17001 zidane-web
```

`ZIDANE_WEB_PORT` (default `17000`) and `ZIDANE_BACKEND_URL` (default
`http://backend:17001`, the compose service) are the two knobs. The proxy passes
`X-Forwarded-Proto` through and forwards WebSocket upgrades, so it can sit behind a TLS
terminator unchanged.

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

## Agents

**Remove disconnected** sweeps every agent the backend reports as `OFFLINE`. It is not a
force-delete: the API refuses an agent with tasks still in flight, and a machine that
dropped mid-task is exactly the record you do not want disappearing — those are kept and
named in the result, so the count always matches what happened. `DRAINING` agents are
still connected (finishing work) and are never touched. Deleting an agent needs the admin
role or higher; the button is visible to everyone and the API reports the refusal.

## Sign-up

`/signup` creates an account and lands straight in the console — the endpoint returns the
same token pair as login, so there is no bounce back through the sign-in form. Each account
gets its own org on the backend, which is the isolation boundary for every resource, so a
new account starts empty and never sees another's fleet.

The login page offers the link only when `GET /auth/signup-available` says the server has
public sign-up enabled (`ZIDANE_ALLOW_SIGNUP`).

## Two things that shape the code

**SSE is read with `fetch` + a stream reader, not `EventSource`.** `EventSource` cannot
send an `Authorization` header, and the API is bearer-authenticated.

**A 401 triggers one shared refresh.** Refresh tokens are single-use on the backend, so
parallel refreshes would invalidate each other and sign the user out. `lib/api.ts` funnels
every concurrent 401 into one in-flight refresh and replays the original requests.

## Editing resources

Workflows, schedules, skills, scripts and config-maps are all create/edit/delete from the
console. Shared row editors live in `components/forms.tsx`; each keeps its own array of
rows rather than deriving them from the record, because deriving renumbers the rows the
moment a key is blanked and moves the caret out of the field being typed in.

Three behaviours worth knowing:

- **Deletes are two-click**, not `window.confirm` — a blocking dialog rendered away from
  the row gives no clue which one is about to go.
- **A secret's box starts blank and blank means unchanged.** The API never returns a
  sensitive config-map value, so this is the only way a form can round-trip without
  wiping every credential it could not display.
- **Script inputs/outputs keep their `label`, `default` and `required`** even though the
  form is mostly used for keys — a script imported from a hub has them, and dropping them
  on save would quietly rewrite the file git owns.

## Not built

- Drag-and-drop workflow canvas — the editor is a validated JSON/YAML pane. Validation,
  including the `depends_on` binding check, runs against the same endpoint the API and
  the assistant use.
- Saving a workflow authored as YAML (validation accepts YAML; saving needs JSON).
- Hub create/edit/delete — hubs are attached through the API; the page syncs them.
- Per-user preferences, dark/light toggle (it follows the OS), i18n.
