import { describe, expect, it } from "vitest";
import { defaultModelSelection, modelCatalogFromCapabilities } from "./modelCatalog";

describe("agent model catalog", () => {
  it("uses and orders valid provider/model values advertised by the agent", () => {
    const catalog = modelCatalogFromCapabilities({
      model_catalog: [
        { id: "z-provider", name: "Z Provider", auth: [{ type: "api_key", name: "Z key" }], models: [{ id: "z-model", name: "Z Model" }] },
        { id: "openai", name: "OpenAI", configured: true, configured_auth_type: "oauth", auth: [{ type: "oauth", name: "Subscription", subscription: true }], models: [{ id: "gpt-test", name: "GPT Test" }] },
        { id: "empty", name: "Empty", models: [] },
      ],
    });

    expect(catalog.map((provider) => provider.id)).toEqual(["openai", "z-provider"]);
    expect(catalog[0].configured).toBe(true);
    expect(catalog[0].auth).toEqual([{ type: "oauth", name: "Subscription", subscription: true }]);
    expect(defaultModelSelection(catalog)).toEqual({ provider: "openai", model: "gpt-test" });
  });

  it("falls back to selectable Pi defaults for older agents", () => {
    const catalog = modelCatalogFromCapabilities({ providers: ["openai"] });
    expect(catalog.find((provider) => provider.id === "openai")?.models).toContainEqual({ id: "gpt-4.1", name: "GPT-4.1" });
    expect(catalog.find((provider) => provider.id === "openai-codex")).toMatchObject({
      name: "OpenAI Codex",
      auth: [{ type: "oauth", name: "OpenAI (ChatGPT Plus/Pro)", subscription: true }],
    });
    expect(catalog.find((provider) => provider.id === "openai-codex")?.models).toContainEqual({ id: "gpt-5.6-sol", name: "GPT-5.6 Sol" });
    expect(catalog.find((provider) => provider.id === "anthropic")?.models.length).toBeGreaterThan(0);
    expect(catalog.find((provider) => provider.id === "deepseek")?.models.length).toBeGreaterThan(0);
    expect(catalog.every((provider) => provider.reported === false)).toBe(true);
  });
});
