import "server-only";
import {
  generateText,
  Output,
  stepCountIs,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAI } from "@ai-sdk/openai";
import type { z } from "zod";
import { getProviderCredentials, getServerEnv } from "@/lib/env/server";
import { resolveIsolatedE2EMockModels } from "@/lib/env/test-harness";
import {
  buildCandidateModelsForProvider,
  type AICapability,
  type AIProviderId,
} from "@/ai/providers/capabilities";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  isCatalogModelSupportedForCapability,
  recordRuntimeInferenceResult,
  resolveCatalogVerifiedFallbackModelsForProvider,
  verifyProviderModelCatalog,
} from "@/ai/providers/model-verification";
import { sanitizeExternalErrorMessage } from "@/lib/security/error-sanitizer";

export type AIErrorCategory =
  | "auth"
  | "model_not_found"
  | "quota_exhausted"
  | "rate_limit"
  | "timeout"
  | "aborted"
  | "schema_validation"
  | "capability_unsupported"
  | "network"
  | "unknown";

export interface ClassifiedAIError {
  category: AIErrorCategory;
  retryable: boolean;
  sanitizedMessage: string;
}

export interface NormalizedTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface ExecutedToolCallRecord {
  toolCallId: string;
  toolName: string;
  input: Record<string, unknown>;
}

export interface AttemptExecutionTrace {
  provider: string;
  modelId: string;
  ok: boolean;
  latencyMs: number;
  errorCategory?: AIErrorCategory;
  errorMessage?: string;
}

export interface AIModelOverrideEntry {
  provider: AIProviderId;
  modelId: string;
  model: LanguageModel;
}

export interface ExecuteAICallResult<TOutput> {
  ok: boolean;
  executionMode: "ai" | "mock_test" | "deterministic";
  isMockedTest: boolean;
  executedProvider: AIProviderId | "deterministic";
  executedModelId: string;
  crossProviderFallbackEnabled: boolean;
  sameProviderModelFallbackEnabled: boolean;
  output: TOutput | null;
  text: string | null;
  usage: NormalizedTokenUsage | null;
  toolCalls: ExecutedToolCallRecord[];
  stepsCount: number;
  attemptEvents: AttemptExecutionTrace[];
  fallbackReasons: string[];
  latencyMs: number;
  errorCategory?: AIErrorCategory;
  errorMessage?: string;
}

export function classifyAIError(err: unknown): ClassifiedAIError {
  const sanitizedMessage = sanitizeExternalErrorMessage(err);
  const anyErr = err as { statusCode?: unknown; name?: unknown } | null;
  const statusCode =
    typeof anyErr?.statusCode === "number" ? anyErr.statusCode : undefined;
  const lower = sanitizedMessage.toLowerCase();

  if (
    anyErr?.name === "AbortError" ||
    /abort|cancelled by caller|deadline|timed? out/i.test(lower)
  ) {
    const isTimeout = /timeout|timed? out|deadline/i.test(lower);
    return {
      category: isTimeout ? "timeout" : "aborted",
      retryable: false,
      sanitizedMessage,
    };
  }
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    /\b(401|403|unauthorized|invalid api key|api key not valid|forbidden|permission_denied)\b/i.test(
      lower
    )
  ) {
    return { category: "auth", retryable: false, sanitizedMessage };
  }
  if (
    statusCode === 404 ||
    /\b(404|model not found|does not exist|is not found for api version)\b/i.test(
      lower
    )
  ) {
    return { category: "model_not_found", retryable: false, sanitizedMessage };
  }
  if (
    statusCode === 429 ||
    /\b(429|rate limit|quota exceeded|resource_exhausted|quota|too many requests)\b/i.test(
      lower
    )
  ) {
    const isDailyExhausted =
      /per day|daily|requests per day|free_tier_requests|limit:\s*(?:0|20)\b|retry in \d+h/i.test(
        lower
      );
    return {
      category: isDailyExhausted ? "quota_exhausted" : "rate_limit",
      retryable: !isDailyExhausted,
      sanitizedMessage,
    };
  }
  if (
    statusCode === 503 ||
    /\b(503|high demand|overloaded|service unavailable)\b/i.test(lower)
  ) {
    return { category: "rate_limit", retryable: true, sanitizedMessage };
  }
  if (/no output generated|json|schema|zod|validation|parse/i.test(lower)) {
    return { category: "schema_validation", retryable: false, sanitizedMessage };
  }
  if (/unsupported|does not support|modality|image input/i.test(lower)) {
    return { category: "capability_unsupported", retryable: false, sanitizedMessage };
  }
  if (
    statusCode === 502 ||
    statusCode === 504 ||
    /fetch failed|econnreset|enotfound|econnrefused|network|socket/i.test(lower)
  ) {
    return { category: "network", retryable: true, sanitizedMessage };
  }
  return { category: "unknown", retryable: true, sanitizedMessage };
}

