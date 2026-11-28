import { afterEach, describe, expect, it } from "vitest";
import { MockEmbeddingModelV4, MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { resetServerEnvCacheForTests } from "@/lib/env/server";
import {
  buildCandidateModelsForProvider,
  isModelCompatibleWithCapability,
} from "@/ai/providers/capabilities";
import { executeAIInference, extractTokenUsage } from "@/ai/providers/execution";
import {
  embedKnowledgeTexts,
  embedSearchQuery,
} from "@/ai/retrieval/embeddings";
import { fuseRanksWithRRF } from "@/ai/retrieval/rrf";

function makeVector(seed: number, dims = 1536): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[0] = seed;
  vec[1] = 1 - seed * 0.1;
  return vec;
}

const mockUsage = {
  inputTokens: {
    total: 42,
    noCache: 42,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: {
    total: 18,
    text: 18,
    reasoning: undefined,
  },
};

afterEach(() => {
  resetServerEnvCacheForTests();
});

describe("P1 AI Execution Infrastructure & Hybrid RAG Units", () => {
  it("validates model-level capability exclusions cleanly", () => {
    expect(
      isModelCompatibleWithCapability("google", "gemini-2.5-flash", "vision")
        .compatible
    ).toBe(true);
    expect(
      isModelCompatibleWithCapability(
        "google",
        "gemini-2.5-flash-tts",
        "text"
      ).compatible
    ).toBe(false);
    expect(
      isModelCompatibleWithCapability(
        "groq",
        "llama-3.1-8b-instant",
        "structured_output"
      ).compatible
    ).toBe(false);
    expect(
      isModelCompatibleWithCapability(
        "google",
        "gemini-embedding-001",
        "embeddings"
      ).compatible
    ).toBe(true);
    expect(
      isModelCompatibleWithCapability(
        "openrouter",
        "openai/gpt-4.1-mini",
        "embeddings"
      ).compatible
    ).toBe(false);

    expect(
      buildCandidateModelsForProvider("google", "gemini-3.8-flash", "text")
    ).toEqual(["gemini-3.8-flash", "gemini-2.5-flash"]);
  });

  it("extracts normalized token usage metrics cleanly", () => {
    expect(extractTokenUsage(mockUsage)).toEqual({
      inputTokens: 42,
      outputTokens: 18,
      totalTokens: 60,
    });
    expect(
      extractTokenUsage({ inputTokens: 15, outputTokens: 10, totalTokens: 25 })
    ).toEqual({
      inputTokens: 15,
      outputTokens: 10,
      totalTokens: 25,
    });
  });

  it("executes structured inference and falls back cleanly on primary failure", async () => {
    const schema = z.object({
      verdict: z.enum(["ok", "needs_review"]),
      summary: z.string(),
    });

    const failingPrimary = new MockLanguageModelV4({
      provider: "google",
      modelId: "gemini-3.8-flash",
      doGenerate: async () => {
        throw new Error("HTTP 404 model not found");
      },
    });

    const healthySecondary = new MockLanguageModelV4({
      provider: "openrouter",
      modelId: "openai/gpt-4.1-mini",
      doGenerate: async () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              verdict: "ok",
              summary: "Verified with secondary model fallback.",
            }),
          },
        ],
        finishReason: { unified: "stop", raw: "stop" },
        usage: mockUsage,
        warnings: [],
      }),
    });

    const res = await executeAIInference({
      capability: "structured_output",
      system: "Return structured verdict JSON.",
      prompt: "Check unit status.",
      schema,
      maxRetries: 0,
      overrideModels: [
        { provider: "google", modelId: "gemini-3.8-flash", model: failingPrimary },
        {
          provider: "openrouter",
          modelId: "openai/gpt-4.1-mini",
          model: healthySecondary,
        },
      ],
    });

    expect(res.ok).toBe(true);
    expect(res.executionMode).toBe("ai");
    expect(res.executedProvider).toBe("openrouter");
    expect(res.executedModelId).toBe("openai/gpt-4.1-mini");
    expect(res.output).toEqual({
      verdict: "ok",
      summary: "Verified with secondary model fallback.",
    });
    expect(res.usage).toEqual({
      inputTokens: 42,
      outputTokens: 18,
      totalTokens: 60,
    });
    expect(res.fallbackReasons).toHaveLength(1);
    expect(res.fallbackReasons[0]).toContain("HTTP 404 model not found");
  });

  it("degrades to deterministic mode when all configured AI providers fail", async () => {
    const failing = new MockLanguageModelV4({
      provider: "google",
      modelId: "gemini-2.5-flash",
      doGenerate: async () => {
        throw new Error("HTTP 429 rate limited");
      },
    });

    const res = await executeAIInference({
      capability: "text",
      system: "Reply concisely.",
      prompt: "hello",
      maxRetries: 0,
      overrideModels: [
        { provider: "google", modelId: "gemini-2.5-flash", model: failing },
      ],
    });

    expect(res.ok).toBe(false);
    expect(res.executionMode).toBe("deterministic");
    expect(res.executedProvider).toBe("deterministic");
    expect(res.executedModelId).toBe("deterministic-v1");
    expect(res.fallbackReasons[0]).toContain("429 rate limited");
  });

  it("validates 1536d embedding outputs and rejects wrong vector dimensions", async () => {
    const validEmbedModel = new MockEmbeddingModelV4({
      provider: "google",
      modelId: "gemini-embedding-001",
      maxEmbeddingsPerCall: 20,
      doEmbed: async ({ values }) => ({
        embeddings: values.map((_, idx) => makeVector(idx + 1, 1536)),
        usage: { tokens: values.length * 6 },
        warnings: [],
      }),
    });

    const batchOk = await embedKnowledgeTexts({
      texts: ["Reset earbuds in case", "Clean optical contact"],
      overrideModel: {
        provider: "google",
        modelId: "gemini-embedding-001",
        dimensions: 1536,
        model: validEmbedModel,
      },
    });

    expect(batchOk.ok).toBe(true);
    expect(batchOk.vectors).toHaveLength(2);
    expect(batchOk.vectors?.[0]).toHaveLength(1536);

    const wrongDimsModel = new MockEmbeddingModelV4({
      provider: "google",
      modelId: "wrong-dim-embed",
      maxEmbeddingsPerCall: 20,
      doEmbed: async ({ values }) => ({
        embeddings: values.map(() => makeVector(1, 768)),
        usage: { tokens: 5 },
        warnings: [],
      }),
    });

    const queryBad = await embedSearchQuery({
      text: "charging LED blinks amber",
      overrideModel: {
        provider: "google",
        modelId: "wrong-dim-embed",
        dimensions: 1536,
        model: wrongDimsModel,
      },
    });

    expect(queryBad.ok).toBe(false);
    expect(queryBad.vector).toBeNull();
    expect(queryBad.fallbackReasons[0]).toContain("expected 1536, got 768");
  });

  it("fuses FTS and pgvector hits with Reciprocal Rank Fusion and product boost", () => {
    const productA = "11111111-1111-1111-1111-111111111111";
    const chunkA = {
      chunkId: "chunk-a",
      documentId: "doc-a",
      documentTitle: "PulseBuds Pro Reset",
      sourceType: "troubleshooting",
      heading: "Hardware Reset",
      content: "Hold the case lid button for 10 seconds.",
      productId: productA,
      score: 0.9,
    };
    const chunkB = {
      chunkId: "chunk-b",
      documentId: "doc-b",
      documentTitle: "Shared Return FAQ",
      sourceType: "faq",
      heading: "General Support",
      content: "Check USB-C charging brick amperage.",
      productId: null,
      score: 0.95,
    };

    const fused = fuseRanksWithRRF({
      ftsResults: [chunkB, chunkA],
      vectorResults: [chunkA],
      targetProductId: productA,
      limit: 5,
    });

    expect(fused[0].chunkId).toBe("chunk-a");
    expect(fused[0].retrievalMode).toBe("hybrid_rrf");
    expect(fused[0].ftsRank).toBe(2);
    expect(fused[0].vectorSimilarity).toBe(0.9);
    expect(fused).toHaveLength(2);
  });
});
