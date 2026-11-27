export type AIProviderId = "google" | "openrouter" | "groq" | "openai";

export type AICapability =
  | "text"
  | "vision"
  | "structured_output"
  | "tool_calling"
  | "embeddings";

export interface ProviderCapabilityProfile {
  provider: AIProviderId;
  capabilities: Record<AICapability, boolean>;
  defaultModel: string;
}

export const PROVIDER_CAPABILITY_MATRIX: Record<
  AIProviderId,
  ProviderCapabilityProfile
> = {
  google: {
    provider: "google",
    defaultModel: "gemini-2.5-flash",
    capabilities: {
      text: true,
      vision: true,
      structured_output: true,
      tool_calling: true,
      embeddings: true,
    },
  },
  openrouter: {
    provider: "openrouter",
    defaultModel: "openai/gpt-4.1-mini",
    capabilities: {
      text: true,
      vision: true,
      structured_output: true,
      tool_calling: true,
      embeddings: false,
    },
  },
  groq: {
    provider: "groq",
    defaultModel: "llama-3.3-70b-versatile",
    capabilities: {
      text: true,
      vision: false,
      structured_output: true,
      tool_calling: true,
      embeddings: false,
    },
  },
  openai: {
    provider: "openai",
    defaultModel: "gpt-4.1-mini",
    capabilities: {
      text: true,
      vision: true,
      structured_output: true,
      tool_calling: true,
      embeddings: true,
    },
  },
};

export interface ConfiguredProviderEntry {
  provider: AIProviderId;
  model: string;
  hasKey: boolean;
}

export interface AICapabilityResolution {
  capability: AICapability;
  mode: "provider_ready" | "deterministic_fallback";
  selectedProvider: AIProviderId | "deterministic";
  selectedModelId: string;
  fallbackChain: Array<{ provider: AIProviderId; model: string }>;
  reason: string;
}

/**
 * Pure capability router that orders primary and fallback providers based on
 * supported modalities and configured credentials. When no eligible provider has
 * credentials, falls back gracefully to deterministic execution.
 */
export function selectAICapabilityRoute(params: {
  capability: AICapability;
  primaryProvider: AIProviderId;
  fallbackProviders: AIProviderId[];
  configured: ConfiguredProviderEntry[];
}): AICapabilityResolution {
  const orderedProviders = Array.from(
    new Set<AIProviderId>([params.primaryProvider, ...params.fallbackProviders])
  );

  const byProvider = new Map(params.configured.map((c) => [c.provider, c]));

  const eligible: Array<{ provider: AIProviderId; model: string }> = [];
  for (const providerId of orderedProviders) {
    const profile = PROVIDER_CAPABILITY_MATRIX[providerId];
    const creds = byProvider.get(providerId);
    if (!profile.capabilities[params.capability]) continue;
    if (!creds || !creds.hasKey) continue;
    eligible.push({
      provider: providerId,
      model: creds.model || profile.defaultModel,
    });
  }

  if (eligible.length === 0) {
    return {
      capability: params.capability,
      mode: "deterministic_fallback",
      selectedProvider: "deterministic",
      selectedModelId: "deterministic-v1",
      fallbackChain: [],
      reason: `No API credentials configured for capability "${params.capability}"; using deterministic engine.`,
    };
  }

  const [selected, ...fallbacks] = eligible;
  return {
    capability: params.capability,
    mode: "provider_ready",
    selectedProvider: selected.provider,
    selectedModelId: selected.model,
    fallbackChain: fallbacks,
    reason: `Selected ${selected.provider} (${selected.model}) for capability "${params.capability}".`,
  };
}
