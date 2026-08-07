import { useState } from "react";
import { api } from "../lib/api";
import type { ConfigMap, Hub, Schedule, Script, Skill } from "../lib/types";
import {
  Banner, Empty, ErrorBanner, Loading, Modal, Since, useLoad,
} from "../components/common";
import { HubPicker, hubName, useHubs, withHub } from "../components/hubs";
import {
  ConfirmButton, EntryRows, IOParamRows, KeyValueRows, type Entry, type IOParam,
} from "../components/forms";

const SCRIPT_TYPES = ["shell", "python", "powershell", "bat", "ruby", "perl"];

/* ------------------------------------------------------------------ hubs */

export function Hubs() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Hub[] }>("/hubs"));
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<Hub | "new" | null>(null);
  const [exporting, setExporting] = useState<Hub | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  async function importHub(hub: Hub) {
    setBusy(hub.hub_id);
    setResult(null);
    setActionError(null);
    try {
      const body = await api.post<{ counts: Record<string, number> }>(
        `/hubs/${hub.hub_id}/import`);
      const counts = Object.entries(body.counts ?? {})
        .map(([action, n]) => `${n} ${action}`).join(", ");
      setResult(`Import of ${hub.name}: ${counts || "nothing to do"}`);
      reload();
    } catch (exc) {
      setActionError(exc);
    } finally {
      setBusy("");
    }
  }

  async function exportHub(hub: Hub, folderPath: string) {
    setBusy(hub.hub_id);
    setResult(null);
    setActionError(null);
    try {
      const body = await api.post<{ counts: Record<string, number> }>(
        `/hubs/${hub.hub_id}/export`, {
          message: "chore: export from zidane", folder_path: folderPath,
        });
      const counts = Object.entries(body.counts ?? {})
        .map(([action, n]) => `${n} ${action}`).join(", ");
      setResult(`Export of ${hub.name}: ${counts || "nothing to do"}`);
      setExporting(null);
      reload();
    } catch (exc) {
      setActionError(exc);
    } finally {
      setBusy("");
    }
  }

  async function remove(hub: Hub) {
    setActionError(null);
    try {
      await api.del(`/hubs/${hub.hub_id}`);
      setResult(`Removed hub ${hub.name}. Its imported objects were kept.`);
      reload();
    } catch (exc) {
      setActionError(exc);
    }
  }

  const items = data?.items ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Hubs</h1>
          <div className="sub">
            Git repositories holding scripts, skills, workflows and config-maps.
            Lower priority wins when a bare name resolves in more than one.
          </div>
        </div>
        <button className="primary" onClick={() => setEditing("new")}>Add hub</button>
      </div>

      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {result && <Banner kind="ok">{result}</Banner>}

      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No hubs attached.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Source</th><th>Priority</th>
                <th>Last import</th><th>Last export</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((hub) => (
                <tr key={hub.hub_id}>
                  <td>
                    {hub.name}
                    {hub.read_only && <span className="chip">read-only</span>}
                  </td>
                  <td className="small mono muted">
                    {hub.hub_id === "local"
                      ? "built-in"
                      : hub.provider === "folder"
                        ? hub.folder_path
                        : `${hub.repo}@${hub.branch}`}
                  </td>
                  <td className="small muted">{hub.priority}</td>
                  <td className="small muted"><Since at={hub.last_import_at} /></td>
                  <td className="small muted"><Since at={hub.last_export_at} /></td>
                  <td>
                    <div className="row">
                      {hub.hub_id !== "local" && (
                        <ConfirmButton
                          label="Import"
                          confirmLabel="Overwrite objects?"
                          disabled={busy === hub.hub_id}
                          onConfirm={() => importHub(hub)}
                        />
                      )}
                      <button className="sm" disabled={busy === hub.hub_id}
                              onClick={() => setExporting(hub)}>
                        Export
                      </button>
                      {hub.hub_id !== "local" && (
                        <>
                          <button className="sm" onClick={() => setEditing(hub)}>Edit</button>
                          <ConfirmButton label="Remove" confirmLabel="Really remove?"
                                         onConfirm={() => remove(hub)} />
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small muted">
        Reimport replaces every object assigned to that hub, including unexported edits
        and new objects. Secret config-map values remain in the backend.
      </p>
      {editing && (
        <HubEditor
          hub={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
      {exporting && (
        <ExportHubDialog
          hub={exporting}
          busy={busy === exporting.hub_id}
          onClose={() => setExporting(null)}
          onExport={(path) => exportHub(exporting, path)}
        />
      )}
    </>
  );
}

function HubEditor({
  hub, onClose, onSaved,
}: {
  hub: Hub | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isUrl = Boolean(hub?.repo && (
    hub.repo.includes("://") || (hub.repo.includes("@") && hub.repo.includes(":"))));
  const [name, setName] = useState(hub?.name ?? "");
  const [provider, setProvider] = useState<string>(
    hub?.provider === "gitlab" || (hub?.provider === "github" && isUrl)
      ? "git" : hub?.provider ?? "git");
  const [repo, setRepo] = useState(hub?.repo ?? "");
  const [folderPath, setFolderPath] = useState(hub?.folder_path ?? "");
  const [branch, setBranch] = useState(hub?.branch ?? "main");
  const [rootPath, setRootPath] = useState(hub?.root_path ?? "");
  const [priority, setPriority] = useState(hub?.priority ?? 100);
  const [readOnly, setReadOnly] = useState(hub?.read_only ?? false);
  const [token, setToken] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = {
      name, provider, repo, folder_path: folderPath, branch,
      root_path: rootPath, priority: Number(priority), read_only: readOnly,
    };
    if (token) body.token = token;
    try {
      if (hub) await api.patch(`/hubs/${hub.hub_id}`, body);
      else await api.post("/hubs", body);
      onSaved();
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  const valid = name.trim() && (provider === "folder" ? folderPath.trim() : repo.trim());

  return (
    <Modal title={hub ? `Edit ${hub.name}` : "Add hub"} onClose={onClose}>
      <ErrorBanner error={error} />
      <div className="split">
        <div className="field">
          <label>Name</label>
          <input value={name} placeholder="team-hub"
                 onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label>Source</label>
          <select value={provider} onChange={(event) => setProvider(event.target.value)}>
            <option value="git">Git URL (GitHub or GitLab)</option>
            <option value="folder">Local folder</option>
            <option value="github">GitHub API (owner/repo)</option>
          </select>
        </div>
      </div>

      {provider === "folder" ? (
        <div className="field">
          <label>Folder path</label>
          <input className="mono" value={folderPath} placeholder="/srv/zidane/hubs/team"
                 onChange={(event) => setFolderPath(event.target.value)} />
        </div>
      ) : (
        <>
          <div className="field">
            <label>{provider === "github" ? "Repository" : "Repository URL"}</label>
            <input className="mono" value={repo}
                   placeholder={provider === "github"
                     ? "owner/repository"
                     : "ssh://git@example.com:2222/group/repository.git"}
                   onChange={(event) => setRepo(event.target.value)} />
          </div>
          <div className="split">
            <div className="field">
              <label>Branch</label>
              <input className="mono" value={branch}
                     onChange={(event) => setBranch(event.target.value)} />
            </div>
            <div className="field">
              <label>Root path</label>
              <input className="mono" value={rootPath} placeholder="optional/subdirectory"
                     onChange={(event) => setRootPath(event.target.value)} />
            </div>
          </div>
          {provider === "github" && (
            <div className="field">
              <label>Access token {hub?.has_token && "(leave blank to keep current)"}</label>
              <input type="password" value={token}
                     onChange={(event) => setToken(event.target.value)} />
            </div>
          )}
        </>
      )}

      <div className="field">
        <label>Priority</label>
        <input type="number" value={priority}
               onChange={(event) => setPriority(Number(event.target.value))} />
      </div>
      <label className="row small" style={{ gap: 6, marginBottom: 12 }}>
        <input type="checkbox" checked={readOnly}
               onChange={(event) => setReadOnly(event.target.checked)} />
        Read-only
      </label>
      <button className="primary" disabled={busy || !valid} onClick={save}>
        {busy ? "Saving…" : "Save"}
      </button>
    </Modal>
  );
}

function ExportHubDialog({
  hub, busy, onClose, onExport,
}: {
  hub: Hub;
  busy: boolean;
  onClose: () => void;
  onExport: (path: string) => void;
}) {
  const [path, setPath] = useState("");
  return (
    <Modal title={`Export ${hub.name}`} onClose={onClose}>
      <div className="field">
        <label>Destination folder</label>
        <input className="mono" autoFocus value={path} placeholder="/tmp/zidane-hubs/team"
               onChange={(event) => setPath(event.target.value)} />
      </div>
      <button className="primary" disabled={busy || !path.trim()}
              onClick={() => onExport(path.trim())}>
        {busy ? "Exporting…" : "Export"}
      </button>
    </Modal>
  );
}

/* --------------------------------------------------------------- scripts */

export function Scripts() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Script[] }>("/scripts"));
  const [editing, setEditing] = useState<Script | "new" | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { data: hubData } = useHubs();
  const items = data?.items ?? [];

  async function remove(script: Script) {
    setActionError(null);
    try {
      await api.del(`/scripts/${script.script_id}`);
      reload();
    } catch (exc) {
      setActionError(exc);
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Scripts</h1>
        <button className="primary" onClick={() => setEditing("new")}>New script</button>
      </div>
      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No scripts yet.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Type</th><th>Requires</th>
                <th>Inputs</th><th>Outputs</th><th>Hub</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((script) => (
                <tr key={script.script_id}>
                  <td className="mono clickable" onClick={() => setEditing(script)}>
                    {script.name}
                  </td>
                  <td className="small muted">{script.script_type_name}</td>
                  <td>
                    {Object.entries(script.required_labels ?? {}).map(([k, v]) => (
                      <span className="chip" key={k}>{k}={v}</span>
                    ))}
                  </td>
                  <td className="small muted">
                    {script.inputs.map((i) => i.key).join(", ") || "—"}
                  </td>
                  <td className="small muted">
                    {script.outputs.map((o) => o.key).join(", ") || "—"}
                  </td>
                  <td className="small muted">
                    {hubName(hubData?.items ?? [], script.hub_id)}
                  </td>
                  <td>
                    <div className="row">
                      <button className="sm" onClick={() => setEditing(script)}>Edit</button>
                      <ConfirmButton onConfirm={() => remove(script)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <ScriptEditor
          script={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </>
  );
}

function ScriptEditor({
  script, onClose, onSaved,
}: {
  script: Script | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(script?.name ?? "");
  const [scriptType, setScriptType] = useState(script?.script_type_name ?? "shell");
  const [description, setDescription] = useState(script?.description ?? "");
  const [content, setContent] = useState(script?.content ?? "");
  const [timeout, setTimeoutValue] = useState(script?.default_timeout ?? 1800);
  const [labels, setLabels] = useState<Record<string, string>>(script?.required_labels ?? {});
  const [inputs, setInputs] = useState<IOParam[]>(script?.inputs ?? []);
  const [outputs, setOutputs] = useState<IOParam[]>(script?.outputs ?? []);
  const [hubId, setHubId] = useState(script?.hub_id ?? "local");
  const [checked, setChecked] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setError(null);
    setChecked(null);
    try {
      const result = await api.post<any>("/scripts/check",
                                         { script_type: scriptType, content });
      setChecked(result.checked
        ? (result.ok ? "Syntax OK." : `Line ${result.line}: ${result.message ?? "invalid"}`)
        : result.message);
    } catch (exc) {
      setError(exc);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    const body = {
      name, content, script_type: scriptType, description,
      inputs, outputs, required_labels: labels, default_timeout: Number(timeout) || 1800,
    };
    try {
      if (script) await api.put(`/scripts/${script.script_id}`, body);
      else await api.post(withHub("/scripts", hubId), body);
      onSaved();
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={script ? `Edit ${script.name}` : "New script"} onClose={onClose}>
      <ErrorBanner error={error} />
      {checked && <Banner kind={checked.startsWith("Syntax OK") ? "ok" : "warn"}>{checked}</Banner>}

      {!script && <HubPicker value={hubId} onChange={setHubId} />}

      <div className="split">
        <div className="field">
          <label>Name</label>
          <input className="mono" value={name} placeholder="build.sh"
                 onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label>Type</label>
          <select value={scriptType} onChange={(e) => setScriptType(e.target.value)}>
            {SCRIPT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </div>
      </div>

      <div className="field">
        <label>Description</label>
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>

      <div className="field">
        <label>Content</label>
        <textarea rows={14} className="mono" value={content}
                  onChange={(e) => setContent(e.target.value)} />
      </div>

      <div className="field">
        <label>Required labels <span className="muted small">
          — a step lands only on agents that satisfy these</span></label>
        <KeyValueRows initial={labels} onChange={setLabels}
                      keyPlaceholder="os" valuePlaceholder="linux" />
      </div>

      <div className="field">
        <label>Inputs</label>
        <IOParamRows initial={inputs} onChange={setInputs} />
      </div>

      <div className="field">
        <label>Outputs <span className="muted small">
          — set at run time with <span className="mono">@zidane:set KEY=value</span></span></label>
        <IOParamRows initial={outputs} onChange={setOutputs} withDetails={false} />
      </div>

      <div className="field">
        <label>Default timeout (seconds)</label>
        <input type="number" min={1} value={timeout}
               onChange={(e) => setTimeoutValue(Number(e.target.value))} />
      </div>

      <div className="row">
        <button onClick={check}>Check syntax</button>
        <button className="primary" disabled={busy || !name.trim()} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- skills */

const SKILL_TEMPLATE = `---
name: my-skill
description: What this does, in one line.
mode: compiled          # compiled | dynamic
required_labels:
  os: linux
timeout: 1800
---

Describe the job in plain language. The compiler turns this into a reviewable plan of
steps, once per content hash — not on every run.
`;

export function Skills() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Skill[] }>("/skills"));
  const [open, setOpen] = useState<Skill | null>(null);
  const [editing, setEditing] = useState<Skill | "new" | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { data: hubData } = useHubs();
  const items = data?.items ?? [];

  async function remove(skill: Skill) {
    setActionError(null);
    try {
      await api.del(`/skills/${skill.skill_id}`);
      reload();
    } catch (exc) {
      setActionError(exc);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Skills</h1>
          <div className="sub">
            Markdown descriptions the LLM compiles into a reviewable plan of scripts.
            Compilation happens once per content hash, not on every run.
          </div>
        </div>
        <button className="primary" onClick={() => setEditing("new")}>New skill</button>
      </div>
      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No skills yet.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Description</th><th>Mode</th><th>Requires</th>
                <th>Hub</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((skill) => (
                <tr key={skill.skill_id}>
                  <td>{skill.name}</td>
                  <td className="small muted">{skill.description}</td>
                  <td className="small muted">{skill.frontmatter?.mode}</td>
                  <td>
                    {Object.entries(skill.frontmatter?.required_labels ?? {}).map(
                      ([k, v]) => <span className="chip" key={k}>{k}={v}</span>)}
                  </td>
                  <td className="small muted">
                    {hubName(hubData?.items ?? [], skill.hub_id)}
                  </td>
                  <td>
                    <div className="row">
                      <button className="sm" onClick={() => setOpen(skill)}>Plan</button>
                      <button className="sm" onClick={() => setEditing(skill)}>Edit</button>
                      <ConfirmButton onConfirm={() => remove(skill)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <PlanPanel skill={open} onClose={() => { setOpen(null); reload(); }} />}
      {editing && (
        <SkillEditor
          skill={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </>
  );
}

function SkillEditor({
  skill, onClose, onSaved,
}: {
  skill: Skill | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  // The list endpoint returns the parsed record; only the single-skill endpoint renders
  // the markdown back, and that is what round-trips to git.
  const { data, error: loadError } = useLoad<Skill | null>(
    () => (skill ? api.get<Skill>(`/skills/${skill.skill_id}`) : Promise.resolve(null)),
    [skill?.skill_id]);
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [valid, setValid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hubId, setHubId] = useState(skill?.hub_id ?? "local");

  const source = markdown ?? data?.markdown ?? (skill ? "" : SKILL_TEMPLATE);

  async function validate() {
    setError(null);
    setValid(null);
    try {
      const result = await api.post<any>("/skills/validate", { markdown: source });
      setValid(result.valid ? `Valid — name: ${result.frontmatter.name}` : result.error);
    } catch (exc) {
      setError(exc);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (skill) await api.put(`/skills/${skill.skill_id}`, { markdown: source });
      else await api.post(withHub("/skills", hubId), { markdown: source });
      onSaved();
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={skill ? `Edit ${skill.name}` : "New skill"} onClose={onClose}>
      <ErrorBanner error={loadError} />
      <ErrorBanner error={error} />
      {valid && <Banner kind={valid.startsWith("Valid") ? "ok" : "error"}>{valid}</Banner>}

      {!skill && <HubPicker value={hubId} onChange={setHubId} />}

      <div className="field">
        <label>Markdown <span className="muted small">
          — frontmatter plus body, exactly as it lives in a hub</span></label>
        <textarea rows={20} className="mono" value={source}
                  onChange={(e) => setMarkdown(e.target.value)} />
      </div>

      <div className="row">
        <button onClick={validate}>Validate</button>
        <button className="primary" disabled={busy || !source.trim()} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        Saving stores the document; it does not compile. Editing the body changes the
        content hash, so the next compile will not reuse the cached plan.
      </p>
    </Modal>
  );
}

function PlanPanel({ skill, onClose }: { skill: Skill; onClose: () => void }) {
  const { data, error, reload } = useLoad<any>(
    () => api.get(`/skills/${skill.skill_id}/plan`), [skill.skill_id]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  async function compile() {
    setBusy(true);
    setActionError(null);
    try {
      await api.post(`/skills/${skill.skill_id}/compile`);
      reload();
    } catch (exc) {
      setActionError(exc);
    } finally {
      setBusy(false);
    }
  }

  async function approve(ok: boolean) {
    setBusy(true);
    try {
      await api.post(`/skills/${skill.skill_id}/plan/approve`,
                     { plan_id: data.plan.plan_id, approve: ok });
      reload();
    } catch (exc) {
      setActionError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`${skill.name} — compiled plan`} onClose={onClose}>
      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />

      {!data?.compiled ? (
        <>
          <Empty>Not compiled yet.</Empty>
          <button className="primary" disabled={busy} onClick={compile}>Compile</button>
        </>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            <span className={`badge ${data.plan.status}`}>{data.plan.status}</span>
            <span className="small muted">policy: {data.policy}</span>
            <span className="small muted">model: {data.plan.model}</span>
          </div>
          {data.plan.rationale && (
            <p className="small muted">{data.plan.rationale}</p>
          )}
          {data.plan.hazards?.length > 0 && (
            <Banner kind="warn">
              {data.plan.hazards.map((hazard: any, index: number) => (
                <div key={index}>{hazard.step}: {hazard.finding}</div>
              ))}
            </Banner>
          )}
          {data.plan.steps.map((step: any) => (
            <div className="field" key={step.name}>
              <label>
                {step.name} · {step.kind === "ref" ? step.script_ref : "inline"}
                {step.depends_on?.length ? ` · after ${step.depends_on.join(", ")}` : ""}
              </label>
              {step.script_content && (
                <div className="log" style={{ maxHeight: 200 }}>{step.script_content}</div>
              )}
            </div>
          ))}
          <div className="row">
            {data.requires_approval && (
              <>
                <button className="primary" disabled={busy} onClick={() => approve(true)}>
                  Approve
                </button>
                <button disabled={busy} onClick={() => approve(false)}>Reject</button>
              </>
            )}
            <button disabled={busy} onClick={compile}>Recompile</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/* ----------------------------------------------------------- config-maps */

export function ConfigMaps() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: ConfigMap[] }>("/config-maps"));
  const [editing, setEditing] = useState<ConfigMap | "new" | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { data: hubData } = useHubs();
  const items = data?.items ?? [];

  async function remove(configMap: ConfigMap) {
    setActionError(null);
    try {
      await api.del(`/config-maps/${configMap.config_map_id}`);
      reload();
    } catch (exc) {
      setActionError(exc);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Config-maps</h1>
          <div className="sub">
            Values bind into a step's environment only. Secrets are never returned by the
            API and are redacted from logs on the agent.
          </div>
        </div>
        <button className="primary" onClick={() => setEditing("new")}>New config-map</button>
      </div>
      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No config-maps.</Empty></div>
      ) : (
        items.map((configMap) => (
          <div className="card" key={configMap.config_map_id}>
            <div className="spread">
              <div>
                <h2>{configMap.name}</h2>
                <div className="small muted">
                  Hub: {hubName(hubData?.items ?? [], configMap.hub_id)}
                </div>
              </div>
              <div className="row">
                <button className="sm" onClick={() => setEditing(configMap)}>Edit</button>
                <ConfirmButton onConfirm={() => remove(configMap)} />
              </div>
            </div>
            {configMap.description && (
              <div className="small muted">{configMap.description}</div>
            )}
            <table>
              <thead><tr><th>Key</th><th>Value</th><th>Sensitive</th></tr></thead>
              <tbody>
                {configMap.entries.map((entry) => (
                  <tr key={entry.key}>
                    <td className="mono">{entry.key}</td>
                    <td className="mono small">
                      {entry.sensitive
                        ? <span className="muted">{entry.has_value ? "•••• set" : "not set"}</span>
                        : entry.value}
                    </td>
                    <td>{entry.sensitive ? <span className="chip">secret</span> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
      {editing && (
        <ConfigMapEditor
          configMap={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </>
  );
}

function ConfigMapEditor({
  configMap, onClose, onSaved,
}: {
  configMap: ConfigMap | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(configMap?.name ?? "");
  const [description, setDescription] = useState(configMap?.description ?? "");
  const [entries, setEntries] = useState<Entry[]>(
    (configMap?.entries ?? []).map((e) => ({
      key: e.key, value: e.sensitive ? "" : e.value, sensitive: e.sensitive,
    })));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [hubId, setHubId] = useState(configMap?.hub_id ?? "local");

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { name, description, entries };
      if (configMap) await api.put(`/config-maps/${configMap.config_map_id}`, body);
      else await api.post(withHub("/config-maps", hubId), body);
      onSaved();
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={configMap ? `Edit ${configMap.name}` : "New config-map"} onClose={onClose}>
      <ErrorBanner error={error} />
      {!configMap && <HubPicker value={hubId} onChange={setHubId} />}
      <div className="field">
        <label>Name</label>
        <input className="mono" value={name} placeholder="build-env"
               onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>Description</label>
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="field">
        <label>Entries</label>
        <EntryRows initial={configMap?.entries ?? []} onChange={setEntries} />
      </div>
      <button className="primary" disabled={busy || !name.trim()} onClick={save}>
        {busy ? "Saving…" : "Save"}
      </button>
      <p className="small muted" style={{ marginTop: 10 }}>
        A secret's value is never sent back by the API, so its box starts empty and an
        empty box means "leave it as it is". Type to replace one.
      </p>
    </Modal>
  );
}

/* ------------------------------------------------------------- schedules */

export function Schedules() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Schedule[] }>("/schedules"));
  const [editing, setEditing] = useState<Schedule | "new" | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { data: hubData } = useHubs();
  const items = data?.items ?? [];

  async function remove(schedule: Schedule) {
    setActionError(null);
    try {
      await api.del(`/schedules/${schedule.schedule_id}`);
      reload();
    } catch (exc) {
      setActionError(exc);
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Schedules</h1>
        <button className="primary" onClick={() => setEditing("new")}>New schedule</button>
      </div>
      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card"><Empty>No schedules.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Workflow</th><th>Trigger</th>
                <th>Next fire</th><th>Last</th><th>Hub</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((schedule) => (
                <tr key={schedule.schedule_id}>
                  <td>
                    {schedule.name}
                    {!schedule.enabled && <span className="chip">disabled</span>}
                  </td>
                  <td className="small mono muted">{schedule.workflow_ref}</td>
                  <td className="small mono muted">
                    {schedule.trigger.kind === "cron"
                      ? `${schedule.trigger.expr} ${schedule.trigger.timezone}`
                      : `every ${schedule.trigger.seconds}s`}
                  </td>
                  <td className="small muted">
                    {schedule.next_fire_at
                      ? new Date(schedule.next_fire_at * 1000).toLocaleString()
                      : "—"}
                  </td>
                  <td className="small muted">
                    <Since at={schedule.last_fire_at} />
                    {schedule.last_error && (
                      <div className="error-text small">{schedule.last_error}</div>
                    )}
                  </td>
                  <td className="small muted">
                    {hubName(hubData?.items ?? [], schedule.hub_id)}
                  </td>
                  <td>
                    <div className="row">
                      <button className="sm"
                              onClick={() => api.post(
                                `/schedules/${schedule.schedule_id}/enable?enabled=${!schedule.enabled}`)
                                .then(reload).catch(setActionError)}>
                        {schedule.enabled ? "Disable" : "Enable"}
                      </button>
                      <button className="sm"
                              onClick={() => api.post(
                                `/schedules/${schedule.schedule_id}/trigger`)
                                .then(reload).catch(setActionError)}>
                        Run now
                      </button>
                      <button className="sm" onClick={() => setEditing(schedule)}>Edit</button>
                      <ConfirmButton onConfirm={() => remove(schedule)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <ScheduleEditor
          schedule={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </>
  );
}

function ScheduleEditor({
  schedule, onClose, onSaved,
}: {
  schedule: Schedule | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(schedule?.name ?? "");
  const [workflowRef, setWorkflowRef] = useState(schedule?.workflow_ref ?? "");
  const [kind, setKind] = useState(schedule?.trigger.kind ?? "cron");
  const [expr, setExpr] = useState(schedule?.trigger.expr ?? "0 2 * * *");
  const [seconds, setSeconds] = useState(schedule?.trigger.seconds || 3600);
  const [timezone, setTimezone] = useState(schedule?.trigger.timezone ?? "UTC");
  const [enabled, setEnabled] = useState(schedule?.enabled ?? true);
  const [misfire, setMisfire] = useState(schedule?.misfire_policy ?? "fire_once");
  const [inputs, setInputs] = useState<Record<string, string>>(schedule?.inputs ?? {});
  const [hubId, setHubId] = useState(schedule?.hub_id ?? "local");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  // Workflow refs are free text (a bare name resolves through the hubs), but offering the
  // ones that exist beats retyping a name and finding out at the first fire.
  const { data: workflows } = useLoad(
    () => api.get<{ items: { name: string }[] }>("/workflows"));

  async function save() {
    setBusy(true);
    setError(null);
    const body = {
      name, workflow_ref: workflowRef, enabled, inputs, misfire_policy: misfire,
      trigger: kind === "cron"
        ? { kind, expr, timezone, seconds: 0 }
        : { kind, expr: "", timezone, seconds: Number(seconds) || 1 },
    };
    try {
      // Create is a POST; update is a PATCH that takes the same full body.
      if (schedule) await api.patch(`/schedules/${schedule.schedule_id}`, body);
      else await api.post(withHub("/schedules", hubId), body);
      onSaved();
    } catch (exc) {
      setError(exc);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={schedule ? `Edit ${schedule.name}` : "New schedule"} onClose={onClose}>
      <ErrorBanner error={error} />

      {!schedule && <HubPicker value={hubId} onChange={setHubId} />}

      <div className="field">
        <label>Name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </div>

      <div className="field">
        <label>Workflow</label>
        <input className="mono" value={workflowRef} list="workflow-refs"
               placeholder="deploy or hub/workflows/deploy"
               onChange={(e) => setWorkflowRef(e.target.value)} />
        <datalist id="workflow-refs">
          {(workflows?.items ?? []).map((w) => <option key={w.name} value={w.name} />)}
        </datalist>
      </div>

      <div className="split">
        <div className="field">
          <label>Trigger</label>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="cron">cron</option>
            <option value="interval">interval</option>
          </select>
        </div>
        {kind === "cron" ? (
          <div className="field">
            <label>Expression</label>
            <input className="mono" value={expr} placeholder="0 2 * * *"
                   onChange={(e) => setExpr(e.target.value)} />
          </div>
        ) : (
          <div className="field">
            <label>Every (seconds)</label>
            <input type="number" min={1} value={seconds}
                   onChange={(e) => setSeconds(Number(e.target.value))} />
          </div>
        )}
      </div>

      <div className="split">
        <div className="field">
          <label>Timezone</label>
          <input className="mono" value={timezone} placeholder="UTC"
                 onChange={(e) => setTimezone(e.target.value)} />
        </div>
        <div className="field">
          <label>Misfire policy <span className="muted small">
            — after downtime</span></label>
          <select value={misfire} onChange={(e) => setMisfire(e.target.value)}>
            <option value="fire_once">fire_once</option>
            <option value="skip">skip</option>
            <option value="fire_all">fire_all</option>
          </select>
        </div>
      </div>

      <div className="field">
        <label>Inputs passed to the workflow</label>
        <KeyValueRows initial={inputs} onChange={setInputs}
                      keyPlaceholder="BRANCH" valuePlaceholder="main" />
      </div>

      <label className="row small" style={{ gap: 6, marginBottom: 12 }}>
        <input type="checkbox" checked={enabled}
               onChange={(e) => setEnabled(e.target.checked)} />
        Enabled
      </label>

      <button className="primary" disabled={busy || !name.trim() || !workflowRef.trim()}
              onClick={save}>
        {busy ? "Saving…" : "Save"}
      </button>
      <p className="small muted" style={{ marginTop: 10 }}>
        An unparseable cron expression is rejected on save: a schedule that silently never
        fires looks exactly like a broken scheduler.
      </p>
    </Modal>
  );
}
