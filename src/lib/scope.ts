/**
 * Account-resource visibility.
 *
 * A config map or secret is visible to every agent unless its owner narrows it, so a
 * resource saved before this setting existed keeps working. Only a visible resource can
 * be imported into an agent, used as one of its credentials, or refreshed by a sync.
 */

export type Visibility = "all" | "selected" | "none";

/**
 * A skill has a fourth answer: the category its frontmatter declares.
 *
 * `category` means "no opinion of my own" — anything else a skill says outranks its
 * category, which is what makes a per-skill setting worth having. Only a skill can say
 * it, because only a skill has a category.
 */
export type SkillVisibility = Visibility | "category";
export type Scope = { visibility: Visibility; agent_ids: string[] };
export type SkillScope = { visibility: SkillVisibility; agent_ids: string[] };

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

/**
 * What a skill's visibility reads as, given the category it may be deferring to.
 *
 * A skill that defers is described by the category rather than by the word "category":
 * what somebody needs to know is where it actually reaches, and that the answer is
 * coming from somewhere they can change in one place.
 */
export type SkillLike = { visibility?: SkillVisibility; agent_ids?: string[]; category?: string };
export type CategoryScope = { name: string; visibility: Visibility; agent_ids: string[] };

/**
 * Where a skill actually reaches, which is not always what it says.
 *
 * Mirrors `visible_to_agent` on the server, including the three ways a deferral
 * resolves: a category nobody has narrowed is "all", like any other unrestricted
 * resource; a narrowed one is whatever it says; and a skill that defers while
 * declaring no category reaches nothing, because there is no rule to inherit.
 */
export function resolveSkillScope(item: SkillLike, categories: CategoryScope[] = []): Scope {
  if (item.visibility !== "category") return scopeOf(item as Partial<Scope>);
  if (!item.category) return { visibility: "none", agent_ids: [] };
  const found = categories.find((entry) => entry.name === item.category);
  return scopeOf(found);
}

/** What a skill's visibility reads as, and whether it is the category talking. */
export function describeSkillScope(
  item: SkillLike,
  categories: CategoryScope[] = [],
): { label: string; inherited: boolean; title: string } {
  const label = describeScope(resolveSkillScope(item, categories));
  if (item.visibility !== "category") {
    return { label, inherited: false, title: "Set on this skill" };
  }
  if (!item.category) {
    // It delegated the decision and there is no delegate, so nothing is inherited.
    return {
      label,
      inherited: true,
      title: "This skill follows its category, but declares none — so it reaches nothing",
    };
  }
  return { label, inherited: true, title: `Follows the ${item.category} category` };
}

export function toggleAgent<T extends { agent_ids: string[] }>(scope: T, agentId: string): T {
  return {
    ...scope,
    agent_ids: scope.agent_ids.includes(agentId)
      ? scope.agent_ids.filter((item) => item !== agentId)
      : [...scope.agent_ids, agentId],
  };
}
