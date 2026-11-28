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
  defaultEmbeddingModel?: string;
}

export const VERIFIED_DEFAULT_MODELS: Record<
  AIProviderId,
  {
    text: string;
    vision: string;
    structured_output: string;
    tool_calling: string;
    embeddings?: string;
  }
> = {
  google: {
    text: "gemini-3.5-flash-lite",
    vision: "gemini-3.5-flash-lite",
    structured_output: "gemini-3.5-flash-lite",
    tool_calling: "gemini-3.5-flash-lite",
    embeddings: "gemini-embedding-001",
  },
  openrouter: {
    text: "openai/gpt-4.1-mini",
    vision: "openai/gpt-4.1-mini",
    structured_output: "openai/gpt-4.1-mini",
    tool_calling: "openai/gpt-4.1-mini",
  },
  groq: {
    text: "llama-3.3-70b-versatile",
    vision: "llama-3.3-70b-versatile",
    structured_output: "llama-3.3-70b-versatile",
    tool_calling: "llama-3.3-70b-versatile",
  },
  openai: {
    text: "gpt-4.1-mini",
    vision: "gpt-4.1-mini",
    structured_output: "gpt-4.1-mini",
    tool_calling: "gpt-4.1-mini",
    embeddings: "text-embedding-3-small",
  },
};

export const PROVIDER_CAPABILITY_MATRIX: Record<
  AIProviderId,
  ProviderCapabilityProfile
> = {
  google: {
    provider: "google",
    defaultModel: VERIFIED_DEFAULT_MODELS.google.text,
    defaultEmbeddingModel: VERIFIED_DEFAULT_MODELS.google.embeddings,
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
    defaultModel: VERIFIED_DEFAULT_MODELS.openrouter.text,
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
    defaultModel: VERIFIED_DEFAULT_MODELS.groq.text,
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
    defaultModel: VERIFIED_DEFAULT_MODELS.openai.text,
    defaultEmbeddingModel: VERIFIED_DEFAULT_MODELS.openai.embeddings,
    capabilities: {
      text: true,
      vision: true,
      structured_output: true,
      tool_calling: true,
      embeddings: true,
    },
  },
};

/**
 * Validates model-level suitability beyond provider defaults so specialized
 * TTS/image-gen/whisper/moderation/non-schema models are excluded early.
 */
export function isModelCompatibleWithCapability(
  provider: AIProviderId,
  modelId: string,
  capability: AICapability
): { compatible: boolean; reason?: string } {
  const profile = PROVIDER_CAPABILITY_MATRIX[provider];
  if (!profile.capabilities[capability]) {
    return {
      compatible: false,
      reason: `Provider "${provider}" does not support capability "${capability}".`,
    };
  }

  const lower = modelId.trim().toLowerCase();
  if (!lower) {
    return { compatible: false, reason: "Model ID is empty." };
  }

  if (capability === "embeddings") {
    if (!/(embedding|embed)/i.test(lower)) {
      return {
        compatible: false,
        reason: `Model "${modelId}" does not appear to be an embedding model.`,
      };
    }
    return { compatible: true };
  }

  // Non-embedding calls must reject pure audio/embedding/image-generation/guard models
  if (
    /(embedding|embed|tts|whisper|transcribe|imagen|dall-e|sora|veo|prompt-guard|llama-guard|image-generation|computer-use|robotics|deep-research|live-preview|-image($|-))/i.test(
      lower
    )
  ) {
    return {
      compatible: false,
      reason: `Model "${modelId}" is not compatible with "${capability}" generation.`,
    };
  }

  if (
    provider === "groq" &&
    capability === "structured_output" &&
    lower === "llama-3.1-8b-instant"
  ) {
    return {
      compatible: false,
      reason: `Groq model "${modelId}" does not support strict JSON schema outputs.`,
    };
  }

  return { compatible: true };
}

/**
 * Builds ordered unique model candidates for a provider+capability, keeping
 * configured env model first (if compatible) followed by verified provider default.
 */
export function buildCandidateModelsForProvider(
  provider: AIProviderId,
  configuredModel: string,
  capability: AICapability
): string[] {
  const fallbackDefault =
    VERIFIED_DEFAULT_MODELS[provider][capability] ??
    PROVIDER_CAPABILITY_MATRIX[provider].defaultModel;

  const rawCandidates = [configuredModel.trim(), fallbackDefault].filter(
    (m): m is string => m.length > 0
  );

  const unique: string[] = [];
  for (const model of rawCandidates) {
    if (unique.includes(model)) continue;
    const compat = isModelCompatibleWithCapability(provider, model, capability);
    if (compat.compatible) {
      unique.push(model);
    }
  }
  return unique;
}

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
  crossProviderFallbackEnabled: boolean;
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
      crossProviderFallbackEnabled: false,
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
    crossProviderFallbackEnabled: fallbacks.length > 0,
    fallbackChain: fallbacks,
    reason: `Selected ${selected.provider} (${selected.model}) for capability "${params.capability}".`,
  };
}
