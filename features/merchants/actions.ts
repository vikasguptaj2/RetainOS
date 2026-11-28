"use server";

import { revalidatePath } from "next/cache";
import { requireMerchantAccess } from "@/lib/auth/guards";
import { runRootCauseIntelligenceEngine } from "@/ai/engines/root-cause";
import {
  updateRootCauseStatus,
} from "@/features/analytics/root-cause";
import { indexMerchantKnowledgeChunks, type KnowledgeIndexResult } from "@/ai/retrieval/indexing";
import { reassessReturnEvidenceWithVision } from "@/features/evidence/service";
import {
  adjustMerchantInventoryStock,
  applyMerchantReturnDecision,
  createMerchantKnowledgeDoc,
  createMerchantProduct,
  markMerchantNotificationRead,
  updateMerchantExchangeOrderStatus,
  updateMerchantReturnPolicy,
  updateMerchantSettings,
} from "@/features/merchants/service";

export async function merchantReturnDecisionAction(payload: {
  returnRequestId: string;
  decision:
    | "approve_refund"
    | "approve_exchange"
    | "request_more_evidence"
    | "reject_policy"
    | "resolve_manual";
  note: string;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await applyMerchantReturnDecision({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      rawInput: payload,
    });
    revalidatePath(`/merchant/returns/${payload.returnRequestId}`);
    revalidatePath("/merchant/returns");
    revalidatePath("/merchant");
    revalidatePath("/returns");
    return { ok: true };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Failed to apply decision.",
    };
  }
}

export async function adjustInventoryAction(payload: {
  variantId: string;
  quantityDelta: number;
  note: string;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await adjustMerchantInventoryStock({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      rawInput: payload,
    });
    revalidatePath("/merchant/catalog");
    revalidatePath("/store");
    return { ok: true };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Unable to adjust inventory.",
    };
  }
}

export async function createProductAction(payload: {
  categoryId: string;
  name: string;
  slug: string;
  shortDescription: string;
  description: string;
  brand: string;
  sku: string;
  variantTitle: string;
  compatibilityGroup?: string;
  priceCents: number;
  costCents: number;
  initialStock: number;
  isReturnable: boolean;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await createMerchantProduct({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      rawInput: payload,
    });
    revalidatePath("/merchant/catalog");
    revalidatePath("/store");
    return { ok: true };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Unable to create product.",
    };
  }
}

export async function recomputeRootCauseAction(): Promise<{
  count?: number;
  error?: string;
}> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    const res = await runRootCauseIntelligenceEngine({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
    });
    revalidatePath("/merchant/root-cause");
    revalidatePath("/merchant");
    revalidatePath("/merchant/audit");
    return { count: res.updatedCount };
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Failed to recompute findings.",
    };
  }
}

export async function updateRootCauseStatusAction(payload: {
  findingId: string;
  status: "open" | "investigating" | "mitigated" | "dismissed";
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await updateRootCauseStatus({
      merchantId: membership.merchantId,
      findingId: payload.findingId,
      status: payload.status,
      actorProfileId: viewer.userId,
    });
    revalidatePath("/merchant/root-cause");
    return { ok: true };
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Unable to update finding status.",
    };
  }
}

export async function updatePolicyAction(payload: {
  returnWindowDays: number;
  enableTroubleshooting: boolean;
  maxTroubleshootingAttempts: number;
  minExchangeMarginBps: number;
  maxExchangeDiscountBps: number;
  estimatedReturnShippingCents: number;
  estimatedHandlingCostCents: number;
  restockingFeeBps: number;
  requireEvidenceForReasons: string[];
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await updateMerchantReturnPolicy({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      rawInput: payload,
    });
    revalidatePath("/merchant/policies");
    return { ok: true };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Unable to save policy.",
    };
  }
}

export async function createKnowledgeDocAction(payload: {
  productId: string | null;
  sourceType:
    | "manual"
    | "faq"
    | "troubleshooting"
    | "product_description"
    | "review_digest"
    | "return_policy";
  title: string;
  content: string;
}): Promise<{ ok?: boolean; indexResult?: KnowledgeIndexResult | null; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    const res = await createMerchantKnowledgeDoc({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      productId: payload.productId,
      sourceType: payload.sourceType,
      title: payload.title,
      content: payload.content,
    });
    revalidatePath("/merchant/knowledge");
    return { ok: true, indexResult: res.indexResult };
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Unable to publish document.",
    };
  }
}

export async function reindexKnowledgeEmbeddingsAction(
  forceReindex = false
): Promise<{ ok?: boolean; result?: KnowledgeIndexResult; error?: string }> {
  try {
    const { membership } = await requireMerchantAccess();
    const result = await indexMerchantKnowledgeChunks({
      merchantId: membership.merchantId,
      forceReindex,
    });
    revalidatePath("/merchant/knowledge");
    return { ok: true, result };
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : "Unable to re-index knowledge embeddings.",
    };
  }
}

export async function reassessReturnEvidenceAction(
  returnRequestId: string
): Promise<{
  ok?: boolean;
  sourceMode?: string;
  provider?: string;
  modelId?: string;
  error?: string;
}> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    const res = await reassessReturnEvidenceWithVision({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      returnRequestId,
    });
    revalidatePath(`/merchant/returns/${returnRequestId}`);
    revalidatePath(`/returns/${returnRequestId}`);
    revalidatePath("/merchant/audit");
    return {
      ok: true,
      sourceMode: res.assessment.sourceMode,
      provider: res.executionMeta.executedProvider,
      modelId: res.executionMeta.executedModelId,
    };
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : "Unable to reassess return evidence.",
    };
  }
}


export async function updateExchangeOrderStatusAction(payload: {
  exchangeOrderId: string;
  status: "created" | "processing" | "fulfilled" | "cancelled";
  note: string;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await updateMerchantExchangeOrderStatus({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      rawInput: payload,
    });
    revalidatePath("/merchant/exchanges");
    revalidatePath("/merchant/audit");
    return { ok: true };
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : "Unable to update exchange order status.",
    };
  }
}

export async function updateMerchantSettingsAction(payload: {
  storefrontTagline: string;
  supportHours: string;
  maxEvidenceUploadMb: number;
  allowCustomerSelfSkipTroubleshooting: boolean;
  autoEscalateHighValueCents: number;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await updateMerchantSettings({
      merchantId: membership.merchantId,
      actorProfileId: viewer.userId,
      rawInput: payload,
    });
    revalidatePath("/merchant/settings");
    revalidatePath("/merchant", "layout");
    return { ok: true };
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Unable to update settings.",
    };
  }
}

export async function markNotificationReadAction(
  notificationId?: string
): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { viewer, membership } = await requireMerchantAccess();
    await markMerchantNotificationRead({
      merchantId: membership.merchantId,
      profileId: viewer.userId,
      notificationId,
    });
    revalidatePath("/merchant/settings");
    revalidatePath("/merchant", "layout");
    return { ok: true };
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Unable to mark notification read.",
    };
  }
}
