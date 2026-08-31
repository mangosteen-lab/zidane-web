# Zidane Web

Zidane Web is the React operations console for the agent-first Zidane control plane.

It provides:

- email sign-up/sign-in, personal account details, and agent registration API keys;
- full-page per-agent management, editable basic information, capacity/resource telemetry, and logs;
- conversation-first chat: every message opens a topic of its own — a thread with its
  own Pi session — so replies continue one context and the main stream is the list of
  conversations rather than a single endless transcript;
- `$skill` commands in the composer, completed from the agent's installed skills and
  resolved on the agent (`$pr-fill https://github.com/owner/repo/pull/13764`);
- direct streaming chat and multi-agent rooms using `@all` or `@agent-name`, with
  agent replies rendered as Markdown and the transcript rebuilt from stored agent
  events, so leaving and reopening the panel keeps the conversation; direct chat is one
  continuing Pi session per agent, resettable from the panel;
- separate agent-owned model and knowledge sections, including OpenAI API-key and
  OpenAI Codex ChatGPT Plus/Pro subscription authentication, and custom endpoints;
- memory, knowledge connectors, and row-based editing for both config maps and
  key/value secrets, including which agents each one is visible to;
- an account-level Skills section for reusable `SKILL.md` files and the agents each one
  is shared with;
- per-agent Skills, Config, and Secrets CRUD, including multi-select import from the
  account skills, config maps, and secrets shared with that agent, and an account sync
  that refreshes the imported copies and drops the revoked ones;
- per-agent export and validate/merge/replace import.

There are no workflow, scheduler, job, task, or hub screens.

## Design

The console is built from one shared design system — tokens, components, and the rules
for using them are written down in [docs/ui-style-guide.md](docs/ui-style-guide.md).
Read it before adding a screen: pages compose `src/components/ui.tsx` and the primitives
in `src/styles.css` rather than styling themselves.

## Development

Node.js 22.23 or newer is recommended.

```bash
make install
make dev
```

The dev server listens on port 17000 and proxies `/api` and `/ws/agent` to the backend.
Use `make start` to build the UI and run it as a foreground standalone preview process.
Settings can be placed in `.env.local` or supplied inline, for example
`ZIDANE_WEB_PORT=18000 make start`. The nginx image remains the production deployment
path.
Run all checks with:

```bash
make check
```

Environment variables for the dev and preview servers:

| Variable | Default | Purpose |
| --- | --- | --- |
| `ZIDANE_WEB_HOST` | `0.0.0.0` | Bind address |
| `ZIDANE_WEB_PORT` | `17000` | Listen port |
| `ZIDANE_WEB_ALLOWED_HOSTS` | `*` | Comma-separated Vite host allowlist |
| `ZIDANE_BACKEND_URL` | `http://127.0.0.1:17001` | API/WebSocket proxy target |
| `ZIDANE_WEB_HMR_HOST` | unset | Public HMR host behind a proxy |
| `ZIDANE_WEB_HMR_PORT` | unset | Public HMR port behind a proxy |
| `ZIDANE_WEB_HMR_PROTOCOL` | unset | `ws` or `wss` for HMR |

## Container

The production image builds static assets and serves them from nginx. Its startup
template proxies API and agent WebSocket traffic, permits archives up to 150 MiB at the
proxy boundary, and adds CSP, frame, MIME, referrer, and permissions headers.

```bash
docker build -t zidane-web .
docker run -p 17000:17000 \
  -e ZIDANE_BACKEND_URL=http://zidane-backend:17001 \
  zidane-web
```

Terminate TLS in front of nginx for public deployments. Browser tokens are kept in local
storage; concurrent 401 responses share one rotating refresh request.
