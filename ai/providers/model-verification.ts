import "server-only";
import {
  getEmbeddingCandidateCredentials,
  getProviderCredentials,
} from "@/lib/env/server";
import {
  isModelCompatibleWithCapability,
  VERIFIED_DEFAULT_MODELS,
  type AICapability,
  type AIProviderId,
} from "@/ai/providers/capabilities";
import { sanitizeExternalErrorMessage } from "@/lib/security/error-sanitizer";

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
const CATALOG_FAILURE_TTL_MS = 20 * 1000;
const catalogCache = new Map<
  AIProviderId,
  { expiresAtMs: number; result: ProviderCatalogCheck }
>();

const MODEL_FAILURE_COOLDOWN_MS = 90_000;
const MODEL_NOT_FOUND_COOLDOWN_MS = 60 * 60 * 1000;
const DAILY_QUOTA_COOLDOWN_MS = 60 * 60 * 1000;

export type ModelCooldownKind = "daily_quota" | "rate_limit" | "model_not_found";

interface ModelCooldownEntry {
  expiresAtMs: number;
  kind: ModelCooldownKind;
  reason: string;
}

const runtimeInferenceCache = new Map<AIProviderId, RuntimeInferenceStatus>();
const modelCooldownCache = new Map<string, ModelCooldownEntry>();

function makeModelCooldownKey(provider: AIProviderId, modelId: string): string {
  return `${provider}::${modelId}`;
}

export function classifyCooldownFromError(
  errorMessage?: string | null
): { kind: ModelCooldownKind; durationMs: number } {
  const lower = (errorMessage ?? "").toLowerCase();
  if (/(404|not found|no longer available|does not exist)/i.test(lower)) {
    return { kind: "model_not_found", durationMs: MODEL_NOT_FOUND_COOLDOWN_MS };
  }
  if (
    /per day|daily|requests per day|free_tier_requests|limit:\s*(?:0|20)\b|retry in \d+h/i.test(
      lower
    )
  ) {
    return { kind: "daily_quota", durationMs: DAILY_QUOTA_COOLDOWN_MS };
  }
  return { kind: "rate_limit", durationMs: MODEL_FAILURE_COOLDOWN_MS };
}

export function getModelCooldownEntry(
  provider: AIProviderId,
  modelId: string
): ModelCooldownEntry | null {
  const key = makeModelCooldownKey(provider, modelId);
  const entry = modelCooldownCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAtMs) {
    modelCooldownCache.delete(key);
    return null;
  }
  return entry;
}

export function isModelInFailureCooldown(
  provider: AIProviderId,
  modelId: string
): boolean {
  return getModelCooldownEntry(provider, modelId) !== null;
}

export function recordRuntimeInferenceResult(status: RuntimeInferenceStatus): void {
  runtimeInferenceCache.set(status.provider, status);
  const key = makeModelCooldownKey(status.provider, status.modelId);
  if (status.ok) {
    modelCooldownCache.delete(key);
  } else {
    const classified = classifyCooldownFromError(status.error);
    modelCooldownCache.set(key, {
      expiresAtMs: Date.now() + classified.durationMs,
      kind: classified.kind,
      reason: sanitizeExternalErrorMessage(
        status.error ?? "Inference failure",
        "Inference failure"
      ),
    });
  }
}

export function getModelCooldownSnapshots(): Array<{
  provider: AIProviderId;
  modelId: string;
  kind: ModelCooldownKind;
  expiresAtIso: string;
  reason: string;
}> {
  const now = Date.now();
  const list: Array<{
    provider: AIProviderId;
    modelId: string;
    kind: ModelCooldownKind;
    expiresAtIso: string;
    reason: string;
  }> = [];
  for (const [key, entry] of modelCooldownCache.entries()) {
    if (now >= entry.expiresAtMs) {
      modelCooldownCache.delete(key);
      continue;
    }
    const [provider, modelId] = key.split("::") as [AIProviderId, string];
    list.push({
      provider,
      modelId,
      kind: entry.kind,
      expiresAtIso: new Date(entry.expiresAtMs).toISOString(),
      reason: entry.reason,
    });
  }
  return list;
}

