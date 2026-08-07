import { api } from "../lib/api";
import type { Hub } from "../lib/types";
import { ErrorBanner, useLoad } from "./common";

export function withHub(path: string, hubId: string): string {
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}hub_id=${encodeURIComponent(hubId)}`;
}

export function useHubs() {
  return useLoad(() => api.get<{ items: Hub[] }>("/hubs"));
}

export function hubName(hubs: Hub[], hubId: string): string {
  return hubs.find((hub) => hub.hub_id === hubId)?.name ?? hubId;
}

export function HubPicker({
  value, onChange,
}: {
  value: string;
  onChange: (hubId: string) => void;
}) {
  const { data, error, loading } = useHubs();
  const hubs = (data?.items ?? []).filter((hub) => !hub.read_only);

  return (
    <div className="field">
      <label>Hub</label>
      <select value={value} disabled={loading}
              onChange={(event) => onChange(event.target.value)}>
        {loading && <option value={value}>Loading…</option>}
        {hubs.map((hub) => (
          <option key={hub.hub_id} value={hub.hub_id}>{hub.name}</option>
        ))}
      </select>
      <ErrorBanner error={error} />
    </div>
  );
}
