import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { verifyProviderModelCatalog } from "@/ai/providers/model-verification";
import { executeAIInference } from "@/ai/providers/execution";
import { embedSearchQuery } from "@/ai/retrieval/embeddings";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath, quiet: true });
}

const hasGoogle = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim());
const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim());
const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());
const hasOpenAI = Boolean(process.env.OPENAI_API_KEY?.trim());
const hasAnyLiveAIKey = hasGoogle || hasOpenRouter || hasGroq || hasOpenAI;

/**
 * Isolated live provider verification test. Automatically skips with clear
 * attribution when no external AI credentials exist in `.env.local`.
 */
describe.skipIf(!hasAnyLiveAIKey)(
  "Live AI Provider Smoke Verification (Requires Real API Keys)",
  () => {
    it("verifies live provider model catalogs and structured inference", async () => {
      if (hasGoogle) {
        const catalog = await verifyProviderModelCatalog("google", {
          forceRefresh: true,
        });
        expect(catalog.ok).toBe(true);
        expect(catalog.modelsById.has("gemini-2.5-flash")).toBe(true);
      }
      if (hasOpenRouter) {
        const catalog = await verifyProviderModelCatalog("openrouter", {
          forceRefresh: true,
        });
        expect(catalog.ok).toBe(true);
      }
      if (hasGroq) {
        const catalog = await verifyProviderModelCatalog("groq", {
          forceRefresh: true,
        });
        expect(catalog.ok).toBe(true);
      }
      if (hasOpenAI) {
        const catalog = await verifyProviderModelCatalog("openai", {
          forceRefresh: true,
        });
        expect(catalog.ok).toBe(true);
      }

      const probeSchema = z.object({
        status: z.literal("ok"),
        note: z.string().min(2),
      });

      const res = await executeAIInference({
        capability: "structured_output",
        system: "Respond strictly with JSON status ok.",
        prompt: "Confirm live model connectivity.",
        schema: probeSchema,
        maxSteps: 1,
        maxRetries: 0,
      });

      expect(res.ok).toBe(true);
      expect(res.executionMode).toBe("ai");
      expect(res.output?.status).toBe("ok");
      expect(res.usage?.totalTokens).toBeGreaterThan(0);
    });

    it.skipIf(!hasGoogle && !hasOpenAI)(
      "verifies live 1536-dimensional embedding generation",
      async () => {
        const emb = await embedSearchQuery({
          text: "Left earbud stops charging inside case",
        });

        expect(emb.ok).toBe(true);
        expect(emb.dimensions).toBe(1536);
        expect(emb.vector).toHaveLength(1536);
      }
    );
  }
);
