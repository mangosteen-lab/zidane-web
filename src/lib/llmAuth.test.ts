import { describe, expect, it } from "vitest";
import { headlessLoginMethod, preferredLoginMethod } from "./llmAuth";

describe("login method preference", () => {
  // The two providers that ask, as Pi words it today.
  const anthropic = [
    { id: "browser", label: "Browser login (default)" },
    { id: "copy_code", label: "Copy code login (headless)" },
  ];
  const codex = [
    { id: "browser", label: "Browser login (default)" },
    { id: "device_code", label: "Device code login (headless)" },
  ];

  it("prefers the login that needs no callback to this browser", () => {
    // Pi lists the browser login first and calls it the default, which is right in a
    // terminal on the agent's own machine and wrong in every case this console sees.
    expect(preferredLoginMethod(anthropic)).toBe("copy_code");
    expect(preferredLoginMethod(codex)).toBe("device_code");
  });

  it("falls back to the provider's own first choice when nothing is headless", () => {
    const bedrock = [
      { id: "bearer-token", label: "Bearer token" },
      { id: "aws-profile", label: "AWS profile" },
      { id: "credential-chain", label: "Existing AWS credential chain" },
    ];
    expect(preferredLoginMethod(bedrock)).toBe("bearer-token");
  });

  it("recognises a headless option added later by its label", () => {
    // The id list is exact for what exists; the label is what keeps a provider added
    // after this was written from defaulting to a redirect nobody can follow.
    const future = [
      { id: "browser", label: "Browser login (default)" },
      { id: "pasted_token", label: "Paste a token (headless)" },
    ];
    expect(preferredLoginMethod(future)).toBe("pasted_token");
    expect(headlessLoginMethod(future)?.id).toBe("pasted_token");
  });

  it("says nothing rather than guessing when there are no options", () => {
    expect(preferredLoginMethod([])).toBe("");
    expect(preferredLoginMethod(undefined)).toBe("");
    expect(headlessLoginMethod(undefined)).toBeUndefined();
  });
});
