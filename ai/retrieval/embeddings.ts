import "server-only";
import { embed, embedMany, type EmbeddingModel } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { getServerEnv, type EmbeddingCredentials } from "@/lib/env/server";
import { resolveEmbeddingCapability } from "@/ai/providers/registry";
import { sanitizeExternalErrorMessage } from "@/lib/security/error-sanitizer";

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

const QUERY_EMBED_CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_QUERY_EMBED_CACHE_SIZE = 64;
const queryEmbedCache = new Map<
  string,
  {
    expiresAtMs: number;
    vector: number[];
    provider: string;
    modelId: string;
    spaceId: string;
    dimensions: number;
  }
>();

/**
 * Clears in-process query embedding cache (for isolated tests).
 */
export function resetEmbeddingCachesForTests(): void {
  queryEmbedCache.clear();
}

export interface EmbeddingOverrideModel {
  provider: string;
  modelId: string;
  dimensions: number;
  model: EmbeddingModel;
}

export interface EmbedBatchResult {
  ok: boolean;
  vectors: number[][] | null;
  provider: string | null;
  modelId: string | null;
  spaceId: string | null;
  dimensions: number;
  fallbackReasons: string[];
  totalTokens?: number;
  latencyMs: number;
}

/**
 * Canonical `(provider, modelId)` embedding space key stored alongside dimensions
 * on `knowledge_chunks.embedding_model` so identical model names across different
 * providers are never mistakenly treated as compatible vector spaces.
 */
export function formatEmbeddingSpaceId(provider: string, modelId: string): string {
  const cleanProvider = provider.trim().toLowerCase();
  const cleanModel = modelId.trim();
  return `${cleanProvider}::${cleanModel}`;
}

export function parseEmbeddingSpaceId(raw: string | null | undefined): {
  provider: string | null;
  modelId: string | null;
} {
  if (!raw || typeof raw !== "string" || !raw.trim()) {
    return { provider: null, modelId: null };
  }
  const idx = raw.indexOf("::");
  if (idx <= 0) {
    return { provider: null, modelId: raw.trim() };
  }
  return {
    provider: raw.slice(0, idx),
    modelId: raw.slice(idx + 2),
  };
}

/**
 * Validates batch length, exact vector dimensionality, finiteness, and positive
 * Euclidean norm (rejecting all-zero / near-zero unusable pgvector inputs).
 */
export function validateEmbeddingVectors(params: {
  vectors: unknown;
  expectedCount: number;
  expectedDimensions: number;
}): { valid: boolean; reason?: string } {
  if (!Array.isArray(params.vectors)) {
    return { valid: false, reason: "Embedding response is not an array." };
  }
  if (params.vectors.length !== params.expectedCount) {
    return {
      valid: false,
      reason: `Embedding batch count mismatch (expected ${params.expectedCount}, got ${params.vectors.length}).`,
    };
  }
  if (params.expectedCount === 0) {
    return { valid: true };
  }

  for (let i = 0; i < params.vectors.length; i++) {
    const vec = params.vectors[i];
    if (!Array.isArray(vec) || vec.length !== params.expectedDimensions) {
      const actualLen = Array.isArray(vec) ? vec.length : "non-array";
      return {
        valid: false,
        reason: `Vector #${i} dimension mismatch (expected ${params.expectedDimensions}, got ${actualLen}).`,
      };
    }

    let sumSq = 0;
    for (let j = 0; j < vec.length; j++) {
      const val = vec[j];
      if (typeof val !== "number" || !Number.isFinite(val)) {
        return {
          valid: false,
          reason: `Vector #${i} contains non-finite value at index ${j}.`,
        };
      }
      sumSq += val * val;
    }

    if (!Number.isFinite(sumSq) || sumSq <= 1e-12) {
      return {
        valid: false,
        reason: `Vector #${i} has unusable zero or near-zero magnitude.`,
      };
    }
  }

  return { valid: true };
}

function buildProviderEmbeddingModel(
  creds: EmbeddingCredentials
): EmbeddingModel {
  if (creds.provider === "google") {
    const google = createGoogleGenerativeAI({ apiKey: creds.apiKey });
    return google.embeddingModel(creds.model);
  }
  const openai = createOpenAI({ apiKey: creds.apiKey });
  return openai.embeddingModel(creds.model);
}

type EmbedProviderOptions = Parameters<typeof embed>[0]["providerOptions"];

function buildEmbeddingProviderOptions(
  provider: string,
  dimensions: number,
  taskType: EmbeddingTaskType
): EmbedProviderOptions {
  if (provider === "google") {
    return {
      google: {
        outputDimensionality: dimensions,
        taskType,
      },
    };
  }
  if (provider === "openai") {
    return {
      openai: {
        dimensions,
      },
    };
  }
  return undefined;
}

