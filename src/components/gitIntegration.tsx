/**
 * Git integration: the account's skills, config maps and knowledge in a repository.
 *
 * Laid out as the workflow it is — configure, check, import, export — rather than as one
 * long form. The state everybody opens the dialog to read (is it connected, what did it
 * last do) sits in the header, which does not scroll; the four cards below are the
 * things you can act on, in the order you would do them.
 *
 * Import and export are parallel operations, so above a certain width they sit side by
 * side. They are the two halves of the same idea and reading them as a sequence made
 * export feel like a step that came after import rather than an alternative to it.
 *
 * The stored token is never sent back to the browser: a blank field on a connected
 * repository means "keep what you have".
 */

import { type ReactNode, useEffect, useState } from "react";
import { api } from "../lib/api";
import { exactTime, formatStamp, plural } from "../lib/format";
import { CopyButton, IconButton, MenuItem, OverflowMenu } from "./controls";
import { Icon } from "./icons";
import { useToast } from "./toast";
import { Badge, Banner, ErrorNotice, Field, Modal, SectionHeader, Spinner, StatusBadge, useConfirm } from "./ui";

export type RepositorySync = { at: number; branch: string };
export type SkillRepository = {
  url: string; provider: string; visibility: "public" | "private"; default_branch: string;
  token_configured: boolean; last_export: RepositorySync | null; last_import: RepositorySync | null; updated_at: number;
};
type BranchList = { default_branch: string; branches: string[] };
type PullCounts = { created: number; updated: number };
type PullResult = { branch: string; counts: { skills: PullCounts; config_maps: PullCounts; knowledge: PullCounts }; items: Array<{ kind: string; name: string; outcome: string; unset_secrets?: string[] }> };
type SyncOutcome = { kind: "push" | "pull"; skills: string; configs: string; knowledge: string; branch: string; note?: string };
type Busy = "" | "save" | "push" | "pull" | "test";

/** Inline so the CSP never has to allow an external asset. */
export function GitHubMark() {
  return <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>;
}

const TOKEN_HELP: Record<string, { href: string; steps: string }> = {
  github: {
    href: "https://github.com/settings/personal-access-tokens",
    steps: "Fine-grained token with Contents: Read and write on this repository.",
  },
  gitlab: {
    href: "https://gitlab.com/-/user_settings/personal_access_tokens",
    steps: "Personal access token with the api scope, or read_repository plus write_repository.",
  },
};

/** `owner/repo` from a clone URL, for a control that should not print a whole URL. */
export function repositoryLabel(url: string): string {
  const path = String(url ?? "").replace(/\.git$/, "").split("/").filter(Boolean);
  return path.length >= 2 ? path.slice(-2).join("/") : "";
}

/** One line of the connection grid. */
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="detail-field">
    <small>{label}</small>
    <div className="detail-value">{children}</div>
  </div>;
}

/** A sync that may never have happened, which is a state rather than a missing value. */
function LastSync({ entry }: { entry?: RepositorySync | null }) {
  if (!entry) return <span className="muted">Never</span>;
  return <span title={exactTime(entry.at)}>
    {formatStamp(entry.at)} · <code className="mono">{entry.branch}</code>
  </span>;
}

/** What the template puts in a new repository, and where it comes from. */
const TEMPLATE_URL = "https://github.com/mangosteen-lab/zidane-resource";

type CreatedRepository = SkillRepository & { full_name: string };

/**
 * Make the repository instead of asking for one that already exists.
 *
 * The hard part of this integration was never the token: it was knowing that a branch
 * wants `skills/`, `config-maps/` and `knowledge/` laid out a particular way, which
 * people found out by exporting into an empty repository and reading what came back.
 * The template is that knowledge as files, and this copies it into a repository of
 * their own — private, connected, and with an example of each kind already in it.
 *
 * It asks for a token here rather than reusing the one in the form behind it, because
 * they are not the same permission: committing to a repository needs Contents, and
 * creating one needs Administration. A token that can do the first is routinely unable
 * to do the second, and silently reusing it would fail at the confusing end.
 */
