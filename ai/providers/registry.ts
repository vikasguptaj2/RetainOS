import "server-only";
import {
  getConfiguredFallbackProviders,
  getProviderCredentials,
  getServerEnv,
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
