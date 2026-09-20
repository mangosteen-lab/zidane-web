/**
 * The "external knowledge repository" skill template.
 *
 * Somebody with years of notes in git wants an agent to search them. The pieces already
 * exist — the image ships `git`, `gh`, `glab` and `ripgrep`, and `home/` is durable — so
 * what is missing is not capability but a `SKILL.md` saying where the cache lives and
 * when to refresh it. This assembles that file from a few answers.
 *
 * It is generation, not linkage: what comes out is an ordinary account skill, editable
 * before it is ever saved and never touched again from here. So this stays in the
 * browser rather than becoming a server-side catalog like the connector templates, which
 * are versioned with the release because they carry `verify` scripts that run on an
 * agent. Nothing here runs anywhere; it writes markdown a person reads before saving.
 */

/** Where every repository in the template is cached. Durable, shared between sessions. */
export const CACHE_ROOT = "~/knowledge-repos";

export type Provider = "github" | "gitlab" | "other";

export type RepoRef = {
  /** `owner/repo`, or the full nested path on a GitLab subgroup. */
  path: string;
  host: string;
  provider: Provider;
  /** The directory it is cloned into, which is the last path segment. */
  dir: string;
  /** What the skill tells git to clone: always HTTPS, which is what a token authenticates. */
  clone: string;
  /** Where a person would open it. */
  web: string;
};

export type KnowledgeRepoOptions = {
  name: string;
  description: string;
  repos: RepoRef[];
  /** Private repositories need the GitHub or GitLab connector for a token. */
  access: "public" | "private";
  /** Shallow is enough to search; full history is what answers "when did this change". */
  history: "shallow" | "full";
};

/**
 * A repository URL in any of the shapes somebody pastes.
 *
 * Accepts the browser URL, the clone URL, and the SSH form, and tolerates a deep link —
 * pasting the page you were reading is the common case, and `/tree/`, `/blob/` and
 * GitLab's `/-/` are the three ways that page announces itself.
 *
 * Returns null rather than throwing: this runs on every keystroke, and a half-typed URL
 * is the normal state of the field, not an error to report.
 */
export function parseRepo(input: string): RepoRef | null {
  const raw = String(input ?? "").trim();
  if (!raw) return null;

  // `git@host:owner/repo.git` is not a URL, so it is rewritten before parsing rather
  // than pattern-matched separately: everything downstream then has one shape to handle.
  // Gated on there being no scheme, because `https://host/path` otherwise matches it
  // too — with `https` as the host and `//host/path` as the repository.
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw);
  const scp = scheme ? null : /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+):(?!\d)(.+)$/.exec(raw);

  let url: URL;
  try {
    url = new URL(scp ? `https://${scp[1]}/${scp[2]}` : scheme ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!url.hostname.includes(".")) return null;

  const host = url.hostname;
  const provider: Provider = host.includes("gitlab") ? "gitlab" : host.includes("github") ? "github" : "other";

  let segments = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  // GitLab puts everything that is not the project behind `/-/`; GitHub uses `/tree/`
  // and `/blob/`. Cutting at the first of them leaves the repository path itself.
  const dash = segments.indexOf("-");
  if (dash >= 0) segments = segments.slice(0, dash);
  const view = segments.findIndex((part) => part === "tree" || part === "blob");
  if (view >= 0) segments = segments.slice(0, view);
  if (segments.length) segments[segments.length - 1] = segments[segments.length - 1].replace(/\.git$/i, "");
  segments = segments.filter(Boolean);

  // GitHub is always `owner/repo`; a longer path is a deep link that survived the cuts
  // above. GitLab nests arbitrarily, so there the whole path is the project.
  if (provider === "github" && segments.length > 2) segments = segments.slice(0, 2);
  if (segments.length < 2) return null;
  if (segments.some((part) => !/^[A-Za-z0-9._-]+$/.test(part))) return null;

  const path = segments.join("/");
  return {
    path,
    host,
    provider,
    dir: segments[segments.length - 1],
    clone: `https://${host}/${path}.git`,
    web: `https://${host}/${path}`,
  };
}

/**
 * Cache directories that cannot collide.
 *
 * Two repositories often end in the same word — `me/notes` and `work/notes` — and both
 * would clone into `notes/`, so the second would fail and the first would silently be
 * searched as if it were both. Only the colliding ones are renamed, so the common case
 * keeps the short directory name the person expects to see in a citation.
 */
