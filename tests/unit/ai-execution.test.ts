import { afterEach, describe, expect, it } from "vitest";
import { MockEmbeddingModelV4, MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { resetServerEnvCacheForTests } from "@/lib/env/server";
import {
  buildCandidateModelsForProvider,
  isModelCompatibleWithCapability,
} from "@/ai/providers/capabilities";
import {
  classifyAIError,
  executeAIInference,
  extractTokenUsage,
} from "@/ai/providers/execution";
import {
  getModelCooldownEntry,
  getModelCooldownSnapshots,
  getRecordedInferenceStatuses,
  recordRuntimeInferenceResult,
  resetModelVerificationCachesForTests,
} from "@/ai/providers/model-verification";
import {
  embedKnowledgeTexts,
  embedSearchQuery,
  validateEmbeddingVectors,
} from "@/ai/retrieval/embeddings";
import { fuseRanksWithRRF } from "@/ai/retrieval/rrf";
import {
  redactSensitiveRecord,
  sanitizeExternalErrorMessage,
} from "@/lib/security/error-sanitizer";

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
  resetModelVerificationCachesForTests();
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
    ).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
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

    resetModelVerificationCachesForTests();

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
    expect(res.executionMode).toBe("mock_test");
    expect(res.isMockedTest).toBe(true);
    expect(res.executedProvider).toBe("openrouter");
    expect(res.executedModelId).toBe("openai/gpt-4.1-mini");
    // Mock tests must NEVER record live provider runtime verification on /api/health
    expect(getRecordedInferenceStatuses()).toHaveLength(0);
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

  it("redacts API keys, bearer tokens, and URLs from external provider error messages", () => {
    const dirtyError = new Error(
      "Request failed for https://generativelanguage.googleapis.com?key=AIzaSyD1234567890abcdefg with Bearer sk-or-v1-secret1234567890 and postgres://user:pass@host/db"
    );
    const cleaned = sanitizeExternalErrorMessage(dirtyError);
    expect(cleaned).not.toContain("AIzaSy");
    expect(cleaned).not.toContain("sk-or-v1-");
    expect(cleaned).not.toContain("postgres://");
    expect(cleaned).toContain("[REDACTED");
  });

  it("enforces an overall inference deadline across candidate providers", async () => {
    let secondProviderCalled = false;
    const slowPrimary = new MockLanguageModelV4({
      provider: "google",
      modelId: "slow-primary",
      doGenerate: async ({ abortSignal }) => {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 600);
          abortSignal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new Error("Aborted by deadline"));
          });
        });
        throw new Error("Should have timed out");
      },
    });

    const slowSecondary = new MockLanguageModelV4({
      provider: "openrouter",
      modelId: "slow-secondary",
      doGenerate: async ({ abortSignal }) => {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 600);
          abortSignal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new Error("Aborted by deadline"));
          });
        });
        throw new Error("Should have timed out");
      },
    });

    const skippedThird = new MockLanguageModelV4({
      provider: "openai",
      modelId: "skipped-third",
      doGenerate: async () => {
        secondProviderCalled = true;
        return {
          content: [{ type: "text", text: "never" }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: mockUsage,
          warnings: [],
        };
      },
    });

    const res = await executeAIInference({
      capability: "text",
      system: "ping",
      prompt: "ping",
      timeoutMs: 320,
      maxRetries: 0,
      overrideModels: [
        { provider: "google", modelId: "slow-primary", model: slowPrimary },
        {
          provider: "openrouter",
          modelId: "slow-secondary",
          model: slowSecondary,
        },
        { provider: "openai", modelId: "skipped-third", model: skippedThird },
      ],
    });

    expect(res.ok).toBe(false);
    expect(res.executionMode).toBe("deterministic");
    expect(secondProviderCalled).toBe(false);
    expect(res.fallbackReasons.some((r) => /deadline/i.test(r))).toBe(true);
  });

  it("short-circuits immediately when caller abortSignal is already aborted and caps maxOutputTokens", async () => {
    const controller = new AbortController();
    controller.abort();
    let invoked = false;

    const model = new MockLanguageModelV4({
      provider: "google",
      modelId: "mock-cap",
      doGenerate: async () => {
        invoked = true;
        return {
          content: [{ type: "text", text: "ok" }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: mockUsage,
          warnings: [],
        };
      },
    });

    const abortedRes = await executeAIInference({
      capability: "text",
      system: "sys",
      prompt: "hello",
      abortSignal: controller.signal,
      overrideModels: [{ provider: "google", modelId: "mock-cap", model }],
    });

    expect(abortedRes.ok).toBe(false);
    expect(abortedRes.errorCategory).toBe("aborted");
    expect(invoked).toBe(false);

    let capturedMaxOutputTokens: number | undefined;
    const tokenCapModel = new MockLanguageModelV4({
      provider: "google",
      modelId: "mock-cap",
      doGenerate: async (opts) => {
        capturedMaxOutputTokens = opts.maxOutputTokens;
        return {
          content: [{ type: "text", text: "bounded output" }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: mockUsage,
          warnings: [],
        };
      },
    });

    const cappedRes = await executeAIInference({
      capability: "text",
      system: "sys",
      prompt: "hello",
      maxOutputTokens: 320,
      overrideModels: [{ provider: "google", modelId: "mock-cap", model: tokenCapModel }],
    });

    expect(cappedRes.ok).toBe(true);
    expect(capturedMaxOutputTokens).toBe(320);
  });

  it("rejects zero-norm, NaN/Infinity, and batch-count mismatched embedding vectors", () => {
    const zeroVec = new Array<number>(1536).fill(0);
    expect(
      validateEmbeddingVectors({
        vectors: [zeroVec],
        expectedCount: 1,
        expectedDimensions: 1536,
      }).valid
    ).toBe(false);

    const nanVec = makeVector(1, 1536);
    nanVec[5] = Number.NaN;
    expect(
      validateEmbeddingVectors({
        vectors: [nanVec],
        expectedCount: 1,
        expectedDimensions: 1536,
      }).valid
    ).toBe(false);

    const infVec = makeVector(1, 1536);
    infVec[10] = Number.POSITIVE_INFINITY;
    expect(
      validateEmbeddingVectors({
        vectors: [infVec],
        expectedCount: 1,
        expectedDimensions: 1536,
      }).valid
    ).toBe(false);

    expect(
      validateEmbeddingVectors({
        vectors: [makeVector(1, 1536)],
        expectedCount: 2,
        expectedDimensions: 1536,
      }).valid
    ).toBe(false);
  });

  it("classifies upstream errors cleanly, distinguishes daily quota from temporary rate limits, and redacts sensitive fields", () => {
    expect(classifyAIError(new Error("HTTP 401 unauthorized api key")).category).toBe("auth");
    expect(classifyAIError(new Error("HTTP 429 rate limited")).category).toBe("rate_limit");
    expect(classifyAIError(new Error("HTTP 429 rate limited")).retryable).toBe(true);
    const dailyQuotaErr = classifyAIError(
      new Error(
        "HTTP 429 Quota exceeded for metric: generate_content_free_tier_requests, limit: 20, requests per day. Please retry in 22h"
      )
    );
    expect(dailyQuotaErr.category).toBe("quota_exhausted");
    expect(dailyQuotaErr.retryable).toBe(false);
    expect(classifyAIError(new Error("model not found")).category).toBe("model_not_found");

    recordRuntimeInferenceResult({
      provider: "google",
      modelId: "gemini-3.8-flash",
      ok: false,
      verifiedAtIso: new Date().toISOString(),
      error: "limit: 20 Generate content requests per day limit exceeded",
    });
    expect(getModelCooldownEntry("google", "gemini-3.8-flash")?.kind).toBe("daily_quota");
    expect(getModelCooldownSnapshots()).toHaveLength(1);

    const redacted = redactSensitiveRecord({
      provider: "google",
      costCents: 1850,
      projectedMarginBps: 4200,
      nested: {
        secret: "sk-or-v1-should-never-appear-123456",
        safeNote: "Checked postgres://admin:pass@db.example/retain safely",
      },
    });

    expect(redacted.costCents).toBe("[REDACTED]");
    expect(redacted.projectedMarginBps).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).secret).toBe("[REDACTED]");
    expect((redacted.nested as Record<string, unknown>).safeNote).toContain(
      "[REDACTED_DB_URL]"
    );
  });
});