function createLiveLanguageModel(
  provider: AIProviderId,
  modelId: string
): LanguageModel | null {
  const creds = getProviderCredentials(provider);
  if (!creds?.apiKey) return null;

  switch (provider) {
    case "google": {
      const google = createGoogleGenerativeAI({ apiKey: creds.apiKey });
      return google.languageModel(modelId);
    }
    case "openrouter": {
      const env = getServerEnv();
      const openrouter = createOpenRouter({
        apiKey: creds.apiKey,
        appName: env.NEXT_PUBLIC_APP_NAME,
        appUrl: env.NEXT_PUBLIC_APP_URL,
      });
      return openrouter.chat(modelId);
    }
    case "groq": {
      const groq = createGroq({ apiKey: creds.apiKey });
      return groq.languageModel(modelId);
    }
    case "openai": {
      const openai = createOpenAI({ apiKey: creds.apiKey });
      return openai.chat(modelId);
    }
  }
}

export function extractTokenUsage(usage: unknown): NormalizedTokenUsage | null {
  if (!usage || typeof usage !== "object") return null;
  const raw = usage as Record<string, unknown>;

  const readTokenCount = (val: unknown): number | undefined => {
    if (typeof val === "number" && Number.isFinite(val)) return Math.trunc(val);
    if (
      val &&
      typeof val === "object" &&
      "total" in val &&
      typeof (val as { total?: unknown }).total === "number" &&
      Number.isFinite((val as { total: number }).total)
    ) {
      return Math.trunc((val as { total: number }).total);
    }
    return undefined;
  };

  const inputTokens =
    readTokenCount(raw.inputTokens) ?? readTokenCount(raw.promptTokens);
  const outputTokens =
    readTokenCount(raw.outputTokens) ?? readTokenCount(raw.completionTokens);
  const rawTotal = readTokenCount(raw.totalTokens);
  const totalTokens =
    rawTotal ??
    (inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : undefined);

  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined
  ) {
    return null;
  }

  return { inputTokens, outputTokens, totalTokens };
}

interface CandidateAttempt {
  provider: AIProviderId;
  modelId: string;
  model: LanguageModel;
}

