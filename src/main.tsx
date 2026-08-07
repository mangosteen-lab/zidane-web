import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter, Link, NavLink, Navigate, Route, Routes, useNavigate,
} from "react-router-dom";

import "./styles.css";
import {
  api, isAuthenticated, login, logout, onAuthChange, signup, signupAvailable,
} from "./lib/api";
import type { User } from "./lib/types";
import { Banner, ErrorBanner, Loading, Modal, useLoad } from "./components/common";
import Agents from "./pages/Agents";
import Chat from "./pages/Chat";
import { ExecutionDetail, Executions } from "./pages/Executions";
import Workflows from "./pages/Workflows";
import {
  ConfigMaps, Hubs, Schedules, Scripts, Skills,
} from "./pages/Resources";

const NAV = [
  { to: "/agents", label: "Agents" },
  { to: "/workflows", label: "Workflows" },
  { to: "/executions", label: "Executions" },
  { to: "/schedules", label: "Schedules" },
  { to: "/skills", label: "Skills" },
  { to: "/scripts", label: "Scripts" },
  { to: "/config-maps", label: "Config-maps" },
  { to: "/hubs", label: "Hubs" },
  { to: "/chat", label: "Assistant" },
];

function Shell() {
  const [user, setUser] = useState<User | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    api.get<User>("/users/me").then(setUser).catch(() => setUser(null));
  }, []);

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">zi<span>dane</span></div>
        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to}
                   className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
            {item.label}
          </NavLink>
        ))}
        <div className="sidebar-footer">
          <div className="who">{user?.email ?? ""}{user ? ` · ${user.role}` : ""}</div>
          <button className="sm" onClick={() => setSettingsOpen(true)}
                  style={{ width: "100%", marginBottom: 6 }}>
            Settings
          </button>
          <button className="sm" style={{ width: "100%" }}
                  onClick={() => logout().then(() => navigate("/login"))}>
            Sign out
          </button>
        </div>
      </nav>

      <main className="main">
        <Routes>
          <Route path="/" element={<Navigate to="/agents" replace />} />
          <Route path="/agents" element={<Agents />} />
          <Route path="/workflows" element={<Workflows />} />
          <Route path="/executions" element={<Executions />} />
          <Route path="/executions/:id" element={<ExecutionDetail />} />
          <Route path="/schedules" element={<Schedules />} />
          <Route path="/skills" element={<Skills />} />
          <Route path="/scripts" element={<Scripts />} />
          <Route path="/config-maps" element={<ConfigMaps />} />
          <Route path="/hubs" element={<Hubs />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="*" element={<div className="empty">Not found.</div>} />
        </Routes>
      </main>

      {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

function Settings({ onClose }: { onClose: () => void }) {
  const { data, reload } = useLoad<any>(() => api.get("/llm-config"));
  const [provider, setProvider] = useState("anthropic");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [tokens, setTokens] = useState<any[]>([]);
  const [minted, setMinted] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState("");

  useEffect(() => {
    if (data?.provider) setProvider(data.provider);
    if (data?.model) setModel(data.model);
    api.get<{ items: any[] }>("/user-tokens").then((r) => setTokens(r.items)).catch(() => {});
  }, [data]);

  async function saveLLM() {
    setError(null);
    setOk("");
    try {
      await api.put("/llm-config", { provider, model, api_key: apiKey });
      setApiKey("");
      setOk("Saved.");
      reload();
    } catch (exc) {
      setError(exc);
    }
  }

  async function testLLM() {
    setError(null);
    setOk("");
    try {
      const result = await api.post<any>("/llm-config/test");
      setOk(result.ok ? `OK — replied "${result.reply}"` : `Failed: ${result.error}`);
    } catch (exc) {
      setError(exc);
    }
  }

  async function mint() {
    const name = prompt("Token name (e.g. linux-fleet)");
    if (!name) return;
    try {
      const created = await api.post<any>("/user-tokens", { name });
      setMinted(created.token);
      setTokens(await api.get<{ items: any[] }>("/user-tokens").then((r) => r.items));
    } catch (exc) {
      setError(exc);
    }
  }

  return (
    <Modal title="Settings" onClose={onClose}>
      <ErrorBanner error={error} />
      {ok && <Banner kind="ok">{ok}</Banner>}

      <h2>LLM</h2>
      <p className="small muted">
        Used to compile skills and power the assistant. The key is write-only — it is
        encrypted at rest and never returned.
      </p>
      <div className="split">
        <div className="field">
          <label>Provider</label>
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {/* The server owns the list; a provider added there shows up here. */}
            {(data?.providers ?? ["anthropic", "openai", "azure-openai", "deepseek"])
              .filter((option: string) => option !== "stub")
              .map((option: string) => (
                <option key={option} value={option}>{option}</option>
              ))}
          </select>
        </div>
        <div className="field">
          <label>Model</label>
          <input value={model} onChange={(e) => setModel(e.target.value)}
                 placeholder="claude-opus-5" />
        </div>
      </div>
      <div className="field">
        <label>API key {data?.has_api_key && "(leave blank to keep the current one)"}</label>
        <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
      </div>
      <div className="row" style={{ marginBottom: 20 }}>
        <button className="primary" onClick={saveLLM}>Save</button>
        <button onClick={testLLM} disabled={!data?.has_api_key && !apiKey}>Test</button>
      </div>

      <h2>Agent registration tokens</h2>
      {minted && (
        <Banner kind="warn">
          Copy this now — it is shown only once:
          <div className="mono small" style={{ marginTop: 6, wordBreak: "break-all" }}>
            {minted}
          </div>
        </Banner>
      )}
      <table>
        <thead><tr><th>Name</th><th>Prefix</th><th /></tr></thead>
        <tbody>
          {tokens.map((token) => (
            <tr key={token.token_id}>
              <td>{token.name}</td>
              <td className="mono small muted">{token.prefix}…</td>
              <td>
                <button className="sm danger"
                        onClick={() => api.del(`/user-tokens/${token.token_id}`)
                          .then(() => setTokens(tokens.filter(
                            (t) => t.token_id !== token.token_id)))}>
                  Revoke
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button style={{ marginTop: 8 }} onClick={mint}>Create token</button>
    </Modal>
  );
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [canSignup, setCanSignup] = useState(false);
  const navigate = useNavigate();

  // Servers with ZIDANE_ALLOW_SIGNUP=0 get no link to a form that would only 403.
  useEffect(() => {
    signupAvailable().then(setCanSignup);
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
      navigate("/agents");
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login" onSubmit={submit}>
        <h1>zidane</h1>
        <p>Sign in to the orchestration console.</p>
        <ErrorBanner error={error} />
        <div className="field">
          {/* `required` matters: without it an empty field is submitted as "", and the
              backend's EmailStr rejects it with a 422 rather than a sign-in failure. */}
          <label>Email</label>
          <input type="email" value={email} autoFocus required autoComplete="username"
                 onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label>Password</label>
          <input type="password" value={password} required autoComplete="current-password"
                 onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button className="primary" style={{ width: "100%" }} disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        {canSignup && (
          <p className="small muted" style={{ margin: "14px 0 0", textAlign: "center" }}>
            No account? <Link to="/signup">Create one</Link>
          </p>
        )}
      </form>
    </div>
  );
}

function Signup() {
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const mismatch = confirm.length > 0 && password !== confirm;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (mismatch) return;
    setBusy(true);
    setError(null);
    try {
      // The response carries tokens, so a new account lands straight in the console
      // instead of bouncing back to a sign-in form.
      await signup(email, password, displayName);
      navigate("/agents");
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login" onSubmit={submit}>
        <h1>zidane</h1>
        <p>
          Create an account. It starts empty and private: your agents, workflows and logs
          are yours alone.
        </p>
        <ErrorBanner error={error} />
        <div className="field">
          <label>Email</label>
          <input type="email" value={email} autoFocus required autoComplete="username"
                 onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label>Display name <span className="muted">(optional)</span></label>
          <input value={displayName} autoComplete="name"
                 onChange={(e) => setDisplayName(e.target.value)} />
        </div>
        <div className="field">
          {/* minLength mirrors the backend's `Field(min_length=8)`, so the browser
              catches it before the round trip. */}
          <label>Password</label>
          <input type="password" value={password} required minLength={8}
                 autoComplete="new-password"
                 onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="field">
          <label>Confirm password</label>
          <input type="password" value={confirm} required autoComplete="new-password"
                 onChange={(e) => setConfirm(e.target.value)} />
          {mismatch && <div className="small" style={{ color: "var(--fail)" }}>
            Passwords do not match.
          </div>}
        </div>
        <button className="primary" style={{ width: "100%" }} disabled={busy || mismatch}>
          {busy ? "Creating…" : "Create account"}
        </button>
        <p className="small muted" style={{ margin: "14px 0 0", textAlign: "center" }}>
          Already have one? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </div>
  );
}

function App() {
  const [authed, setAuthed] = useState(isAuthenticated());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const off = onAuthChange(() => setAuthed(isAuthenticated()));
    setReady(true);
    return off;
  }, []);

  if (!ready) return <Loading />;
  return (
    <Routes>
      <Route path="/login" element={authed ? <Navigate to="/agents" replace /> : <Login />} />
      <Route path="/signup" element={authed ? <Navigate to="/agents" replace /> : <Signup />} />
      <Route path="*" element={authed ? <Shell /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