function CreateFromTemplate({ onCreated, onClose }: {
  onCreated: (created: CreatedRepository) => void; onClose: () => void;
}) {
  const [name, setName] = useState("zidane-resources");
  const [owner, setOwner] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function create() {
    setBusy(true); setError(null);
    try {
      onCreated(await api.post<CreatedRepository>("/skill-repository/from-template", {
        name: name.trim(), owner: owner.trim(), token: token.trim(), private: true,
      }));
    } catch (exception) { setError(exception); } finally { setBusy(false); }
  }

  return <Modal
    title="Create a resource repository"
    description={<>A private repository on GitHub, copied from <a href={TEMPLATE_URL} target="_blank" rel="noreferrer">the template</a> and connected to this account.</>}
    width="md"
    onClose={onClose}
    footer={<>
      <button className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn-primary" onClick={create} disabled={busy || !name.trim() || !token.trim()}>
        {busy ? <><Spinner /> Creating…</> : "Create repository"}
      </button>
    </>}
  >
    <ErrorNotice error={error} />
    <div className="form-grid">
      <Field label="Repository name" help="Letters, digits, dot, dash and underscore.">
        <input value={name} onChange={(event) => setName(event.target.value)} spellCheck={false} autoFocus />
      </Field>
      <Field label="Owner" help="Blank creates it under the token’s own account. Otherwise an organization it may create repositories in.">
        <input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder="your-org (optional)" spellCheck={false} />
      </Field>
      <Field
        label="GitHub token"
        wide
        help={<>Creating a repository needs more than committing to one. A <b>fine-grained</b> token needs <b>Administration</b> and <b>Contents</b> both Read and write, with repository access set to <b>All repositories</b> — one limited to selected repositories cannot cover a repository that does not exist yet. A <b>classic</b> token needs the <code>repo</code> scope. <a href="https://github.com/settings/tokens" target="_blank" rel="noreferrer">Open token settings</a>.</>}
      >
        <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="Paste the token" autoComplete="new-password" />
      </Field>
    </div>
    <p className="muted small">
      It starts with the template’s files — an example skill, config map and knowledge
      article — and none of its history. The token is stored the same way the settings
      behind this store one, and is what the export and import use afterwards.
    </p>
  </Modal>;
}