async function buildExecutionCandidates(params: {
  capability: AICapability;
  overrideModels?: AIModelOverrideEntry[];
  verifyCatalog?: boolean;
  targetProvider?: AIProviderId;
  allowCrossProviderFallback: boolean;
  allowSameProviderModelFallback: boolean;
  deadlineAtMs: number;
}): Promise<{
  candidates: CandidateAttempt[];
  preflightReasons: string[];
  isMockOverride: boolean;
}> {
  const preflightReasons: string[] = [];

  if (params.overrideModels && params.overrideModels.length > 0) {
    return {
      candidates: params.overrideModels.map((entry) => ({
        provider: entry.provider,
        modelId: entry.modelId,
        model: entry.model,
      })),
      preflightReasons,
      isMockOverride: true,
    };
  }

  const isolatedHarness = await resolveIsolatedE2EMockModels(params.capability);
  if (isolatedHarness && isolatedHarness.length > 0) {
    return {
      candidates: isolatedHarness,
      preflightReasons,
      isMockOverride: true,
    };
  }

  let orderedRouteEntries: Array<{ provider: AIProviderId; model: string }> = [];

  if (params.targetProvider) {
    const creds = getProviderCredentials(params.targetProvider);
    if (!creds) {
      preflightReasons.push(
        `Missing API credentials for target provider "${params.targetProvider}".`
      );
      return { candidates: [], preflightReasons, isMockOverride: false };
    }
    orderedRouteEntries = [{ provider: params.targetProvider, model: creds.model }];
  } else {
    const aiConfig = resolveAICapability(params.capability);
    if (aiConfig.route.mode === "deterministic_fallback") {
      preflightReasons.push(aiConfig.route.reason);
      return { candidates: [], preflightReasons, isMockOverride: false };
    }

    orderedRouteEntries = params.allowCrossProviderFallback
      ? [
          {
            provider: aiConfig.route.selectedProvider as AIProviderId,
            model: aiConfig.route.selectedModelId,
          },
          ...aiConfig.route.fallbackChain,
        ]
      : [
          {
            provider: aiConfig.route.selectedProvider as AIProviderId,
            model: aiConfig.route.selectedModelId,
          },
        ];
  }

  const candidates: CandidateAttempt[] = [];
  for (const entry of orderedRouteEntries) {
    if (params.deadlineAtMs - Date.now() < 200) {
      preflightReasons.push("Overall execution budget exhausted before candidate discovery.");
      break;
    }

    let modelIds = params.allowSameProviderModelFallback
      ? buildCandidateModelsForProvider(
          entry.provider,
          entry.model,
          params.capability
        )
      : [entry.model.trim()].filter((m) => m.length > 0);
    if (modelIds.length === 0) {
      preflightReasons.push(
        `No compatible models for ${entry.provider} (${params.capability}).`
      );
      continue;
    }

    let catalog = null;
    if (params.verifyCatalog !== false) {
      const remainingBeforeCatalogMs = params.deadlineAtMs - Date.now();
      const catalogTimeoutMs = Math.min(
        12_000,
        Math.max(2_500, Math.floor(remainingBeforeCatalogMs * 0.35))
      );
      catalog = await verifyProviderModelCatalog(entry.provider, {
        configuredModelOverride: entry.model,
        timeoutMs: catalogTimeoutMs,
      });
      if (!catalog.ok && catalog.error) {
        preflightReasons.push(
          `${entry.provider} catalog check warning: ${sanitizeExternalErrorMessage(catalog.error)}`
        );
      } else if (catalog.ok && params.allowSameProviderModelFallback) {
        const dynamicFallbacks =
          await resolveCatalogVerifiedFallbackModelsForProvider(
            entry.provider,
            params.capability,
            { preferredModel: entry.model, limit: 6 }
          );
        if (dynamicFallbacks.length > 0) {
          modelIds = dynamicFallbacks;
        }
      }
    }

    for (const modelId of modelIds) {
      if (catalog && catalog.ok) {
        const support = isCatalogModelSupportedForCapability(
          catalog,
          modelId,
          params.capability
        );
        if (!support.supported) {
          preflightReasons.push(
            support.reason ??
              `Model ${modelId} excluded by ${entry.provider} catalog check.`
          );
          continue;
        }
      }

      const model = createLiveLanguageModel(entry.provider, modelId);
      if (model) {
        candidates.push({ provider: entry.provider, modelId, model });
      }
    }
  }

  return { candidates, preflightReasons, isMockOverride: false };
}

/**
 * Executes a structured object or text inference call through Vercel AI SDK v7
 * with strict Zod validation, bounded tool steps, output token limits,
 * caller cancellation, error classification, overall execution deadline, and
 * strict isolation between mock test runs and live provider health verification.
 */
