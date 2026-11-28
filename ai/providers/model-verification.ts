import "server-only";
import {
  getEmbeddingCandidateCredentials,
  getProviderCredentials,
} from "@/lib/env/server";
import type { AICapability, AIProviderId } from "@/ai/providers/capabilities";

export interface CatalogModelSummary {
  id: string;
  supportsGeneration: boolean;
  supportsEmbeddings: boolean;
  supportsVision: boolean | null;
  supportsStructuredOutput: boolean | null;
  supportsTools: boolean | null;
}

export interface ProviderCatalogCheck {
  provider: AIProviderId;
  ok: boolean;
  checkedAtIso: string;
  configuredModel: string | null;
  configuredModelVerified: boolean | null;
  availableSample: string[];
  modelsById: Map<string, CatalogModelSummary>;
  error?: string;
}

export interface RuntimeInferenceStatus {
  provider: AIProviderId;
  modelId: string;
  ok: boolean;
  verifiedAtIso: string;
  latencyMs?: number;
  error?: string;
}

const CATALOG_TTL_MS = 5 * 60 * 1000;
const catalogCache = new Map<
  AIProviderId,
  { expiresAtMs: number; result: ProviderCatalogCheck }
>();

const runtimeInferenceCache = new Map<AIProviderId, RuntimeInferenceStatus>();

export function recordRuntimeInferenceResult(status: RuntimeInferenceStatus): void {
  runtimeInferenceCache.set(status.provider, status);
}

export function getRecordedInferenceStatuses(): RuntimeInferenceStatus[] {
  return Array.from(runtimeInferenceCache.values());
}

export function resetModelVerificationCachesForTests(): void {
  catalogCache.clear();
  runtimeInferenceCache.clear();
}