export function getRecordedInferenceStatuses(): RuntimeInferenceStatus[] {
  return Array.from(runtimeInferenceCache.values());
}

export function resetModelVerificationCachesForTests(): void {
  catalogCache.clear();
  runtimeInferenceCache.clear();
  modelCooldownCache.clear();
}

async function fetchWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 12_000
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
      text: sanitizeExternalErrorMessage(err, "Network request timed out or failed."),
    };
  }
}

/**
 * Fetches and caches live provider model listings when credentials exist.
 * Never treats env strings as valid without live API corroboration.
 */
export async function verifyProviderModelCatalog(
  provider: AIProviderId,
  options?: {
    forceRefresh?: boolean;
    configuredModelOverride?: string | null;
    timeoutMs?: number;
  }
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
  const fetchTimeoutMs = options?.timeoutMs ?? 12_000;

  if (provider === "google") {
    const res = await fetchWithTimeout(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
      { "x-goog-api-key": apiKey },
      fetchTimeoutMs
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
        const isImageOrSpeechOnly = /(imagen|tts|veo|live|robotics|computer-use|image-generation|deep-research|transcribe|-image($|-))/i.test(id);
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
  } else {
    catalogCache.set(provider, {
      expiresAtMs: now + CATALOG_FAILURE_TTL_MS,
      result,
    });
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
    return sanitizeExternalErrorMessage(
      (json as { error: { message: string } }).error.message,
      `HTTP ${status}`
    );
  }
  return sanitizeExternalErrorMessage(text || `HTTP ${status}`, `HTTP ${status}`);
}

const GOOGLE_GENERATION_PRIORITY = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3-flash-preview",
  "gemini-3.1-pro-preview",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
];

const PREFERRED_CATALOG_FALLBACKS: Record<
  AIProviderId,
  Partial<Record<AICapability, string[]>>
> = {
  google: {
    text: GOOGLE_GENERATION_PRIORITY,
    vision: GOOGLE_GENERATION_PRIORITY,
    structured_output: GOOGLE_GENERATION_PRIORITY,
    tool_calling: GOOGLE_GENERATION_PRIORITY,
    embeddings: ["gemini-embedding-001", "gemini-embedding-2", "text-embedding-004"],
  },
  openrouter: {
    text: ["openai/gpt-4.1-mini", "openai/gpt-4o-mini", "google/gemini-2.5-flash"],
    vision: ["openai/gpt-4.1-mini", "openai/gpt-4o-mini", "google/gemini-2.5-flash"],
    structured_output: ["openai/gpt-4.1-mini", "openai/gpt-4o-mini"],
    tool_calling: ["openai/gpt-4.1-mini", "openai/gpt-4o-mini"],
  },
  groq: {
    text: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "moonshotai/kimi-k2-instruct-0905"],
    structured_output: ["llama-3.3-70b-versatile", "moonshotai/kimi-k2-instruct-0905", "openai/gpt-oss-120b"],
    tool_calling: ["llama-3.3-70b-versatile", "moonshotai/kimi-k2-instruct-0905", "openai/gpt-oss-120b"],
  },
  openai: {
    text: ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1"],
    vision: ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1"],
    structured_output: ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1"],
    tool_calling: ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1"],
    embeddings: ["text-embedding-3-small", "text-embedding-3-large"],
  },
};