export async function executeAIInference<TSchema extends z.ZodTypeAny>(params: {
  capability: AICapability;
  system: string;
  prompt?: string;
  messages?: ModelMessage[];
  schema?: TSchema;
  tools?: ToolSet;
  maxSteps?: number;
  maxRetries?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  temperature?: number;
  targetProvider?: AIProviderId;
  /** Disables cross-provider fallback (preserves compatible same-provider model fallback unless disableSameProviderFallback=true). */
  disableFallback?: boolean;
  disableSameProviderFallback?: boolean;
  overrideModels?: AIModelOverrideEntry[];
  verifyCatalog?: boolean;
}): Promise<ExecuteAICallResult<z.infer<TSchema>>> {
  const safeEnv = (() => {
    try {
      return getServerEnv();
    } catch (err) {
      if (params.overrideModels && params.overrideModels.length > 0) {
        return null;
      }
      throw err;
    }
  })();

  const maxSteps = Math.min(Math.max(params.maxSteps ?? safeEnv?.AI_MAX_STEPS ?? 6, 1), 12);
  const maxRetries = Math.min(Math.max(params.maxRetries ?? safeEnv?.AI_MAX_RETRIES ?? 1, 0), 3);
  const maxOutputTokens = Math.min(Math.max(params.maxOutputTokens ?? 1400, 128), 4096);
  const overallTimeoutMs =
    params.timeoutMs ?? safeEnv?.AI_REQUEST_TIMEOUT_MS ?? 30_000;
  const allowCrossProviderFallback = Boolean(
    safeEnv?.AI_FALLBACK_ENABLED && !params.disableFallback && !params.targetProvider
  );
  const allowSameProviderModelFallback = !params.disableSameProviderFallback;
  const startedAt = Date.now();
  const deadlineAtMs = startedAt + overallTimeoutMs;

  if (params.abortSignal?.aborted) {
    return {
      ok: false,
      executionMode: "deterministic",
      isMockedTest: Boolean(params.overrideModels?.length),
      executedProvider: "deterministic",
      executedModelId: "deterministic-v1",
      crossProviderFallbackEnabled: allowCrossProviderFallback,
      sameProviderModelFallbackEnabled: allowSameProviderModelFallback,
      output: null,
      text: null,
      usage: null,
      toolCalls: [],
      stepsCount: 0,
      attemptEvents: [],
      fallbackReasons: ["Request aborted by caller before execution started."],
      latencyMs: Date.now() - startedAt,
      errorCategory: "aborted",
      errorMessage: "Request aborted by caller.",
    };
  }

  const { candidates, preflightReasons, isMockOverride } =
    await buildExecutionCandidates({
      capability: params.capability,
      overrideModels: params.overrideModels,
      verifyCatalog: params.verifyCatalog,
      targetProvider: params.targetProvider,
      allowCrossProviderFallback,
      allowSameProviderModelFallback,
      deadlineAtMs,
    });

  const fallbackReasons = [...preflightReasons];
  const attemptEvents: AttemptExecutionTrace[] = [];

  if (candidates.length === 0) {
    return {
      ok: false,
      executionMode: "deterministic",
      isMockedTest: isMockOverride,
      executedProvider: "deterministic",
      executedModelId: "deterministic-v1",
      crossProviderFallbackEnabled: allowCrossProviderFallback,
      sameProviderModelFallbackEnabled: allowSameProviderModelFallback,
      output: null,
      text: null,
      usage: null,
      toolCalls: [],
      stepsCount: 0,
      attemptEvents,
      fallbackReasons,
      latencyMs: Date.now() - startedAt,
      errorMessage: fallbackReasons[0] ?? "No eligible AI provider configured.",
    };
  }

  const failedAuthProviders = new Set<AIProviderId>();
  let lastErrorCategory: AIErrorCategory | undefined;

  for (let i = 0; i < candidates.length; i++) {
    if (params.abortSignal?.aborted) {
      lastErrorCategory = "aborted";
      fallbackReasons.push("AI execution cancelled by caller signal; skipping fallbacks.");
      break;
    }

    const candidate = candidates[i];
    if (failedAuthProviders.has(candidate.provider)) {
      fallbackReasons.push(
        `Skipped ${candidate.provider} (${candidate.modelId}) after earlier auth failure.`
      );
      continue;
    }

    const remainingMs = deadlineAtMs - Date.now();
    if (remainingMs < 150) {
      lastErrorCategory = "timeout";
      fallbackReasons.push(
        `Overall inference deadline (${overallTimeoutMs}ms) exhausted before ${candidate.provider} (${candidate.modelId}).`
      );
      break;
    }

    const remainingCandidates = candidates.length - i;
    const divisor =
      remainingCandidates <= 1
        ? 1
        : i === 0 || remainingMs < 9_000
          ? 2
          : Math.min(remainingCandidates, 3);
    const perAttemptBudgetMs =
      remainingCandidates > 1
        ? Math.min(
            remainingMs,
            Math.max(150, Math.ceil(remainingMs / divisor))
          )
        : remainingMs;

    const effectiveRetries =
      perAttemptBudgetMs < 4000 || remainingCandidates > 1
        ? 0
        : Math.min(maxRetries, 1);

    const attemptStart = Date.now();
    try {
      const promptInput =
        params.messages !== undefined
          ? { messages: params.messages }
          : { prompt: params.prompt ?? "" };

      const timeoutSignal = AbortSignal.timeout(perAttemptBudgetMs);
      const combinedSignal = params.abortSignal
        ? AbortSignal.any([params.abortSignal, timeoutSignal])
        : timeoutSignal;

      const commonArgs = {
        model: candidate.model,
        system: params.system,
        ...promptInput,
        ...(params.tools
          ? {
              tools: params.tools,
              stopWhen: stepCountIs(maxSteps),
            }
          : {}),
        maxOutputTokens,
        maxRetries: effectiveRetries,
        temperature: params.temperature ?? 0.2,
        abortSignal: combinedSignal,
      };

      const result = params.schema
        ? await generateText({
            ...commonArgs,
            output: Output.object({ schema: params.schema }),
          })
        : await generateText(commonArgs);

      const attemptLatency = Date.now() - attemptStart;
      const usage = extractTokenUsage(result.usage);
      const parsedOutput = params.schema
        ? params.schema.parse((result as { output?: unknown }).output)
        : null;

      const toolCalls: ExecutedToolCallRecord[] = Array.isArray(result.steps)
        ? result.steps.flatMap((step) =>
            (step.toolCalls ?? []).map((call) => ({
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              input:
                call.input && typeof call.input === "object"
                  ? (call.input as Record<string, unknown>)
                  : {},
            }))
          )
        : [];

      attemptEvents.push({
        provider: candidate.provider,
        modelId: candidate.modelId,
        ok: true,
        latencyMs: attemptLatency,
      });

      // Mock adapters MUST never mark live provider health verification as passing
      if (!isMockOverride) {
        recordRuntimeInferenceResult({
          provider: candidate.provider,
          modelId: candidate.modelId,
          ok: true,
          verifiedAtIso: new Date().toISOString(),
          latencyMs: attemptLatency,
        });
      }

      return {
        ok: true,
        executionMode: isMockOverride ? "mock_test" : "ai",
        isMockedTest: isMockOverride,
        executedProvider: candidate.provider,
        executedModelId: candidate.modelId,
        crossProviderFallbackEnabled: allowCrossProviderFallback,
        sameProviderModelFallbackEnabled: allowSameProviderModelFallback,
        output: parsedOutput,
        text: result.text || null,
        usage,
        toolCalls,
        stepsCount: Array.isArray(result.steps) ? result.steps.length : 1,
        attemptEvents,
        fallbackReasons,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      const classified = classifyAIError(err);
      const attemptLatency = Date.now() - attemptStart;

      // Distinguish external caller abort cleanly
      if (params.abortSignal?.aborted) {
        classified.category = "aborted";
      }

      lastErrorCategory = classified.category;
      if (classified.category === "auth") {
        failedAuthProviders.add(candidate.provider);
      }

      attemptEvents.push({
        provider: candidate.provider,
        modelId: candidate.modelId,
        ok: false,
        latencyMs: attemptLatency,
        errorCategory: classified.category,
        errorMessage: classified.sanitizedMessage,
      });

      fallbackReasons.push(
        `${candidate.provider} (${candidate.modelId}) [${classified.category}] failed: ${classified.sanitizedMessage}`
      );

      if (!isMockOverride) {
        recordRuntimeInferenceResult({
          provider: candidate.provider,
          modelId: candidate.modelId,
          ok: false,
          verifiedAtIso: new Date().toISOString(),
          latencyMs: attemptLatency,
          error: classified.sanitizedMessage,
        });
      }

      if (params.abortSignal?.aborted) {
        break;
      }
    }
  }

  return {
    ok: false,
    executionMode: "deterministic",
    isMockedTest: isMockOverride,
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    crossProviderFallbackEnabled: allowCrossProviderFallback,
    sameProviderModelFallbackEnabled: allowSameProviderModelFallback,
    output: null,
    text: null,
    usage: null,
    toolCalls: [],
    stepsCount: 0,
    attemptEvents,
    fallbackReasons,
    latencyMs: Date.now() - startedAt,
    errorCategory: lastErrorCategory,
    errorMessage:
      fallbackReasons[fallbackReasons.length - 1] ??
      "All configured AI providers failed; fell back to deterministic mode.",
  };
}
