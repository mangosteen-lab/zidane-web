/**
 * Editing primitives shared by the resource pages.
 *
 * Each row editor keeps its own array of rows rather than deriving them from the record
 * on every render. Deriving would renumber the rows the moment a key is blanked, which
 * moves the caret out of the field being typed in.
 */
import { useState, type ReactNode } from "react";

export type IOParam = { key: string; label?: string; default?: string; required?: boolean };
export type Entry = { key: string; value: string; sensitive: boolean; has_value?: boolean };

/**
 * Destructive action behind a second click.
 *
 * Deliberately not `window.confirm`: it blocks the event loop, and a dialog that appears
 * away from the row gives no clue which one is about to go.
 */
export function ConfirmButton({
  label = "Delete", confirmLabel = "Really delete?", onConfirm, disabled,
}: {
  label?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);

  if (!armed) {
    return (
      <button className="sm danger" disabled={disabled} onClick={() => setArmed(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="row" style={{ gap: 4 }}>
      <button className="sm danger" disabled={disabled}
              onClick={() => { setArmed(false); onConfirm(); }}>
        {confirmLabel}
      </button>
      <button className="sm" onClick={() => setArmed(false)}>Cancel</button>
    </span>
  );
}

function AddRow({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="sm" style={{ marginTop: 6 }} onClick={onClick}>
      {children}
    </button>
  );
}

/** Editor for a `Record<string, string>` — labels, schedule inputs. */
export function KeyValueRows({
  initial, onChange, keyPlaceholder = "key", valuePlaceholder = "value",
}: {
  initial: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
}) {
  const [rows, setRows] = useState<{ k: string; v: string }[]>(
    Object.entries(initial ?? {}).map(([k, v]) => ({ k, v })));

  function update(next: { k: string; v: string }[]) {
    setRows(next);
    // Rows with a blank key are still being typed; they are not part of the record yet.
    onChange(Object.fromEntries(
      next.filter((row) => row.k.trim()).map((row) => [row.k.trim(), row.v])));
  }

  return (
    <>
      {rows.map((row, index) => (
        <div className="row" key={index} style={{ marginBottom: 4 }}>
          <input className="mono" placeholder={keyPlaceholder} value={row.k}
                 onChange={(e) => update(rows.map((r, i) =>
                   i === index ? { ...r, k: e.target.value } : r))} />
          <input className="mono" placeholder={valuePlaceholder} value={row.v}
                 onChange={(e) => update(rows.map((r, i) =>
                   i === index ? { ...r, v: e.target.value } : r))} />
          <button type="button" className="sm"
                  onClick={() => update(rows.filter((_, i) => i !== index))}>
            ✕
          </button>
        </div>
      ))}
      <AddRow onClick={() => setRows([...rows, { k: "", v: "" }])}>Add</AddRow>
    </>
  );
}

/**
 * Editor for a script's inputs/outputs.
 *
 * `label`, `default` and `required` are carried even though the form is mostly used for
 * keys: a script imported from a hub has them, and dropping them on save would quietly
 * rewrite the file git owns.
 */
export function IOParamRows({
  initial, onChange, withDetails = true,
}: {
  initial: IOParam[];
  onChange: (next: IOParam[]) => void;
  withDetails?: boolean;
}) {
  const [rows, setRows] = useState<IOParam[]>(
    (initial ?? []).map((p) => ({ ...p })));

  function update(next: IOParam[]) {
    setRows(next);
    onChange(next.filter((row) => row.key.trim())
      .map((row) => ({ ...row, key: row.key.trim() })));
  }

  return (
    <>
      {rows.map((row, index) => (
        <div className="row" key={index} style={{ marginBottom: 4 }}>
          <input className="mono" placeholder="KEY" value={row.key}
                 onChange={(e) => update(rows.map((r, i) =>
                   i === index ? { ...r, key: e.target.value } : r))} />
          {withDetails && (
            <>
              <input placeholder="label" value={row.label ?? ""}
                     onChange={(e) => update(rows.map((r, i) =>
                       i === index ? { ...r, label: e.target.value } : r))} />
              <input placeholder="default" value={row.default ?? ""}
                     onChange={(e) => update(rows.map((r, i) =>
                       i === index ? { ...r, default: e.target.value } : r))} />
              <label className="small muted row" style={{ gap: 4, whiteSpace: "nowrap" }}>
                <input type="checkbox" checked={Boolean(row.required)}
                       onChange={(e) => update(rows.map((r, i) =>
                         i === index ? { ...r, required: e.target.checked } : r))} />
                required
              </label>
            </>
          )}
          <button type="button" className="sm"
                  onClick={() => update(rows.filter((_, i) => i !== index))}>
            ✕
          </button>
        </div>
      ))}
      <AddRow onClick={() => setRows([...rows, { key: "" }])}>Add</AddRow>
    </>
  );
}

/**
 * Editor for config-map entries.
 *
 * A sensitive value is never returned by the API, so its box starts blank and blank means
 * "leave it alone" — the same rule the backend applies on PUT. Typing replaces it.
 */
export function EntryRows({
  initial, onChange,
}: {
  initial: Entry[];
  onChange: (next: Entry[]) => void;
}) {
  const [rows, setRows] = useState<Entry[]>(
    (initial ?? []).map((entry) => ({
      key: entry.key,
      value: entry.sensitive ? "" : entry.value,
      sensitive: entry.sensitive,
      has_value: entry.has_value,
    })));

  function update(next: Entry[]) {
    setRows(next);
    onChange(next.filter((row) => row.key.trim())
      .map((row) => ({ key: row.key.trim(), value: row.value, sensitive: row.sensitive })));
  }

  return (
    <>
      {rows.map((row, index) => (
        <div className="row" key={index} style={{ marginBottom: 4 }}>
          <input className="mono" placeholder="KEY" value={row.key}
                 onChange={(e) => update(rows.map((r, i) =>
                   i === index ? { ...r, key: e.target.value } : r))} />
          <input className="mono" type={row.sensitive ? "password" : "text"}
                 placeholder={row.sensitive && row.has_value ? "•••• unchanged" : "value"}
                 value={row.value}
                 onChange={(e) => update(rows.map((r, i) =>
                   i === index ? { ...r, value: e.target.value } : r))} />
          <label className="small muted row" style={{ gap: 4, whiteSpace: "nowrap" }}>
            <input type="checkbox" checked={row.sensitive}
                   onChange={(e) => update(rows.map((r, i) =>
                     i === index ? { ...r, sensitive: e.target.checked } : r))} />
            secret
          </label>
          <button type="button" className="sm"
                  onClick={() => update(rows.filter((_, i) => i !== index))}>
            ✕
          </button>
        </div>
      ))}
      <AddRow onClick={() => setRows([...rows, { key: "", value: "", sensitive: false }])}>
        Add
      </AddRow>
    </>
  );
}
