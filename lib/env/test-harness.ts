import "server-only";
import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { AICapability, AIProviderId } from "@/ai/providers/capabilities";

export interface IsolatedHarnessOverrideEntry {
  provider: AIProviderId;
  modelId: string;
  model: LanguageModel;
}

const mockUsage = {
  inputTokens: { total: 48, noCache: 48, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 24, text: 24, reasoning: undefined },
};

function safeSecretEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length || bufA.length < 16) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Isolated test-only mock AI model injector used strictly by offline Playwright
 * browser verification. Impossible to trigger on Vercel deployments or without
 * a matching per-process CSPRNG server secret sent on the test request.
 */
export async function resolveIsolatedE2EMockModels(
  capability: AICapability
): Promise<IsolatedHarnessOverrideEntry[] | null> {
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    return null;
  }
  if (process.env.RETAINOS_ENABLE_ISOLATED_E2E_MOCKS !== "true") {
    return null;
  }
  const serverSecret = process.env.RETAINOS_E2E_HARNESS_SECRET?.trim();
  if (!serverSecret || serverSecret.length < 16) {
    return null;
  }

  let providedToken = "";
  try {
    const hdrs = await headers();
    providedToken = hdrs.get("x-retainos-e2e-harness")?.trim() ?? "";
    if (!providedToken) {
      const cookieStore = await cookies();
      providedToken = cookieStore.get("retainos_e2e_harness")?.value?.trim() ?? "";
    }
  } catch {
    return null;
  }

  if (!providedToken || !safeSecretEqual(providedToken, serverSecret)) {
    return null;
  }

  const mockModel = new MockLanguageModelV4({
    provider: "google",
    modelId: "e2e-isolated-mock-v1",
    doGenerate: async (options) => {
      const promptSerialized = JSON.stringify(options.prompt ?? "");

      if (capability === "vision") {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                reportedIssue: "Visible housing corner impact noted by customer",
                observableEvidence:
                  "Isolated E2E mock inspection verified attached image bytes arrived cleanly.",
                evidenceQuality: "ai_partial",
                productConsistency: "consistent",
                uncertaintyNotes:
                  "Automated harness verification recommends standard merchant sign-off.",
                recommendedNextAction:
                  "Confirm housing condition and offer compatible exchange or refund.",
                requiresManualReview: true,
              }),
            },
          ],
          finishReason: { unified: "stop", raw: "stop" },
          usage: mockUsage,
          warnings: [],
        };
      }

      // Troubleshooting RAG structured response grounded directly in retrieved context IDs
      const docMatch = promptSerialized.match(
        /documentId=([0-9a-f-]{36})\s*\|\s*chunkId=([0-9a-f-]{36})\s*\|\s*title=\\"([^"\\]+)\\"/i
      );
      if (docMatch && promptSerialized.includes("retrieved_knowledge_chunks")) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                insufficientKnowledge: false,
                manualAssistanceNote: null,
                steps: [
                  {
                    stepNumber: 1,
                    title: "Inspect Contacts & Complete Reset",
                    instruction:
                      "Follow the manual diagnostic steps from the verified knowledge snippet and verify LED status.",
                    expectedOutcome:
                      "Device resets pairing state and restores normal operation.",
                    citedDocumentId: docMatch[1],
                    citedChunkId: docMatch[2],
                    citedTitle: docMatch[3],
                  },
                ],
              }),
            },
          ],
          finishReason: { unified: "stop", raw: "stop" },
          usage: mockUsage,
          warnings: [],
        };
      }

      if (promptSerialized.includes("insufficient")) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                insufficientKnowledge: true,
                manualAssistanceNote:
                  "No documented steps matched; manual assistance recommended.",
                steps: [],
              }),
            },
          ],
          finishReason: { unified: "stop", raw: "stop" },
          usage: mockUsage,
          warnings: [],
        };
      }

      // Exchange ranking mock referencing first vetted variantId present in prompt
      const variantMatch = promptSerialized.match(/variantId=([0-9a-f-]{36})/i);
      if (variantMatch && promptSerialized.includes("vetted_exchange_candidates")) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                customerIntent: {
                  budgetSensitivity: "unspecified",
                  compatibilityNeed: "Functional replacement match",
                  prefersSameSku: false,
                },
                guidanceSummary:
                  "Isolated E2E harness ranked the verified in-stock compatible replacement option.",
                rankedSelections: [
                  {
                    variantId: variantMatch[1],
                    customerExplanation:
                      "Verified compatible replacement matched from live merchant inventory.",
                  },
                ],
              }),
            },
          ],
          finishReason: { unified: "stop", raw: "stop" },
          usage: mockUsage,
          warnings: [],
        };
      }

      const keyMatch = promptSerialized.match(/findingKey=([^\s\\"]+)/);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              syntheses: keyMatch
                ? [
                    {
                      findingKey: keyMatch[1],
                      themeTitle: "Isolated Harness Pattern Synthesis",
                      hypothesisSummary:
                        "Customer notes highlight onboarding and compatibility clarity opportunities alongside verified SQL return counts.",
                      complaintThemes: ["setup_clarity", "compatibility"],
                      supportingEvidence: [
                        "Corroborated from tenant return notes and reviews.",
                      ],
                      actionableRecommendation:
                        "Highlight step 1 guide at order delivery and return start.",
                    },
                  ]
                : [],
            }),
          },
        ],
        finishReason: { unified: "stop", raw: "stop" },
        usage: mockUsage,
        warnings: [],
      };
    },
  });

  return [
    {
      provider: "google",
      modelId: "e2e-isolated-mock-v1",
      model: mockModel,
    },
  ];
}