export function formatVectorLiteral(vector: number[]): string {
  return `[${vector.map((v) => (Number.isFinite(v) ? Number(v).toFixed(8) : "0")).join(",")}]`;
}

/**
 * Embeds a single search query for pgvector similarity search, strictly
 * validating output dimensions (1536), finiteness, and norm while falling back
 * cleanly when unavailable.
 */
export async function embedSearchQuery(params: {
  text: string;
  targetProvider?: "google" | "openai";
  disableFallback?: boolean;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  overrideModel?: EmbeddingOverrideModel;
}): Promise<{
  ok: boolean;
  vector: number[] | null;
  provider: string | null;
  modelId: string | null;
  spaceId: string | null;
  dimensions: number;
  fallbackReasons: string[];
  latencyMs: number;
}> {
  const startedAt = Date.now();
  const cleanText = params.text.trim();
  const fallbackReasons: string[] = [];

  if (params.overrideModel) {
    const targetDims = params.overrideModel.dimensions;
    const budgetMs = params.timeoutMs ?? 15_000;
    const spaceId = formatEmbeddingSpaceId(
      params.overrideModel.provider,
      params.overrideModel.modelId
    );
    if (!cleanText) {
      return {
        ok: false,
        vector: null,
        provider: null,
        modelId: null,
        spaceId: null,
        dimensions: targetDims,
        fallbackReasons: ["Query text is empty."],
        latencyMs: Date.now() - startedAt,
      };
    }
    try {
      const signal = params.abortSignal
        ? AbortSignal.any([params.abortSignal, AbortSignal.timeout(budgetMs)])
        : AbortSignal.timeout(budgetMs);
      const res = await embed({
        model: params.overrideModel.model,
        value: cleanText,
        maxRetries: 0,
        abortSignal: signal,
      });
      const validation = validateEmbeddingVectors({
        vectors: [res.embedding],
        expectedCount: 1,
        expectedDimensions: targetDims,
      });
      if (!validation.valid) {
        fallbackReasons.push(
          `Override embedding validation failed: ${validation.reason}`
        );
      } else {
        return {
          ok: true,
          vector: res.embedding,
          provider: params.overrideModel.provider,
          modelId: params.overrideModel.modelId,
          spaceId,
          dimensions: targetDims,
          fallbackReasons,
          latencyMs: Date.now() - startedAt,
        };
      }
    } catch (err) {
      fallbackReasons.push(
        `Override embedding query failed: ${sanitizeExternalErrorMessage(err)}`
      );
    }
    return {
      ok: false,
      vector: null,
      provider: null,
      modelId: null,
      spaceId: null,
      dimensions: targetDims,
      fallbackReasons,
      latencyMs: Date.now() - startedAt,
    };
  }

  const env = getServerEnv();
  const targetDims = env.GEMINI_EMBEDDING_DIMENSIONS;

  if (!cleanText) {
    return {
      ok: false,
      vector: null,
      provider: null,
      modelId: null,
      spaceId: null,
      dimensions: targetDims,
      fallbackReasons: ["Query text is empty."],
      latencyMs: Date.now() - startedAt,
    };
  }

  const config = resolveEmbeddingCapability();
  const candidates = params.targetProvider
    ? config.candidates.filter((c) => c.provider === params.targetProvider)
    : params.disableFallback
      ? config.candidates.slice(0, 1)
      : config.candidates;

  if (config.mode !== "provider_ready" || candidates.length === 0) {
    return {
      ok: false,
      vector: null,
      provider: null,
      modelId: null,
      spaceId: null,
      dimensions: targetDims,
      fallbackReasons: [
        params.targetProvider
          ? `Missing API credentials for embedding provider "${params.targetProvider}".`
          : config.reason,
      ],
      latencyMs: Date.now() - startedAt,
    };
  }

  const overallTimeoutMs = params.timeoutMs ?? config.timeoutMs;
  const deadlineAtMs = startedAt + overallTimeoutMs;

  for (const candidate of candidates) {
    if (params.abortSignal?.aborted) {
      fallbackReasons.push("Embedding request cancelled by caller signal.");
      break;
    }

    const modelCandidates =
      candidate.provider === "google" && candidate.model !== "gemini-embedding-001"
        ? [candidate.model, "gemini-embedding-001"]
        : [candidate.model];

    for (const modelId of modelCandidates) {
      const spaceId = formatEmbeddingSpaceId(candidate.provider, modelId);
      const cacheKey = `${spaceId}::${candidate.dimensions}::${cleanText}`;
      const cached = queryEmbedCache.get(cacheKey);
      if (cached && cached.expiresAtMs > Date.now()) {
        return {
          ok: true,
          vector: cached.vector,
          provider: cached.provider,
          modelId: cached.modelId,
          spaceId: cached.spaceId,
          dimensions: cached.dimensions,
          fallbackReasons,
          latencyMs: Date.now() - startedAt,
        };
      }
      if (cached) {
        queryEmbedCache.delete(cacheKey);
      }

      if (params.abortSignal?.aborted) {
        fallbackReasons.push("Embedding request cancelled by caller signal.");
        break;
      }

      const remainingMs = deadlineAtMs - Date.now();
      if (remainingMs < 350) {
        fallbackReasons.push(
          `Embedding deadline (${overallTimeoutMs}ms) exhausted before ${candidate.provider} (${modelId}).`
        );
        break;
      }

      try {
        const model = buildProviderEmbeddingModel({
          ...candidate,
          model: modelId,
        });
        const providerOptions = buildEmbeddingProviderOptions(
          candidate.provider,
          candidate.dimensions,
          "RETRIEVAL_QUERY"
        );
        const signal = params.abortSignal
          ? AbortSignal.any([params.abortSignal, AbortSignal.timeout(remainingMs)])
          : AbortSignal.timeout(remainingMs);

        const res = await embed({
          model,
          value: cleanText,
          providerOptions,
          maxRetries: remainingMs < 4000 ? 0 : config.maxRetries,
          abortSignal: signal,
        });

        const validation = validateEmbeddingVectors({
          vectors: [res.embedding],
          expectedCount: 1,
          expectedDimensions: candidate.dimensions,
        });
        if (!validation.valid) {
          fallbackReasons.push(
            `${candidate.provider} (${modelId}) invalid query vector: ${validation.reason}`
          );
          continue;
        }

        if (queryEmbedCache.size >= MAX_QUERY_EMBED_CACHE_SIZE) {
          const oldestKey = queryEmbedCache.keys().next().value;
          if (oldestKey) queryEmbedCache.delete(oldestKey);
        }
        queryEmbedCache.set(cacheKey, {
          expiresAtMs: Date.now() + QUERY_EMBED_CACHE_TTL_MS,
          vector: res.embedding,
          provider: candidate.provider,
          modelId,
          spaceId,
          dimensions: candidate.dimensions,
        });

        return {
          ok: true,
          vector: res.embedding,
          provider: candidate.provider,
          modelId,
          spaceId,
          dimensions: candidate.dimensions,
          fallbackReasons,
          latencyMs: Date.now() - startedAt,
        };
      } catch (err) {
        fallbackReasons.push(
          `${candidate.provider} (${modelId}) query embed failed: ${sanitizeExternalErrorMessage(err)}`
        );
      }
    }
  }

  return {
    ok: false,
    vector: null,
    provider: null,
    modelId: null,
    spaceId: null,
    dimensions: targetDims,
    fallbackReasons,
    latencyMs: Date.now() - startedAt,
  };
}