async function fetchWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 5000
): Promise<{
  ok: boolean;
  status: number;
  json: unknown;
  text: string;
}> {
  try {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text: text.slice(0, 300) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      json: null,
      text: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Fetches and caches live provider model listings when credentials exist.
 * Never treats env strings as valid without live API corroboration.
 */
export async function verifyProviderModelCatalog(
  provider: AIProviderId,
  options?: { forceRefresh?: boolean; configuredModelOverride?: string | null }
): Promise<ProviderCatalogCheck> {
  const now = Date.now();
  const cached = catalogCache.get(provider);
  if (!options?.forceRefresh && cached && cached.expiresAtMs > now) {
    return cached.result;
  }

  const creds = getProviderCredentials(provider);
  const embCreds =
    provider === "google" || provider === "openai"
      ? getEmbeddingCandidateCredentials().find((c) => c.provider === provider)
      : undefined;
  const apiKey = creds?.apiKey ?? embCreds?.apiKey;
  const configuredModel =
    options?.configuredModelOverride ?? creds?.model ?? embCreds?.model ?? null;

  if (!apiKey) {
    return {
      provider,
      ok: false,
      checkedAtIso: new Date().toISOString(),
      configuredModel,
      configuredModelVerified: null,
      availableSample: [],
      modelsById: new Map(),
      error: "Missing API credentials",
    };
  }

  const modelsById = new Map<string, CatalogModelSummary>();
  let ok = false;
  let error: string | undefined;

  if (provider === "google") {
    const res = await fetchWithTimeout(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
      { "x-goog-api-key": apiKey }
    );
    if (
      res.ok &&
      typeof res.json === "object" &&
      res.json !== null &&
      Array.isArray((res.json as { models?: unknown[] }).models)
    ) {
      ok = true;
      for (const raw of (res.json as { models: Array<Record<string, unknown>> })
        .models) {
        const id = String(raw.name ?? "").replace(/^models\//, "");
        if (!id) continue;
        const methods = Array.isArray(raw.supportedGenerationMethods)
          ? raw.supportedGenerationMethods.map(String)
          : [];
        const isGen = methods.includes("generateContent");
        const isEmb = methods.includes("embedContent");
        const isImageOrSpeechOnly = /(imagen|tts|veo|live|robotics)/i.test(id);
        modelsById.set(id, {
          id,
          supportsGeneration: isGen && !isImageOrSpeechOnly,
          supportsEmbeddings: isEmb,
          supportsVision: isGen && !isImageOrSpeechOnly ? true : null,
          supportsStructuredOutput: isGen && !isImageOrSpeechOnly ? true : null,
          supportsTools: isGen && !isImageOrSpeechOnly ? true : null,
        });
      }
    } else {
      error = extractErrorMessage(res.json, res.text, res.status);
    }
  } else if (provider === "openrouter") {
    const res = await fetchWithTimeout("https://openrouter.ai/api/v1/models", {
      Authorization: `Bearer ${apiKey}`,
    });
    if (
      res.ok &&
      typeof res.json === "object" &&
      res.json !== null &&
      Array.isArray((res.json as { data?: unknown[] }).data)
    ) {
      ok = true;
      for (const raw of (res.json as { data: Array<Record<string, unknown>> }).data) {
        const id = String(raw.id ?? "");
        if (!id) continue;
        const arch =
          typeof raw.architecture === "object" && raw.architecture !== null
            ? (raw.architecture as Record<string, unknown>)
            : null;
        const inputMods = Array.isArray(arch?.input_modalities)
          ? arch.input_modalities.map(String)
          : [];
        const params = Array.isArray(raw.supported_parameters)
          ? raw.supported_parameters.map(String)
          : [];
        modelsById.set(id, {
          id,
          supportsGeneration: true,
          supportsEmbeddings: false,
          supportsVision: inputMods.length > 0 ? inputMods.includes("image") : null,
          supportsStructuredOutput:
            params.length > 0
              ? params.includes("structured_outputs") || params.includes("response_format")
              : null,
          supportsTools: params.length > 0 ? params.includes("tools") : null,
        });
      }
    } else {
      error = extractErrorMessage(res.json, res.text, res.status);
    }
  } else if (provider === "groq") {
    const res = await fetchWithTimeout(
      "https://api.groq.com/openai/v1/models",
      { Authorization: `Bearer ${apiKey}` }
    );
    if (
      res.ok &&
      typeof res.json === "object" &&
      res.json !== null &&
      Array.isArray((res.json as { data?: unknown[] }).data)
    ) {
      ok = true;
      for (const raw of (res.json as { data: Array<Record<string, unknown>> }).data) {
        if (raw.active === false) continue;
        const id = String(raw.id ?? "");
        if (!id) continue;
        const isWhisperOrGuard = /(whisper|guard|tts|orpheus|playai)/i.test(id);
        modelsById.set(id, {
          id,
          supportsGeneration: !isWhisperOrGuard,
          supportsEmbeddings: false,
          supportsVision: /llama-4-(maverick|scout)/i.test(id),
          supportsStructuredOutput:
            !isWhisperOrGuard && id !== "llama-3.1-8b-instant",
          supportsTools: !isWhisperOrGuard,
        });
      }
    } else {
      error = extractErrorMessage(res.json, res.text, res.status);
    }
  } else if (provider === "openai") {
    const res = await fetchWithTimeout("https://api.openai.com/v1/models", {
      Authorization: `Bearer ${apiKey}`,
    });
    if (
      res.ok &&
      typeof res.json === "object" &&
      res.json !== null &&
      Array.isArray((res.json as { data?: unknown[] }).data)
    ) {
      ok = true;
      for (const raw of (res.json as { data: Array<Record<string, unknown>> }).data) {
        const id = String(raw.id ?? "");
        if (!id) continue;
        const isEmb = /embedding/i.test(id);
        const isAudioOrImage = /(whisper|tts|dall-e|gpt-image|moderation|realtime)/i.test(
          id
        );
        modelsById.set(id, {
          id,
          supportsGeneration: !isEmb && !isAudioOrImage,
          supportsEmbeddings: isEmb,
          supportsVision: !isEmb && !isAudioOrImage ? true : null,
          supportsStructuredOutput: !isEmb && !isAudioOrImage ? true : null,
          supportsTools: !isEmb && !isAudioOrImage ? true : null,
        });
      }
    } else {
      error = extractErrorMessage(res.json, res.text, res.status);
    }
  }

  const configuredModelVerified =
    ok && configuredModel ? modelsById.has(configuredModel) : ok ? null : false;

  const result: ProviderCatalogCheck = {
    provider,
    ok,
    checkedAtIso: new Date().toISOString(),
    configuredModel,
    configuredModelVerified,
    availableSample: Array.from(modelsById.keys()).slice(0, 12),
    modelsById,
    error,
  };

  if (ok) {
    catalogCache.set(provider, { expiresAtMs: now + CATALOG_TTL_MS, result });
  }
  return result;
}

export function isCatalogModelSupportedForCapability(
  catalog: ProviderCatalogCheck,
  modelId: string,
  capability: AICapability
): { verifiedPresent: boolean; supported: boolean; reason?: string } {
  if (!catalog.ok) {
    return {
      verifiedPresent: false,
      supported: true,
      reason: catalog.error,
    };
  }
  const entry = catalog.modelsById.get(modelId);
  if (!entry) {
    return {
      verifiedPresent: false,
      supported: false,
      reason: `Model "${modelId}" was not returned by ${catalog.provider} live catalog.`,
    };
  }
  if (capability === "embeddings") {
    return entry.supportsEmbeddings
      ? { verifiedPresent: true, supported: true }
      : {
          verifiedPresent: true,
          supported: false,
          reason: `Model "${modelId}" does not support embeddings in ${catalog.provider} catalog.`,
        };
  }
  if (!entry.supportsGeneration) {
    return {
      verifiedPresent: true,
      supported: false,
      reason: `Model "${modelId}" does not support text generation in ${catalog.provider} catalog.`,
    };
  }
  if (capability === "vision" && entry.supportsVision === false) {
    return {
      verifiedPresent: true,
      supported: false,
      reason: `Model "${modelId}" does not advertise image input support in ${catalog.provider} catalog.`,
    };
  }
  if (
    capability === "structured_output" &&
    entry.supportsStructuredOutput === false
  ) {
    return {
      verifiedPresent: true,
      supported: false,
      reason: `Model "${modelId}" does not advertise structured JSON output support.`,
    };
  }
  if (capability === "tool_calling" && entry.supportsTools === false) {
    return {
      verifiedPresent: true,
      supported: false,
      reason: `Model "${modelId}" does not advertise tool calling support.`,
    };
  }
  return { verifiedPresent: true, supported: true };
}

function extractErrorMessage(json: unknown, text: string, status: number): string {
  if (
    typeof json === "object" &&
    json !== null &&
    "error" in json &&
    typeof (json as { error?: { message?: unknown } }).error?.message === "string"
  ) {
    return (json as { error: { message: string } }).error.message;
  }
  return text || `HTTP ${status}`;
}