export function GitIntegration({ skills, maps, articles, reload, onStatus }: {
  skills: number; maps: number; articles: number; reload: () => void;
  onStatus?: (repository: SkillRepository | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [repository, setRepository] = useState<SkillRepository | null>(null);
  const [url, setUrl] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("private");
  const [token, setToken] = useState("");
  const [branches, setBranches] = useState<BranchList | null>(null);
  const [pushBranch, setPushBranch] = useState("");
  const [pullBranch, setPullBranch] = useState("");
  const [message, setMessage] = useState("");
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const [tested, setTested] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<Busy>("");
  const [error, setError] = useState<unknown>(null);
  const toast = useToast();
  const confirm = useConfirm(setError);

  const connected = Boolean(repository?.url) && (repository?.visibility === "public" || Boolean(repository?.token_configured));
  // Reading a public repository needs no token; committing to one always does. Without
  // this the export button is live on a connection that cannot possibly write, and the
  // provider answers the attempt with a 401 that reads as a token being rejected.
  const canExport = connected && Boolean(repository?.token_configured);
  const provider = repository?.provider || (url.includes("gitlab") ? "gitlab" : "github");
  const help = TOKEN_HELP[provider] ?? TOKEN_HELP.github;
  const attention = Boolean(repository?.url) && !connected;
  const label = repositoryLabel(repository?.url ?? "");
  const dirty = Boolean(repository) && (url.trim() !== repository?.url || visibility !== repository?.visibility || Boolean(token.trim()));

  async function load() {
    try {
      const result = await api.get<SkillRepository>("/skill-repository");
      setRepository(result); setUrl(result.url); setVisibility(result.visibility || "private");
      // The page shows when it last synced; this is the only fetch of it either way.
      onStatus?.(result);
    } catch (exception) { setError(exception); }
  }
  useEffect(() => { void load(); }, []);

  /** Listing branches is the connection test: it authenticates and reads the project. */
  async function loadBranches(explicit = false) {
    if (explicit) { setBusy("test"); setError(null); setTested(false); }
    try {
      const result = await api.get<BranchList>("/skill-repository/branches");
      setBranches(result);
      setPullBranch((current) => current || result.default_branch);
      if (explicit) setTested(true);
    } catch (exception) {
      // Surface the reason. Swallowing it here reads as "no branches found", which
      // is indistinguishable from an empty repository and hides the real fault.
      setBranches({ default_branch: "", branches: [] });
      setError(exception);
    } finally {
      if (explicit) setBusy("");
    }
  }
  // The branch list steers both halves, so fetch it as soon as there is a connection.
  useEffect(() => {
    if (!open || !connected || branches) return;
    void loadBranches();
  }, [open, connected, branches]);

  async function run(job: Busy, work: () => Promise<SyncOutcome | null>) {
    setBusy(job); setError(null); setOutcome(null);
    try { setOutcome(await work()); } catch (exception) { setError(exception); } finally { setBusy(""); }
  }

  const save = () => run("save", async () => {
    // A null token keeps the stored one; an empty string on a public repo clears it.
    const keep = repository?.token_configured && !token.trim();
    const saved = await api.put<SkillRepository>("/skill-repository", { url, visibility, token: keep ? null : token.trim() });
    setRepository(saved); setToken(""); setBranches(null); setTested(false);
    onStatus?.(saved);
    toast("Repository settings saved");
    return null;
  });

  const push = () => run("push", async () => {
    const result = await api.post<{ skills: number; config_maps: number; knowledge: number; branch: string }>(
      "/account/export", { branch: pushBranch.trim(), message: message.trim() || undefined });
    setBranches(null); await load();
    toast(<>Exported to <b>{result.branch}</b></>);
    return {
      kind: "push", branch: result.branch,
      skills: plural(result.skills, "skill"),
      configs: plural(result.config_maps, "config map"),
      knowledge: plural(result.knowledge, "article"),
    };
  });

  const pull = () => run("pull", async () => {
    const result = await api.post<PullResult>("/account/import", { branch: pullBranch });
    reload(); await load();
    const unset = [...new Set(result.items.flatMap((item) => item.unset_secrets ?? []))];
    // A skipped item is in neither count, so without this the branch would look like it
    // imported cleanly while something on it was quietly left behind.
    const skipped = result.items.filter((item) => item.outcome === "conflict").map((item) => item.name);
    const describe = (part: PullCounts) => `${part.created} added, ${part.updated} updated`;
    const notes = [
      skipped.length ? `Skipped, a different ${skipped.length === 1 ? "item" : "items"} here already owns the name: ${skipped.join(", ")}` : "",
      unset.length ? `Secret values still to set: ${unset.join(", ")}` : "",
    ].filter(Boolean);
    toast(<>Imported from <b>{result.branch}</b></>);
    return {
      kind: "pull", branch: result.branch,
      skills: describe(result.counts.skills),
      configs: describe(result.counts.config_maps),
      knowledge: describe(result.counts.knowledge),
      note: notes.join(" · ") || undefined,
    };
  });

  function disconnect() {
    confirm.ask({
      title: "Disconnect this repository?",
      name: label || repository?.url,
      blurb: "The stored access token is deleted and syncing stops. Nothing in the repository itself changes, and nothing here is removed.",
      confirm: "Disconnect",
      run: async () => {
        await api.del("/skill-repository");
        setRepository(null); setUrl(""); setToken(""); setBranches(null); setOutcome(null); setTested(false);
        onStatus?.(null);
        toast("Repository disconnected");
      },
    });
  }

  /** The state of the connection, in the header, where it does not scroll away. */
  const summary = <span className="git-summary">
    {connected ? <StatusBadge tone="ok" label="Connected" />
      : attention ? <StatusBadge tone="warn" label="Needs a token" />
        : <StatusBadge tone="neutral" label="Not connected" />}
    {repository?.url && <>
      <Badge tone="neutral">{provider === "gitlab" ? "GitLab" : "GitHub"}</Badge>
      <Badge tone="neutral">{repository.visibility === "public" ? "Public" : "Private"}</Badge>
      <span className="git-summary-repo mono" title={repository.url}>{label || repository.url}</span>
      <CopyButton value={repository.url} label="Copy repository URL" size="sm" />
    </>}
  </span>;

  return <>
    <button
      className="btn-secondary git-button"
      onClick={() => setOpen(true)}
      title={label
        ? `${label}${repository?.provider ? ` · ${repository.provider}` : ""}${attention ? " — a token is needed to reach it" : ""}`
        : "Keep skills, config maps and knowledge in a Git repository"}
    >
      <GitHubMark />
      {connected ? "Git connected" : attention ? "Git needs attention" : "Configure Git"}
      {connected && <span className="dot tone-ok" />}
      {attention && <span className="dot tone-warn" />}
    </button>

    {open && <Modal
      title="Git integration"
      description={<>
        Keep this account&rsquo;s skills, config maps and knowledge in a repository.
        {summary}
      </>}
      width="xl"
      onClose={() => setOpen(false)}
      footer={<button className="btn-secondary" onClick={() => setOpen(false)}>Close</button>}
    >
      <ErrorNotice error={error} />

      <section className="modal-section">
        <div className="spread">
          <SectionHeader level={3} title="Repository settings" description="GitHub, GitLab, or a self-hosted instance of either." />
          {repository?.url && <OverflowMenu label="More repository actions">
            <MenuItem icon="trash" danger onClick={disconnect}>Disconnect…</MenuItem>
          </OverflowMenu>}
        </div>

        <div className="form-grid">
          <Field label="Repository URL" wide>
            <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://github.com/owner/repo" spellCheck={false} />
          </Field>
          <Field label="Visibility" help={visibility === "public" ? "Read without a token. A commit still needs one." : "A token is needed to read and to write."}>
            <select value={visibility} onChange={(event) => setVisibility(event.target.value as "public" | "private")}>
              <option value="private">Private</option>
              <option value="public">Public</option>
            </select>
          </Field>
          <Field
            label={<>Access token {repository?.token_configured && <Badge tone="ok" className="badge-inline">Stored</Badge>}</>}
            help={<>{help.steps} <a href={help.href} target="_blank" rel="noreferrer">Open token settings</a>.</>}
          >
            <input
              type="password" value={token} onChange={(event) => setToken(event.target.value)}
              placeholder={repository?.token_configured ? "Leave blank to keep the stored token" : "Paste the token"}
              autoComplete="new-password"
            />
          </Field>
        </div>

        <div className="row">
          <button className="btn-primary" onClick={save} disabled={busy !== "" || !url.trim()}>
            {busy === "save" ? <><Spinner /> Saving…</> : "Save settings"}
          </button>
          {/* Only while there is nothing configured. Offered beside a working
              connection it reads as a way to replace it, which it is not: it makes a
              second repository and quietly points the account at the empty one. */}
          {!repository?.url && <button className="btn-secondary" onClick={() => setCreating(true)} disabled={busy !== ""}>
            <Icon name="plus" /> Create one from the template
          </button>}
          <button className="btn-secondary" onClick={() => void loadBranches(true)} disabled={busy !== "" || !connected || dirty} title={dirty ? "Save the settings first" : undefined}>
            {busy === "test" ? <><Spinner /> Testing…</> : <><Icon name="pulse" /> Test connection</>}
          </button>
          {tested && !error && <span className="git-tested"><Icon name="check" /> Reached it — {plural(branches?.branches.length ?? 0, "branch", "branches")}</span>}
        </div>
      </section>

      <section className="modal-section">
        <SectionHeader level={3} title="Connection" description="What is stored, and what it last did." />
        <div className="detail-grid">
          <Detail label="Default branch">
            {branches?.default_branch ? <code className="mono">{branches.default_branch}</code>
              : connected ? <span className="muted">Checking…</span> : <span className="muted">—</span>}
          </Detail>
          <Detail label="Branches">
            {branches ? (branches.branches.length || <span className="muted">None found</span>) : connected ? <span className="muted">Checking…</span> : <span className="muted">—</span>}
          </Detail>
          <Detail label="Last import"><LastSync entry={repository?.last_import} /></Detail>
          <Detail label="Last export"><LastSync entry={repository?.last_export} /></Detail>
        </div>
      </section>

      <div className="git-flows">
        <section className="modal-section">
          <SectionHeader level={3} title="Import from repository" description="Reads the branch into this account." />
          <p className="field-help">
            The branch wins for anything it holds. Nothing here is deleted, and a secret value keeps whatever is already stored.
          </p>
          <Field label="Remote branch">
            <div className="value-row">
              <select value={pullBranch} onChange={(event) => setPullBranch(event.target.value)} disabled={!connected || !branches?.branches.length}>
                {(branches?.branches ?? []).map((name) => <option key={name} value={name}>{name}{name === branches?.default_branch ? " (default)" : ""}</option>)}
                {!branches?.branches.length && <option value="">No branches found</option>}
              </select>
              <IconButton
                icon="refresh"
                label="Refresh branches"
                disabled={!connected || busy !== ""}
                busy={connected && !branches}
                onClick={() => setBranches(null)}
              />
            </div>
          </Field>
          <button className="btn-primary" onClick={pull} disabled={!connected || busy !== "" || !pullBranch}>
            {busy === "pull" ? <><Spinner /> Importing…</> : <><Icon name="download" /> Import from branch</>}
          </button>
        </section>

        <section className="modal-section">
          <SectionHeader level={3} title="Export to repository" description="Commits this account onto the branch." />
          <p className="field-help">
            {plural(skills, "skill")}, {plural(maps, "config map")} and {plural(articles, "article")}.
            A secret value goes by <b>name only</b> — its value stays here.
          </p>
          {connected && !canExport && <Banner tone="warn">
            This repository is public, so it reads without a token — but a commit never does.
            Add an access token above to export.
          </Banner>}
          <Field label="Git branch" help={`Created from ${branches?.default_branch || "the default branch"} if it does not exist yet.`}>
            <input list="repo-branches" value={pushBranch} onChange={(event) => setPushBranch(event.target.value)} disabled={!canExport} placeholder="new branch, or pick an existing one" spellCheck={false} />
            <datalist id="repo-branches">{(branches?.branches ?? []).map((name) => <option key={name} value={name} />)}</datalist>
          </Field>
          <Field label={<>Commit message <span className="muted">(optional)</span></>}>
            <input value={message} onChange={(event) => setMessage(event.target.value)} disabled={!canExport} placeholder="Export Zidane account resources" />
          </Field>
          <button className="btn-primary" onClick={push} disabled={!canExport || busy !== "" || !pushBranch.trim() || (!skills && !maps && !articles)}>
            {busy === "push" ? <><Spinner /> Exporting…</> : <><Icon name="upload" /> Export to branch</>}
          </button>
        </section>
      </div>

      {outcome && <Banner tone={outcome.note ? "warn" : "ok"}>
        <div className="repo-outcome">
          <b>{outcome.kind === "push" ? "Exported to" : "Imported from"} {outcome.branch}</b>
          <span>Skills: {outcome.skills}</span>
          <span>Config maps: {outcome.configs}</span>
          <span>Knowledge: {outcome.knowledge}</span>
          {outcome.note && <span>{outcome.note}</span>}
        </div>
      </Banner>}
      {confirm.dialog}
    </Modal>}

    {creating && <CreateFromTemplate
      onClose={() => setCreating(false)}
      onCreated={(created) => {
        setCreating(false);
        // Connected already — the route stores the settings as part of creating it, so
        // there is nothing left to save and nothing to type in twice.
        setRepository(created); setUrl(created.url); setVisibility(created.visibility);
        setToken(""); setBranches(null); setTested(false); setError(null);
        onStatus?.(created);
        toast(<>Created <b>{created.full_name}</b> and connected it</>);
      }}
    />}
  </>;
}
