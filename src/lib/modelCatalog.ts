export type ModelOption = { id: string; name: string };
export type AuthMethod = { type: "api_key" | "oauth"; name: string; subscription: boolean };
export type ModelProvider = {
  id: string;
  name: string;
  models: ModelOption[];
  auth: AuthMethod[];
  configured: boolean;
  configuredAuthType?: string;
  authSource?: string;
  reported: boolean;
};

const FALLBACK_MODEL_CATALOG: ModelProvider[] = [
  {
    id: "openai",
    name: "OpenAI",
    auth: [{ type: "api_key", name: "OpenAI API key", subscription: false }],
    configured: false,
    reported: false,
    models: [
      { id: "gpt-4.1", name: "GPT-4.1" },
      { id: "gpt-4.1-mini", name: "GPT-4.1 mini" },
      { id: "gpt-4o", name: "GPT-4o" },
      { id: "gpt-4o-mini", name: "GPT-4o mini" },
      { id: "gpt-5", name: "GPT-5" },
      { id: "gpt-5-mini", name: "GPT-5 Mini" },
      { id: "gpt-5.1", name: "GPT-5.1" },
      { id: "gpt-5.2", name: "GPT-5.2" },
      { id: "gpt-5.3-codex", name: "GPT-5.3 Codex" },
      { id: "gpt-5.4", name: "GPT-5.4" },
      { id: "gpt-5.6-sol", name: "GPT-5.6 Sol" },
      { id: "gpt-5.6-terra", name: "GPT-5.6 Terra" },
      { id: "gpt-5.6-luna", name: "GPT-5.6 Luna" },
      { id: "o3", name: "o3" },
      { id: "o4-mini", name: "o4-mini" },
    ],
  },
  {
    id: "openai-codex",
    name: "OpenAI Codex",
    auth: [
      {
        type: "oauth",
        name: "OpenAI (ChatGPT Plus/Pro)",
        subscription: true,
      },
    ],
    configured: false,
    reported: false,
    models: [
      { id: "gpt-5.3-codex-spark", name: "GPT-5.3 Codex Spark" },
      { id: "gpt-5.4", name: "GPT-5.4" },
      { id: "gpt-5.4-mini", name: "GPT-5.4 mini" },
      { id: "gpt-5.5", name: "GPT-5.5" },
      { id: "gpt-5.6-luna", name: "GPT-5.6 Luna" },
      { id: "gpt-5.6-sol", name: "GPT-5.6 Sol" },
      { id: "gpt-5.6-terra", name: "GPT-5.6 Terra" },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    auth: [
      { type: "api_key", name: "Anthropic API key", subscription: false },
      { type: "oauth", name: "Anthropic (Claude Pro/Max)", subscription: true },
    ],
    configured: false,
    reported: false,
    models: [
      { id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
      { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
      { id: "claude-opus-4-5", name: "Claude Opus 4.5" },
      { id: "claude-opus-4-6", name: "Claude Opus 4.6" },
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    auth: [{ type: "api_key", name: "DeepSeek API key", subscription: false }],
    configured: false,
    reported: false,
    models: [
      { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash" },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
    ],
  },
];

const preferredProviders = ["openai", "openai-codex", "anthropic", "google", "deepseek"];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** Safely consume the catalog an agent advertised during registration. */
export function modelCatalogFromCapabilities(capabilities: Record<string, unknown>): ModelProvider[] {
  const advertised = capabilities.model_catalog;
  if (!Array.isArray(advertised)) return FALLBACK_MODEL_CATALOG;

  const parsed = advertised.flatMap((rawProvider): ModelProvider[] => {
    const provider = record(rawProvider);
    if (!provider || typeof provider.id !== "string" || !provider.id || !Array.isArray(provider.models)) return [];
    const models = provider.models.flatMap((rawModel): ModelOption[] => {
      const model = record(rawModel);
      if (!model || typeof model.id !== "string" || !model.id) return [];
      return [{ id: model.id, name: typeof model.name === "string" && model.name ? model.name : model.id }];
    });
    const auth = Array.isArray(provider.auth) ? provider.auth.flatMap((rawMethod): AuthMethod[] => {
      const method = record(rawMethod);
      if (!method || (method.type !== "api_key" && method.type !== "oauth")) return [];
      return [{
        type: method.type,
        name: typeof method.name === "string" && method.name ? method.name : method.type,
        subscription: Boolean(method.subscription),
      }];
    }) : [];
    if (!models.length) return [];
    return [{
      id: provider.id,
      name: typeof provider.name === "string" && provider.name ? provider.name : provider.id,
      models,
      auth,
      configured: Boolean(provider.configured),
      configuredAuthType: typeof provider.configured_auth_type === "string" ? provider.configured_auth_type : undefined,
      authSource: typeof provider.auth_source === "string" ? provider.auth_source : undefined,
      reported: true,
    }];
  });

  if (!parsed.length) return FALLBACK_MODEL_CATALOG;
  return parsed.sort((left, right) => {
    const leftRank = preferredProviders.indexOf(left.id);
    const rightRank = preferredProviders.indexOf(right.id);
    if (leftRank !== rightRank) return (leftRank < 0 ? preferredProviders.length : leftRank) - (rightRank < 0 ? preferredProviders.length : rightRank);
    return left.name.localeCompare(right.name);
  });
}

export function defaultModelSelection(catalog: ModelProvider[]): { provider: string; model: string } {
  const provider = catalog.find((item) => item.id === "openai") ?? catalog[0];
  return { provider: provider?.id ?? "", model: provider?.models[0]?.id ?? "" };
}
