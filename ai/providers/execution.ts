import "server-only";
import { generateText, Output, stepCountIs, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAI } from "@ai-sdk/openai";
import type { z } from "zod";
import { getProviderCredentials, getServerEnv } from "@/lib/env/server";
import {
  buildCandidateModelsForProvider,
  type AICapability,
  type AIProviderId,
} from "@/ai/providers/capabilities";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  isCatalogModelSupportedForCapability,
  recordRuntimeInferenceResult,
  verifyProviderModelCatalog,
} from "@/ai/providers/model-verification";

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

export interface AIModelOverrideEntry {
  provider: AIProviderId;
  modelId: string;
  model: LanguageModel;
}

export interface ExecuteAICallResult<TOutput> {
  ok: boolean;
  executionMode: "ai" | "deterministic";
  executedProvider: AIProviderId | "deterministic";
  executedModelId: string;
  output: TOutput | null;
  text: string | null;
  usage: NormalizedTokenUsage | null;
  toolCalls: ExecutedToolCallRecord[];
  stepsCount: number;
  fallbackReasons: string[];
  latencyMs: number;
  errorMessage?: string;
}

export type LanguageModelFactory = (
  provider: AIProviderId,
  modelId: string
) => LanguageModel | null;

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
      typeof (val as { total?: unknown }).total === "number"
    ) {
      return Math.trunc((val as { total: number }).total);
    }
    return undefined;
  };

  const inputTokens = readTokenCount(raw.inputTokens);
  const outputTokens = readTokenCount(raw.outputTokens);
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

function summarizeError(err: unknown): string {
  if (err instanceof Error) {
    const anyErr = err as Error & { statusCode?: number; cause?: unknown };
    const statusPrefix =
      typeof anyErr.statusCode === "number" ? `[HTTP ${anyErr.statusCode}] ` : "";
    return `${statusPrefix}${anyErr.message}`.slice(0, 260);
  }
  return String(err).slice(0, 260);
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
}): Promise<{ candidates: CandidateAttempt[]; preflightReasons: string[] }> {
  const preflightReasons: string[] = [];

  if (params.overrideModels && params.overrideModels.length > 0) {
    return {
      candidates: params.overrideModels.map((entry) => ({
        provider: entry.provider,
        modelId: entry.modelId,
        model: entry.model,
      })),
      preflightReasons,
    };
  }

  const aiConfig = resolveAICapability(params.capability);
  if (aiConfig.route.mode === "deterministic_fallback") {
    preflightReasons.push(aiConfig.route.reason);
    return { candidates: [], preflightReasons };
  }

  const orderedRouteEntries = [
    {
      provider: aiConfig.route.selectedProvider as AIProviderId,
      model: aiConfig.route.selectedModelId,
    },
    ...aiConfig.route.fallbackChain,
  ];

  const candidates: CandidateAttempt[] = [];
  for (const entry of orderedRouteEntries) {
    const modelIds = buildCandidateModelsForProvider(
      entry.provider,
      entry.model,
      params.capability
    );
    if (modelIds.length === 0) {
      preflightReasons.push(
        `No compatible models for ${entry.provider} (${params.capability}).`
      );
      continue;
    }

    let catalog = null;
    if (params.verifyCatalog !== false) {
      catalog = await verifyProviderModelCatalog(entry.provider, {
        configuredModelOverride: entry.model,
      });
      if (!catalog.ok && catalog.error) {
        preflightReasons.push(
          `${entry.provider} catalog check warning: ${catalog.error}`
        );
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

  return { candidates, preflightReasons };
}

/**
 * Executes a structured object or text inference call through Vercel AI SDK v7
 * with strict Zod validation, bounded tool steps, per-attempt timeout, retries,
 * and automatic runtime provider/model fallback.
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
  timeoutMs?: number;
  temperature?: number;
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

  const maxSteps = params.maxSteps ?? safeEnv?.AI_MAX_STEPS ?? 6;
  const maxRetries = params.maxRetries ?? safeEnv?.AI_MAX_RETRIES ?? 1;
  const timeoutMs =
    params.timeoutMs ?? safeEnv?.AI_REQUEST_TIMEOUT_MS ?? 30_000;
  const startedAt = Date.now();

  const { candidates, preflightReasons } = await buildExecutionCandidates({
    capability: params.capability,
    overrideModels: params.overrideModels,
    verifyCatalog: params.verifyCatalog,
  });

  const fallbackReasons = [...preflightReasons];

  if (candidates.length === 0) {
    return {
      ok: false,
      executionMode: "deterministic",
      executedProvider: "deterministic",
      executedModelId: "deterministic-v1",
      output: null,
      text: null,
      usage: null,
      toolCalls: [],
      stepsCount: 0,
      fallbackReasons,
      latencyMs: Date.now() - startedAt,
      errorMessage: fallbackReasons[0] ?? "No eligible AI provider configured.",
    };
  }

  for (const candidate of candidates) {
    const attemptStart = Date.now();
    try {
      const promptInput =
        params.messages !== undefined
          ? { messages: params.messages }
          : { prompt: params.prompt ?? "" };

      const commonArgs = {
        model: candidate.model,
        system: params.system,
        ...promptInput,
        ...(params.tools
          ? {
              tools: params.tools,
              stopWhen: stepCountIs(Math.max(1, maxSteps)),
            }
          : {}),
        maxRetries,
        temperature: params.temperature ?? 0.2,
        abortSignal: AbortSignal.timeout(timeoutMs),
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

      recordRuntimeInferenceResult({
        provider: candidate.provider,
        modelId: candidate.modelId,
        ok: true,
        verifiedAtIso: new Date().toISOString(),
        latencyMs: attemptLatency,
      });

      return {
        ok: true,
        executionMode: "ai",
        executedProvider: candidate.provider,
        executedModelId: candidate.modelId,
        output: parsedOutput,
        text: result.text || null,
        usage,
        toolCalls,
        stepsCount: Array.isArray(result.steps) ? result.steps.length : 1,
        fallbackReasons,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      const message = summarizeError(err);
      fallbackReasons.push(
        `${candidate.provider} (${candidate.modelId}) failed: ${message}`
      );
      recordRuntimeInferenceResult({
        provider: candidate.provider,
        modelId: candidate.modelId,
        ok: false,
        verifiedAtIso: new Date().toISOString(),
        latencyMs: Date.now() - attemptStart,
        error: message,
      });
    }
  }

  return {
    ok: false,
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    output: null,
    text: null,
    usage: null,
    toolCalls: [],
    stepsCount: 0,
    fallbackReasons,
    latencyMs: Date.now() - startedAt,
    errorMessage:
      fallbackReasons[fallbackReasons.length - 1] ??
      "All configured AI providers failed; fell back to deterministic mode.",
  };
}
