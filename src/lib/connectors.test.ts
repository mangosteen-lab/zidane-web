import { describe, expect, it } from "vitest";
import {
  type TemplateInput,
  describeCheck,
  describeExpiry,
  initialValues,
  inputLabel,
  malformedInput,
  missingInputs,
  valueNames,
} from "./connectors";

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
