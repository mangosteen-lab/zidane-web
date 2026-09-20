import { describe, expect, it } from "vitest";
import { OTHER, connectorState, describeCheck, describeExpiry, groupTemplates, iconFor, initialValues, inputLabel, malformedInput, missingInputs, type ConnectorTemplate, type TemplateInput, valueNames } from "./connectors";

const JIRA: TemplateInput[] = [
  { key: "JIRA_SITE", label: "Site URL", required: true, pattern: "https://[A-Za-z0-9.-]+" },
  { key: "JIRA_EMAIL", label: "Account email", required: true },
  { key: "JIRA_TOKEN", label: "API token", required: true, secret: true, help: "Atlassian → Security." },
  { key: "JIRA_LIMIT", required: false, default: "50" },
];

describe("a template's form", () => {
  it("starts from the defaults the template supplies", () => {
    expect(initialValues(JIRA)).toEqual({
      JIRA_SITE: "", JIRA_EMAIL: "", JIRA_TOKEN: "", JIRA_LIMIT: "50",
    });
  });

  it("names what is still required, by the label the person saw", () => {
    const absent = missingInputs(JIRA, { JIRA_SITE: "https://acme.atlassian.net" });
    expect(absent.map(inputLabel)).toEqual(["Account email", "API token"]);
  });

  it("treats a defaulted field as answered — retyping it checks nothing", () => {
    expect(missingInputs([{ key: "PATH", required: true, default: "/" }], {})).toEqual([]);
  });

  it("falls back to the key when a template declares no label", () => {
    expect(inputLabel({ key: "JIRA_LIMIT" })).toBe("JIRA_LIMIT");
  });
});

describe("checking an answer against the shape the template declared", () => {
  const filled = { JIRA_SITE: "https://acme.atlassian.net", JIRA_EMAIL: "a@b.c", JIRA_TOKEN: "t" };

  it("passes a well-formed set", () => {
    expect(malformedInput(JIRA, filled)).toBeNull();
  });

  it("catches the paste everybody gets wrong", () => {
    // A trailing path is the classic one: every call 404s, and it reads as a
    // permissions problem rather than a typo.
    const caught = malformedInput(JIRA, { ...filled, JIRA_SITE: "https://acme.atlassian.net/jira" });
    expect(caught && inputLabel(caught)).toBe("Site URL");
  });

  it("anchors the pattern, so a match in the middle is not enough", () => {
    const caught = malformedInput(JIRA, { ...filled, JIRA_SITE: "  https://acme.atlassian.net x" });
    expect(caught?.key).toBe("JIRA_SITE");
  });

  it("ignores a pattern that will not compile rather than taking the form down", () => {
    // A template is data. Its bug must not become an unusable setup screen.
    expect(malformedInput([{ key: "X", pattern: "([" }], { X: "anything" })).toBeNull();
  });

  it("says nothing about an empty optional field", () => {
    expect(malformedInput([{ key: "X", pattern: "^\\d+$" }], { X: "" })).toBeNull();
  });
});

describe("how a connector's state reads", () => {
  it("is quiet about one nobody finished adding", () => {
    // Drawing this in red would teach people that red means nothing.
    expect(describeCheck({ state: "unconfigured", detail: "", status_code: null, checked_at: null, changed: false }))
      .toEqual({ tone: "none", label: "Not checked" });
    expect(describeCheck(undefined)).toEqual({ tone: "none", label: "Not checked" });
  });

  it("separates working from not working", () => {
    expect(describeCheck({ state: "pass", detail: "", status_code: 200, checked_at: "x", changed: false }).tone).toBe("ok");
    expect(describeCheck({ state: "fail", detail: "", status_code: 401, checked_at: "x", changed: true }).tone).toBe("bad");
  });

  it("says nothing about an expiry nobody recorded", () => {
    expect(describeExpiry({ state: "unknown", days_left: null, at: null })).toBeNull();
  });

  it("counts down only once it is worth saying", () => {
    expect(describeExpiry({ state: "ok", days_left: 90, at: "x" })).toEqual({ tone: "ok", label: "In date" });
    expect(describeExpiry({ state: "warn", days_left: 3, at: "x" })).toEqual({ tone: "bad", label: "Expires in 3d" });
    expect(describeExpiry({ state: "warn", days_left: 0, at: "x" })?.label).toBe("Expires today");
    expect(describeExpiry({ state: "expired", days_left: -2, at: "x" })).toEqual({ tone: "bad", label: "Expired" });
  });
});

describe("the one namespace a connector's values live in", () => {
  it("lists every name it owns, ordinary and secret alike", () => {
    expect(valueNames({
      normal_values: { JIRA_SITE: "x", JIRA_EMAIL: "y" },
      secret_values: [{ key: "JIRA_TOKEN", configured: true }],
    })).toEqual(["JIRA_EMAIL", "JIRA_SITE", "JIRA_TOKEN"]);
  });
});

