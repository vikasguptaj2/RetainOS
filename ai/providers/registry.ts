import "server-only";
import {
  getConfiguredFallbackProviders,
  getEmbeddingCandidateCredentials,
  getProviderCredentials,
  getServerEnv,
  type EmbeddingCredentials,
} from "@/lib/env/server";
import {
  selectAICapabilityRoute,
  type AICapability,
  type AICapabilityResolution,
  type AIProviderId,
} from "@/ai/providers/capabilities";

const ALL_PROVIDERS: AIProviderId[] = ["google", "openrouter", "groq", "openai"];

export interface AIExecutionConfig {
  maxSteps: number;
  maxRetries: number;
  timeoutMs: number;
  route: AICapabilityResolution;
}

export interface EmbeddingExecutionConfig {
  timeoutMs: number;
  maxRetries: number;
  candidates: EmbeddingCredentials[];
  mode: "provider_ready" | "keyword_only";
  reason: string;
}

/**
 * Resolves the active AI capability route from validated server environment variables.
 * Never throws when AI keys are omitted; instead signals `deterministic_fallback`.
 */
export function resolveAICapability(
  capability: AICapability
): AIExecutionConfig {
  const env = getServerEnv();

  const configured = ALL_PROVIDERS.map((provider) => {
    const creds = getProviderCredentials(provider);
    return {
      provider,
      model: creds?.model ?? "",
      hasKey: Boolean(creds?.apiKey),
    };
  });

  const route = selectAICapabilityRoute({
    capability,
    primaryProvider: env.AI_PRIMARY_PROVIDER,
    fallbackProviders: getConfiguredFallbackProviders(),
    configured,
  });

  return {
    maxSteps: env.AI_MAX_STEPS,
    maxRetries: env.AI_MAX_RETRIES,
    timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
    route,
  };
}

/**
 * Resolves embedding routing independently of language generation routing so
 * OpenRouter/Groq are never mistakenly invoked for vector generation.
 */
export function resolveEmbeddingCapability(): EmbeddingExecutionConfig {
  const env = getServerEnv();
  const candidates = getEmbeddingCandidateCredentials();

  if (candidates.length === 0) {
    return {
      timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
      maxRetries: env.AI_MAX_RETRIES,
      candidates: [],
      mode: "keyword_only",
      reason:
        "No embedding API credentials configured (Google or OpenAI); using PostgreSQL full-text keyword search.",
    };
  }

  return {
    timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
    maxRetries: env.AI_MAX_RETRIES,
    candidates,
    mode: "provider_ready",
    reason: `Embedding primary ${candidates[0].provider} (${candidates[0].model}, ${candidates[0].dimensions}d) ready.`,
  };
}
