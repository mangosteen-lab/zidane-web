import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { Validation, Workflow } from "../lib/types";
import {
  Banner, Empty, ErrorBanner, Loading, Modal, useLoad,
} from "../components/common";
import { ConfirmButton } from "../components/forms";
import { HubPicker, hubName, useHubs, withHub } from "../components/hubs";

const TEMPLATE = `name: my-workflow
inputs:
  - {key: BRANCH, default: main}
targets:
  - {name: pool, selector: {os: linux}, sticky: false, count: 4}
steps:
  - name: build
    uses: inline
    script_type: shell
    script_content: |
      set -euo pipefail
      echo "building \${BRANCH}"
      echo "@zidane:set ARTIFACT=/tmp/out.tar"
    target: pool
    input_mapping: {BRANCH: "{{BRANCH}}"}
    output_mapping: {ARTIFACT: ARTIFACT}
`;

export default function Workflows() {
  const { data, error, loading, reload } = useLoad(
    () => api.get<{ items: Workflow[] }>("/workflows"));
  const [editing, setEditing] = useState<Workflow | "new" | null>(null);
  const [running, setRunning] = useState<Workflow | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const { data: hubData } = useHubs();

  const items = data?.items ?? [];

  async function remove(workflow: Workflow) {
    setActionError(null);
    try {
      await api.del(`/workflows/${workflow.workflow_id}`);
      reload();
    } catch (exc) {
      setActionError(exc);
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Workflows</h1>
        <button className="primary" onClick={() => setEditing("new")}>New workflow</button>
      </div>

      <ErrorBanner error={error} />
      <ErrorBanner error={actionError} />
      {loading && !data ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card">
          <Empty>No workflows yet. Create one, or import a hub to bring some in.</Empty>
        </div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Name</th><th>Steps</th><th>Targets</th><th>Hub</th><th /></tr>
            </thead>
            <tbody>
              {items.map((workflow) => (
                <tr key={workflow.workflow_id}>
                  <td>
                    <div>{workflow.name}</div>
                    <div className="small muted">{workflow.description}</div>
                  </td>
                  <td className="small muted">
                    {workflow.steps.map((step) => step.name).join(" → ")}
                  </td>
                  <td>
                    {workflow.targets.map((target) => (
                      <span className="chip" key={target.name}>
                        {target.name}
                        {target.sticky ? " (sticky)" : ""}
                      </span>
                    ))}
                  </td>
                  <td className="small muted">
                    {hubName(hubData?.items ?? [], workflow.hub_id)}
                  </td>
                  <td>
                    <div className="row">
                      <button className="sm primary" onClick={() => setRunning(workflow)}>
                        Run
                      </button>
                      <button className="sm" onClick={() => setEditing(workflow)}>
                        Edit
                      </button>
                      <ConfirmButton onConfirm={() => remove(workflow)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <WorkflowEditor
          workflow={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
      {running && <RunDialog workflow={running} onClose={() => setRunning(null)} />}
    </>
  );
}

function WorkflowEditor({
  workflow, onClose, onSaved,
}: {
  workflow: Workflow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [source, setSource] = useState(
    workflow ? JSON.stringify(stripServerFields(workflow), null, 2) : TEMPLATE);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [hubId, setHubId] = useState(workflow?.hub_id ?? "local");

  function parse(): Record<string, unknown> | null {
    const text = source.trim();
    try {
      return text.startsWith("{") ? JSON.parse(text) : null;
    } catch (exc) {
      setError(exc);
      return null;
    }
  }

  async function validate() {
    setError(null);
    const body = source.trim().startsWith("{")
      ? { workflow: parse() }
      : { yaml_source: source };
    try {
      setValidation(await api.post<Validation>("/workflows/validate", body));
    } catch (exc) {
      setError(exc);
    }
  }

  async function save() {
    setError(null);
    const parsed = source.trim().startsWith("{")
      ? parse()
      : await api.post<Validation & { workflow?: unknown }>(
          "/workflows/validate", { yaml_source: source }).then(() => yamlToJsonHint());
    if (!parsed) return;
    try {
      if (workflow) await api.put(`/workflows/${workflow.workflow_id}`, parsed);
      else await api.post(withHub("/workflows", hubId), parsed);
      onSaved();
    } catch (exc) {
      setError(exc);
    }
  }

  function yamlToJsonHint(): null {
    setError(new Error(
      "Saving from YAML is not supported in the editor yet — paste JSON, or import the " +
      "workflow from a hub. Validation above still works on YAML."));
    return null;
  }

  return (
    <Modal title={workflow ? `Edit ${workflow.name}` : "New workflow"} onClose={onClose}>
      <ErrorBanner error={error} />

      {!workflow && <HubPicker value={hubId} onChange={setHubId} />}

      {validation && (
        <>
          {validation.valid ? (
            <Banner kind="ok">Valid.</Banner>
          ) : (
            <Banner kind="error">
              {validation.errors.map((issue, index) => (
                <div key={index}>
                  <b>{issue.code}</b> {issue.message}
                  {issue.fix && (
                    <span className="small"> — fix: {issue.fix.op} {issue.fix.value}</span>
                  )}
                </div>
              ))}
            </Banner>
          )}
          {validation.warnings.length > 0 && (
            <Banner kind="warn">
              {validation.warnings.map((issue, index) => (
                <div key={index}><b>{issue.code}</b> {issue.message}</div>
              ))}
            </Banner>
          )}
        </>
      )}

      <div className="field">
        <label>Definition (JSON, or YAML for validation)</label>
        <textarea rows={20} value={source} onChange={(e) => setSource(e.target.value)} />
      </div>

      <div className="row">
        <button onClick={validate}>Validate</button>
        <button className="primary" onClick={save}>Save</button>
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        A step that consumes another step's output must list it in{" "}
        <span className="mono">depends_on</span>. Steps run in parallel, so validation
        rejects the definition rather than letting it race at 2 a.m.
      </p>
    </Modal>
  );
}

function stripServerFields(workflow: Workflow): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...workflow };
  for (const key of ["workflow_id", "org_id", "hub_id", "created_at", "updated_at",
                     "content_sha", "dirty", "source_filename", "validation"]) {
    delete copy[key];
  }
  return copy;
}

function RunDialog({ workflow, onClose }: { workflow: Workflow; onClose: () => void }) {
  const navigate = useNavigate();
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(workflow.inputs.map((i) => [i.key, i.default ?? ""])));
  const [error, setError] = useState<unknown>(null);

  async function run() {
    setError(null);
    try {
      const result = await api.post<{ execution_id: string }>(
        `/workflows/${workflow.workflow_id}/run`, { inputs: values });
      navigate(`/executions/${result.execution_id}`);
    } catch (exc) {
      setError(exc);
    }
  }

  return (
    <Modal title={`Run ${workflow.name}`} onClose={onClose}>
      <ErrorBanner error={error} />
      {workflow.inputs.length === 0 && (
        <p className="muted small">This workflow takes no inputs.</p>
      )}
      {workflow.inputs.map((input) => (
        <div className="field" key={input.key}>
          <label>
            {input.label || input.key}
            {input.required && " *"}
          </label>
          <input
            value={values[input.key] ?? ""}
            onChange={(e) => setValues({ ...values, [input.key]: e.target.value })}
          />
        </div>
      ))}
      <button className="primary" onClick={run}>Run</button>
    </Modal>
  );
}