/**
 * Embeds knowledge base document chunks for pgvector HNSW storage.
 */
export async function embedKnowledgeTexts(params: {
  texts: string[];
  targetProvider?: "google" | "openai";
  disableFallback?: boolean;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  overrideModel?: EmbeddingOverrideModel;
}): Promise<EmbedBatchResult> {
  const startedAt = Date.now();
  const fallbackReasons: string[] = [];

  if (params.overrideModel) {
    const targetDims = params.overrideModel.dimensions;
    const budgetMs = params.timeoutMs ?? 15_000;
    const spaceId = formatEmbeddingSpaceId(
      params.overrideModel.provider,
      params.overrideModel.modelId
    );
    if (params.texts.length === 0) {
      return {
        ok: true,
        vectors: [],
        provider: null,
        modelId: null,
        spaceId: null,
        dimensions: targetDims,
        fallbackReasons: [],
        latencyMs: Date.now() - startedAt,
      };
    }
    try {
      const signal = params.abortSignal
        ? AbortSignal.any([params.abortSignal, AbortSignal.timeout(budgetMs)])
        : AbortSignal.timeout(budgetMs);
      const res = await embedMany({
        model: params.overrideModel.model,
        values: params.texts,
        maxRetries: 0,
        abortSignal: signal,
      });
      const validation = validateEmbeddingVectors({
        vectors: res.embeddings,
        expectedCount: params.texts.length,
        expectedDimensions: targetDims,
      });
      if (!validation.valid) {
        return {
          ok: false,
          vectors: null,
          provider: null,
          modelId: null,
          spaceId: null,
          dimensions: targetDims,
          fallbackReasons: [validation.reason ?? "Invalid batch embedding vectors."],
          latencyMs: Date.now() - startedAt,
        };
      }
      return {
        ok: true,
        vectors: res.embeddings,
        provider: params.overrideModel.provider,
        modelId: params.overrideModel.modelId,
        spaceId,
        dimensions: targetDims,
        fallbackReasons,
        totalTokens: res.usage?.tokens,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        vectors: null,
        provider: null,
        modelId: null,
        spaceId: null,
        dimensions: targetDims,
        fallbackReasons: [
          `Override batch embed failed: ${sanitizeExternalErrorMessage(err)}`,
        ],
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  const env = getServerEnv();
  const targetDims = env.GEMINI_EMBEDDING_DIMENSIONS;

  if (params.texts.length === 0) {
    return {
      ok: true,
      vectors: [],
      provider: null,
      modelId: null,
      spaceId: null,
      dimensions: targetDims,
      fallbackReasons: [],
      latencyMs: Date.now() - startedAt,
    };
  }

  const config = resolveEmbeddingCapability();
  const candidates = params.targetProvider
    ? config.candidates.filter((c) => c.provider === params.targetProvider)
    : params.disableFallback
      ? config.candidates.slice(0, 1)
      : config.candidates;

  if (config.mode !== "provider_ready" || candidates.length === 0) {
    return {
      ok: false,
      vectors: null,
      provider: null,
      modelId: null,
      spaceId: null,
      dimensions: targetDims,
      fallbackReasons: [
        params.targetProvider
          ? `Missing API credentials for embedding provider "${params.targetProvider}".`
          : config.reason,
      ],
      latencyMs: Date.now() - startedAt,
    };
  }

  const overallTimeoutMs = params.timeoutMs ?? config.timeoutMs;
  const deadlineAtMs = startedAt + overallTimeoutMs;

  for (const candidate of candidates) {
    if (params.abortSignal?.aborted) {
      fallbackReasons.push("Batch embedding cancelled by caller signal.");
      break;
    }

    const modelCandidates =
      candidate.provider === "google" && candidate.model !== "gemini-embedding-001"
        ? [candidate.model, "gemini-embedding-001"]
        : [candidate.model];

    for (const modelId of modelCandidates) {
      if (params.abortSignal?.aborted) {
        fallbackReasons.push("Batch embedding cancelled by caller signal.");
        break;
      }

      const remainingMs = deadlineAtMs - Date.now();
      if (remainingMs < 350) {
        fallbackReasons.push(
          `Embedding deadline (${overallTimeoutMs}ms) exhausted before ${candidate.provider} (${modelId}).`
        );
        break;
      }

      try {
        const model = buildProviderEmbeddingModel({
          ...candidate,
          model: modelId,
        });
        const providerOptions = buildEmbeddingProviderOptions(
          candidate.provider,
          candidate.dimensions,
          "RETRIEVAL_DOCUMENT"
        );
        const signal = params.abortSignal
          ? AbortSignal.any([params.abortSignal, AbortSignal.timeout(remainingMs)])
          : AbortSignal.timeout(remainingMs);

        const res = await embedMany({
          model,
          values: params.texts,
          providerOptions,
          maxRetries: remainingMs < 4000 ? 0 : config.maxRetries,
          abortSignal: signal,
        });

        const validation = validateEmbeddingVectors({
          vectors: res.embeddings,
          expectedCount: params.texts.length,
          expectedDimensions: candidate.dimensions,
        });
        if (!validation.valid) {
          fallbackReasons.push(
            `${candidate.provider} (${modelId}) invalid batch vectors: ${validation.reason}`
          );
          continue;
        }

        return {
          ok: true,
          vectors: res.embeddings,
          provider: candidate.provider,
          modelId,
          spaceId: formatEmbeddingSpaceId(candidate.provider, modelId),
          dimensions: candidate.dimensions,
          fallbackReasons,
          totalTokens: res.usage?.tokens,
          latencyMs: Date.now() - startedAt,
        };
      } catch (err) {
        fallbackReasons.push(
          `${candidate.provider} (${modelId}) batch embed failed: ${sanitizeExternalErrorMessage(err)}`
        );
      }
    }
  }

  return {
    ok: false,
    vectors: null,
    provider: null,
    modelId: null,
    spaceId: null,
    dimensions: targetDims,
    fallbackReasons,
    latencyMs: Date.now() - startedAt,
  };
}