function collectCatalogVerifiedModels(
  catalog: ProviderCatalogCheck,
  capability: AICapability,
  preferredModel?: string | null
): string[] {
  const verifiedIds: string[] = [];
  const seen = new Set<string>();

  const tryAdd = (candidateId: string | undefined | null) => {
    const normalized = candidateId?.trim();
    if (!normalized || seen.has(normalized)) return;
    const staticCheck = isModelCompatibleWithCapability(
      catalog.provider,
      normalized,
      capability
    );
    if (!staticCheck.compatible) return;
    const catCheck = isCatalogModelSupportedForCapability(
      catalog,
      normalized,
      capability
    );
    if (catCheck.verifiedPresent && catCheck.supported) {
      seen.add(normalized);
      verifiedIds.push(normalized);
    }
  };

  const preferredOrder = [
    preferredModel ?? catalog.configuredModel,
    ...(PREFERRED_CATALOG_FALLBACKS[catalog.provider][capability] ?? []),
    VERIFIED_DEFAULT_MODELS[catalog.provider][capability],
  ];
  for (const modelId of preferredOrder) {
    tryAdd(modelId);
  }
  for (const candidateId of catalog.modelsById.keys()) {
    tryAdd(candidateId);
  }

  // Separate healthy models from transient RPM cooldowns, and avoid retrying daily-quota / 404 models while healthy alternatives exist
  const healthy: string[] = [];
  const transientCooldown: string[] = [];
  const exhaustedOrMissing: string[] = [];
  for (const id of verifiedIds) {
    const cooldown = getModelCooldownEntry(catalog.provider, id);
    if (!cooldown) {
      healthy.push(id);
    } else if (cooldown.kind === "daily_quota" || cooldown.kind === "model_not_found") {
      exhaustedOrMissing.push(id);
    } else {
      transientCooldown.push(id);
    }
  }
  const activePool = [...healthy, ...transientCooldown];
  return activePool.length > 0 ? activePool : exhaustedOrMissing;
}

/**
 * Discovers the best catalog-verified model for a given provider and capability
 * without trusting placeholder names from `.env.example`.
 */
export async function resolveCatalogVerifiedModelForProvider(
  provider: AIProviderId,
  capability: AICapability,
  options?: { forceRefresh?: boolean; preferredModel?: string | null }
): Promise<{
  catalogOk: boolean;
  verifiedModelId: string | null;
  availableMatches: string[];
  reason: string;
}> {
  const catalog = await verifyProviderModelCatalog(provider, {
    forceRefresh: options?.forceRefresh,
    configuredModelOverride: options?.preferredModel,
  });

  if (!catalog.ok) {
    return {
      catalogOk: false,
      verifiedModelId: null,
      availableMatches: [],
      reason: catalog.error ?? `${provider} model catalog unavailable.`,
    };
  }

  const verifiedMatches = collectCatalogVerifiedModels(
    catalog,
    capability,
    options?.preferredModel
  );
  if (verifiedMatches.length > 0) {
    return {
      catalogOk: true,
      verifiedModelId: verifiedMatches[0],
      availableMatches: verifiedMatches.slice(0, 12),
      reason: `Verified ${verifiedMatches[0]} against ${provider} live catalog for ${capability}.`,
    };
  }

  return {
    catalogOk: true,
    verifiedModelId: null,
    availableMatches: [],
    reason: `No catalog model on ${provider} supports ${capability}.`,
  };
}

/**
 * Returns an ordered list of catalog-verified intra-provider models for a capability
 * so runtime execution can fall back cleanly when one model quota/endpoint fails.
 */
export async function resolveCatalogVerifiedFallbackModelsForProvider(
  provider: AIProviderId,
  capability: AICapability,
  options?: { forceRefresh?: boolean; preferredModel?: string | null; limit?: number }
): Promise<string[]> {
  const catalog = await verifyProviderModelCatalog(provider, {
    forceRefresh: options?.forceRefresh,
    configuredModelOverride: options?.preferredModel,
  });
  if (!catalog.ok) return [];

  const limit = Math.max(1, options?.limit ?? 4);
  return collectCatalogVerifiedModels(
    catalog,
    capability,
    options?.preferredModel
  ).slice(0, limit);
}
