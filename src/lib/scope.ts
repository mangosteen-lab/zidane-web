/**
 * Account-resource visibility.
 *
 * A config map or secret is visible to every agent unless its owner narrows it, so a
 * resource saved before this setting existed keeps working. Only a visible resource can
 * be imported into an agent, used as one of its credentials, or refreshed by a sync.
 */

export type Visibility = "all" | "selected" | "none";
export type Scope = { visibility: Visibility; agent_ids: string[] };

export const DEFAULT_SCOPE: Scope = { visibility: "all", agent_ids: [] };

export function scopeOf(item: Partial<Scope> | undefined): Scope {
  return {
    visibility: item?.visibility ?? "all",
    agent_ids: item?.agent_ids ?? [],
  };
}

export function visibleToAgent(item: Partial<Scope> | undefined, agentId: string): boolean {
  const scope = scopeOf(item);
  if (scope.visibility === "all") return true;
  if (scope.visibility === "selected") return scope.agent_ids.includes(agentId);
  return false;
}

export function describeScope(item: Partial<Scope> | undefined): string {
  const scope = scopeOf(item);
  if (scope.visibility === "all") return "All agents";
  if (scope.visibility === "none") return "No agents";
  return `${scope.agent_ids.length} agent${scope.agent_ids.length === 1 ? "" : "s"}`;
}

export function toggleAgent(scope: Scope, agentId: string): Scope {
  return {
    ...scope,
    agent_ids: scope.agent_ids.includes(agentId)
      ? scope.agent_ids.filter((item) => item !== agentId)
      : [...scope.agent_ids, agentId],
  };
}
