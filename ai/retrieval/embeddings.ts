import "server-only";
import { embed, embedMany, type EmbeddingModel } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { getServerEnv, type EmbeddingCredentials } from "@/lib/env/server";
import { resolveEmbeddingCapability } from "@/ai/providers/registry";

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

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
  dimensions: number;
  fallbackReasons: string[];
  totalTokens?: number;
  latencyMs: number;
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

function validateVectorDimensions(
  vectors: number[][],
  expectedDimensions: number
): boolean {
  if (vectors.length === 0) return false;
  return vectors.every(
    (vec) =>
      Array.isArray(vec) &&
      vec.length === expectedDimensions &&
      vec.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function formatVectorLiteral(vector: number[]): string {
  return `[${vector.map((v) => (Number.isFinite(v) ? Number(v).toFixed(8) : "0")).join(",")}]`;
}

/**
 * Embeds a single search query for pgvector similarity search, strictly
 * validating output dimensions (1536) and falling back cleanly when unavailable.
 */
export async function embedSearchQuery(params: {
  text: string;
  overrideModel?: EmbeddingOverrideModel;
}): Promise<{
  ok: boolean;
  vector: number[] | null;
  provider: string | null;
  modelId: string | null;
  dimensions: number;
  fallbackReasons: string[];
  latencyMs: number;
}> {
  const startedAt = Date.now();
  const cleanText = params.text.trim();
  const fallbackReasons: string[] = [];

  if (params.overrideModel) {
    const targetDims = params.overrideModel.dimensions;
    if (!cleanText) {
      return {
        ok: false,
        vector: null,
        provider: null,
        modelId: null,
        dimensions: targetDims,
        fallbackReasons: ["Query text is empty."],
        latencyMs: Date.now() - startedAt,
      };
    }
    try {
      const res = await embed({
        model: params.overrideModel.model,
        value: cleanText,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(15_000),
      });
      if (!validateVectorDimensions([res.embedding], targetDims)) {
        fallbackReasons.push(
          `Override embedding dimension mismatch (expected ${targetDims}, got ${res.embedding.length}).`
        );
      } else {
        return {
          ok: true,
          vector: res.embedding,
          provider: params.overrideModel.provider,
          modelId: params.overrideModel.modelId,
          dimensions: targetDims,
          fallbackReasons,
          latencyMs: Date.now() - startedAt,
        };
      }
    } catch (err) {
      fallbackReasons.push(
        `Override embedding query failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    return {
      ok: false,
      vector: null,
      provider: null,
      modelId: null,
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
      dimensions: targetDims,
      fallbackReasons: ["Query text is empty."],
      latencyMs: Date.now() - startedAt,
    };
  }

  const config = resolveEmbeddingCapability();

  if (config.mode !== "provider_ready") {
    return {
      ok: false,
      vector: null,
      provider: null,
      modelId: null,
      dimensions: targetDims,
      fallbackReasons: [config.reason],
      latencyMs: Date.now() - startedAt,
    };
  }

  for (const candidate of config.candidates) {
    const modelCandidates =
      candidate.provider === "google" && candidate.model !== "gemini-embedding-001"
        ? [candidate.model, "gemini-embedding-001"]
        : [candidate.model];

    for (const modelId of modelCandidates) {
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
        const res = await embed({
          model,
          value: cleanText,
          providerOptions,
          maxRetries: config.maxRetries,
          abortSignal: AbortSignal.timeout(config.timeoutMs),
        });

        if (!validateVectorDimensions([res.embedding], candidate.dimensions)) {
          fallbackReasons.push(
            `${candidate.provider} (${modelId}) returned ${res.embedding.length}d instead of ${candidate.dimensions}d.`
          );
          continue;
        }

        return {
          ok: true,
          vector: res.embedding,
          provider: candidate.provider,
          modelId,
          dimensions: candidate.dimensions,
          fallbackReasons,
          latencyMs: Date.now() - startedAt,
        };
      } catch (err) {
        fallbackReasons.push(
          `${candidate.provider} (${modelId}) query embed failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  return {
    ok: false,
    vector: null,
    provider: null,
    modelId: null,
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
  overrideModel?: EmbeddingOverrideModel;
}): Promise<EmbedBatchResult> {
  const startedAt = Date.now();
  const fallbackReasons: string[] = [];

  if (params.overrideModel) {
    const targetDims = params.overrideModel.dimensions;
    if (params.texts.length === 0) {
      return {
        ok: true,
        vectors: [],
        provider: null,
        modelId: null,
        dimensions: targetDims,
        fallbackReasons: [],
        latencyMs: Date.now() - startedAt,
      };
    }
    try {
      const res = await embedMany({
        model: params.overrideModel.model,
        values: params.texts,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(15_000),
      });
      if (!validateVectorDimensions(res.embeddings, targetDims)) {
        return {
          ok: false,
          vectors: null,
          provider: null,
          modelId: null,
          dimensions: targetDims,
          fallbackReasons: [
            `Expected ${targetDims}-dimensional vectors for batch embedding.`,
          ],
          latencyMs: Date.now() - startedAt,
        };
      }
      return {
        ok: true,
        vectors: res.embeddings,
        provider: params.overrideModel.provider,
        modelId: params.overrideModel.modelId,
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
        dimensions: targetDims,
        fallbackReasons: [
          `Override batch embed failed: ${err instanceof Error ? err.message : String(err)}`,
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
      dimensions: targetDims,
      fallbackReasons: [],
      latencyMs: Date.now() - startedAt,
    };
  }

  const config = resolveEmbeddingCapability();

  if (config.mode !== "provider_ready") {
    return {
      ok: false,
      vectors: null,
      provider: null,
      modelId: null,
      dimensions: targetDims,
      fallbackReasons: [config.reason],
      latencyMs: Date.now() - startedAt,
    };
  }

  for (const candidate of config.candidates) {
    const modelCandidates =
      candidate.provider === "google" && candidate.model !== "gemini-embedding-001"
        ? [candidate.model, "gemini-embedding-001"]
        : [candidate.model];

    for (const modelId of modelCandidates) {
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
        const res = await embedMany({
          model,
          values: params.texts,
          providerOptions,
          maxRetries: config.maxRetries,
          abortSignal: AbortSignal.timeout(config.timeoutMs),
        });

        if (!validateVectorDimensions(res.embeddings, candidate.dimensions)) {
          fallbackReasons.push(
            `${candidate.provider} (${modelId}) returned invalid vector dimensions.`
          );
          continue;
        }

        return {
          ok: true,
          vectors: res.embeddings,
          provider: candidate.provider,
          modelId,
          dimensions: candidate.dimensions,
          fallbackReasons,
          totalTokens: res.usage?.tokens,
          latencyMs: Date.now() - startedAt,
        };
      } catch (err) {
        fallbackReasons.push(
          `${candidate.provider} (${modelId}) batch embed failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  return {
    ok: false,
    vectors: null,
    provider: null,
    modelId: null,
    dimensions: targetDims,
    fallbackReasons,
    latencyMs: Date.now() - startedAt,
  };
}