export function withUniqueDirs(repos: RepoRef[]): RepoRef[] {
  const counts = new Map<string, number>();
  for (const repo of repos) counts.set(repo.dir, (counts.get(repo.dir) ?? 0) + 1);
  return repos.map((repo) =>
    (counts.get(repo.dir) ?? 0) > 1 ? { ...repo, dir: slugify(repo.path) } : repo,
  );
}

/** A skill name, and a cache directory: lower case, hyphens, nothing else. */
export function slugify(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** The name the form offers until somebody types their own. */
export function suggestName(repos: RepoRef[]): string {
  const first = repos[0];
  return first ? slugify(first.dir) : "";
}

/** The description the form offers, which the person is expected to improve. */
export function suggestDescription(repos: RepoRef[]): string {
  if (!repos.length) return "";
  const names = repos.map((repo) => repo.path);
  const list = names.length === 1
    ? names[0]
    : names.length === 2
      ? `${names[0]} and ${names[1]}`
      : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  return `Personal notes and reference material kept in ${list}. Search these before answering from memory about anything they cover.`;
}

/** Plain where YAML reads it as plain, quoted where YAML would read it as structure. */
function yamlScalar(value: string): string {
  const flat = String(value).replace(/\s+/g, " ").trim();
  return /^[A-Za-z0-9][A-Za-z0-9 ._,'()/-]*$/.test(flat) ? flat : JSON.stringify(flat);
}

/** Which connectors a private clone needs, named per host that is actually in the list. */
function credentialSources(repos: RepoRef[]): string {
  const sources = [...new Set(repos.map((repo) => repo.provider))].map((provider) =>
    provider === "gitlab"
      ? "**GitLab** connector (check it with `glab auth status`)"
      : provider === "github"
        ? "**GitHub** connector (check it with `gh auth status`)"
        : "**Git over SSH** connector",
  );
  return sources.length > 1
    ? `${sources.slice(0, -1).join(", ")} and ${sources[sources.length - 1]}`
    : sources[0] ?? "connector holding the credential";
}

/** The refresh block: clone the first time, pull afterwards, one line per repository. */
function refreshCommands(options: KnowledgeRepoOptions): string {
  const depth = options.history === "shallow" ? "--depth 1 " : "";
  return options.repos
    .map((repo) => [
      `[ -d ${repo.dir} ] \\`,
      `  && git -C ${repo.dir} pull -q --ff-only \\`,
      `  || git clone -q ${depth}${repo.clone} ${repo.dir}`,
    ].join("\n"))
    .join("\n");
}

/**
 * The `SKILL.md` itself.
 *
 * Written to be read by the model that will use it, so it says why as well as what: the
 * `$HOME` rule below contradicts the GitHub connector's skill on purpose, and a
 * contradiction nobody explains is one the model resolves by guessing.
 */
export function buildKnowledgeSkill(options: KnowledgeRepoOptions): string {
  const { repos, access, history } = options;
  const many = repos.length > 1;
  const title = options.name.replace(/-/g, " ").replace(/^./, (character) => character.toUpperCase());
  const first = repos[0];

  const sections: string[] = [];

  sections.push(
    `---\nname: ${yamlScalar(options.name)}\ndescription: ${yamlScalar(options.description)}\n---`,
  );

  const subject = many ? `Notes written over years, kept in ${repos.length} repositories` : "A repository of notes written over years";
  sections.push(
    `# ${title}\n\n`
    + `${subject}, cached on this agent and searched with \`rg\`. `
    + `Search ${many ? "them" : "it"} before answering from memory about anything `
    + `${many ? "they cover" : "it covers"} — ${many ? "they are" : "it is"} the record, `
    + `and recollection is not.\n\n`
    + repos.map((repo) => `- \`${repo.path}\` — ${repo.web}`).join("\n"),
  );

  sections.push(
    `## The cache\n\n`
    + `${many ? "They live" : "It lives"} in \`${CACHE_ROOT}/\`, cloned once and pulled since. `
    + `That directory is **shared and durable**: it outlives this conversation, so the clone is `
    + `paid for once and every later conversation searches it immediately.\n\n`
    + `**This is deliberately not where the GitHub skill says to clone.** That rule — work in \`$AI_AGENT_SESSION_WORKSPACE_DIR\`, `
    + `never \`$HOME\` — is right for a checkout you are going to change, and wrong here: a cache that dies with the `
    + `conversation is not a cache. Do not clone ${many ? "these repositories" : "this repository"} anywhere else, and do not `
    + `edit what is in \`${CACHE_ROOT}/\` — it is a read-only copy, and a local change is one a later \`git pull\` will refuse to `
    + `fast-forward over.`,
  );

  sections.push(
    `## Refresh once, before the first search\n\n`
    + `Run this before your first search in a conversation, and not again in that conversation. `
    + `A pull on an unchanged repository takes about a second; the clone only happens the first time.\n\n`
    + "```bash\n"
    + `mkdir -p ${CACHE_ROOT} && cd ${CACHE_ROOT}\n\n`
    + refreshCommands(options)
    + "\n```"
    + (access === "private"
      ? `\n\n${many ? "These are **private** repositories" : "This is a **private** repository"}, so the clone needs the token from the `
        // Named per host, because a list mixing GitHub and GitLab needs both — and a
        // model told to check `gh auth status` about a GitLab clone learns nothing.
        + `${credentialSources(repos)}. If the credential check passes but a clone still fails with a 403 or `
        + `\`Repository not found\`, the token cannot see that repository: say which one, and stop. `
        + `Do not ask anybody to paste a token into the conversation — it is set on the connector by its owner.`
      : `\n\nThese are public repositories, so the clone needs no credentials. A failure here is the network or a renamed repository, not permissions.`)
    + (many
      ? `\n\nWith this many repositories the refresh is the slow part. If it drags, run the pulls in parallel:\n\n`
        + "```bash\n"
        + `ls -d ${CACHE_ROOT}/*/ | xargs -P 8 -I{} git -C {} pull -q --ff-only\n`
        + "```"
      : ""),
  );

  sections.push(
    `## Searching\n\n`
    + `Orient first when you do not already know what is where:\n\n`
    + "```bash\n"
    + `ls ${CACHE_ROOT}\n`
    + `fd -e md . ${CACHE_ROOT} | head -50\n`
    + "```\n\n"
    + `Then search. \`rg\` is installed:\n\n`
    + "```bash\n"
    + `rg -i "connection pool" ${CACHE_ROOT}            # everything, with the matching lines\n`
    + `rg -il "pgbouncer" ${CACHE_ROOT}                 # just which files\n`
    + `rg -i -C 3 "replica lag" ${CACHE_ROOT}           # with surrounding context\n`
    + `rg -i -t md "postgres" ${CACHE_ROOT}             # markdown only\n`
    + "```\n\n"
    + `**Read the file, not the line.** A hit is a pointer to a document somebody wrote as a whole; the sentence `
    + `around it usually carries the qualification that makes it true. Open what you hit before you quote it.`,
  );

  sections.push(
    `## When nothing matches\n\n`
    + `This is keyword search, not semantic search — the notes will not answer to a paraphrase. Nothing found on the `
    + `first query means very little, so widen deliberately before concluding it is not there:\n\n`
    + `1. **Other words for it.** Search the vocabulary the author would have used, not the one in the question.\n`
    + `2. **Acronyms both ways** — expanded and abbreviated.\n`
    + `3. **A shorter stem.** \`rg -i "pgbounc"\` catches what \`pgbouncer\` misses on a typo or a plural.\n`
    + `4. **Filenames, not contents.** \`fd -i <word> ${CACHE_ROOT}\` — a note about a subject is often titled after it.\n\n`
    + `The cache holds the default branch`
    + (history === "shallow" ? ` at its most recent commit only` : ` with its full history`)
    + `. For anything on another branch, or in a repository that is not cached here, fall back to GitHub's own index:\n\n`
    + "```bash\n"
    + `gh search code --owner OWNER "search terms" --limit 50\n`
    + "```\n\n"
    + `Say plainly when the notes do not cover something. A wrong answer sourced from memory is worse than "the notes do not say".`,
  );

  sections.push(
    `## Reporting back\n\n`
    + `Cite the repository and path of anything you used — \`${first ? `${first.dir}/path/to/note.md` : "repo/path/to/note.md"}\` — `
    + `so it can be opened and checked. Quote the notes where the wording matters rather than paraphrasing them into something tidier.\n\n`
    + `These notes were written over years, so **two of them may disagree**. Say so when they do, and date them rather than picking `
    + `the one you read first:\n\n`
    + "```bash\n"
    + `git -C ${CACHE_ROOT}/REPO log -1 --format=%cs -- PATH\n`
    + "```"
    + (history === "full"
      ? `\n\nThe full history is here, so a question about when something changed is answerable:\n\n`
        + "```bash\n"
        + `git -C ${CACHE_ROOT}/REPO log -S "pgbouncer" --oneline --format="%cs %s"\n`
        + "```"
      : ""),
  );

  return `${sections.join("\n\n")}\n`;
}