describe("grouping the catalog for the picker", () => {
  const catalog = [
    { template: "github", title: "GitHub", description: "Issues and pull requests.", category: "Development", recommended: true },
    { template: "jira", title: "Jira", description: "Transition issues.", category: "Project Management", recommended: true },
    { template: "confluence", title: "Confluence", description: "Wiki pages.", category: "Knowledge" },
    { template: "http-bearer", title: "HTTP API", description: "Any bearer-token API.", category: "Generic / API" },
    { template: "mystery", title: "Mystery", description: "Unfiled.", category: "Nothing We Know" },
  ] as never as ConnectorTemplate[];

  it("leads with recommended, then the declared order", () => {
    expect(groupTemplates(catalog).map((group) => group.category)).toEqual([
      "Recommended", "Knowledge", "Generic / API", "More connectors",
    ]);
  });

  it("does not list a recommended connector twice", () => {
    const seen = groupTemplates(catalog).flatMap((group) => group.items.map((item) => item.template));
    expect(seen).toHaveLength(new Set(seen).size);
    expect(groupTemplates(catalog)[0].items.map((item) => item.template)).toEqual(["github", "jira"]);
  });

  it("gathers an unrecognised category at the end rather than dropping it", () => {
    const last = groupTemplates(catalog).at(-1)!;
    expect(last.category).toBe(OTHER);
    expect(last.items.map((item) => item.template)).toEqual(["mystery"]);
  });

  it("drops the headings while searching — four results need no furniture", () => {
    const found = groupTemplates(catalog, "issue");
    expect(found).toHaveLength(1);
    expect(found[0].category).toBe("");
    expect(found[0].items.map((item) => item.template)).toEqual(["github", "jira"]);
  });

  it("searches name, description, slug and category alike", () => {
    expect(groupTemplates(catalog, "wiki")[0].items[0].template).toBe("confluence");
    expect(groupTemplates(catalog, "http-bearer")[0].items[0].template).toBe("http-bearer");
    expect(groupTemplates(catalog, "knowledge")[0].items[0].template).toBe("confluence");
    expect(groupTemplates(catalog, "GITHUB")[0].items[0].template).toBe("github");
  });

  it("returns nothing to draw when a search matches nothing", () => {
    expect(groupTemplates(catalog, "zzz")).toEqual([]);
  });

  it("gives every template an icon, including one it has never heard of", () => {
    expect(iconFor(catalog[0])).toBe("git");
    expect(iconFor(catalog[2])).toBe("book");
    // Unknown slug, known category: filed by category rather than falling all the way through.
    expect(iconFor({ template: "gitlab", category: "Development" } as never)).toBe("git");
    expect(iconFor({ template: "who", category: "Nothing" } as never)).toBe("key");
  });
});

describe("what a connector's state reads as", () => {
  const base = {
    status: { state: "pass" as const, detail: "", status_code: null, checked_at: null, changed: false },
    expiry: { state: "ok" as const, days_left: 90, at: "2026-12-01" },
    verify: { kind: "http" as const },
    secret_values: [{ key: "TOKEN", resolved: true }],
  };

  it("is ready when the check passed and nothing is about to expire", () => {
    expect(connectorState(base)).toMatchObject({ tone: "ok", label: "Ready" });
  });

  it("lets a failed check outrank everything else", () => {
    expect(connectorState({ ...base, status: { ...base.status, state: "fail", detail: "401" } }))
      .toMatchObject({ tone: "danger", label: "Not working", detail: "401" });
  });

  it("warns about an expiry the check cannot know about yet", () => {
    // The probe passes today and the token dies on Friday. Shown as two columns this
    // read as "Working", which is how a scheduled task fails over a weekend.
    expect(connectorState({ ...base, expiry: { state: "warn", days_left: 4, at: "2026-09-24" } }))
      .toMatchObject({ tone: "warn", label: "Expires in 4d" });
  });

  it("names the value nothing supplies, rather than saying only that it is unset", () => {
    const state = connectorState({
      ...base,
      status: { ...base.status, state: "unconfigured" },
      secret_values: [{ key: "JIRA_API_TOKEN", resolved: false }],
    });
    expect(state).toMatchObject({ tone: "warn", label: "Not configured" });
    expect(state.detail).toContain("JIRA_API_TOKEN");
  });

  it("separates a connector nobody checked from one with nothing to check", () => {
    const unchecked = { ...base, status: { ...base.status, state: "unconfigured" as const } };
    expect(connectorState(unchecked)).toMatchObject({ label: "Not checked" });
    // No probe declared is a normal, finished state — not a gap to chase.
    expect(connectorState({ ...unchecked, verify: null })).toMatchObject({ label: "No check" });
  });
});
