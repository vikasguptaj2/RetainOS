"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { resolutionSessions, returnRequests } from "@/db/schema";
import { requireViewerForApi } from "@/lib/auth/guards";
import { sanitizePublicActionError } from "@/lib/security/error-sanitizer";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { initiateReturnRequest } from "@/features/returns/service";
import { handleCustomerTroubleshootingFeedback } from "@/features/troubleshooting/service";
import {
  acceptExchangeOfferAtomic,
  generateExchangeOffersForReturn,
  requestReturnRefundAtomic,
} from "@/features/exchanges/service";

export async function initiateReturnAction(payload: {
  orderId: string;
  items: Array<{
    orderItemId: string;
    quantity: number;
    reason:
      | "damaged"
      | "defective"
      | "wrong_item"
      | "size_fit"
      | "not_working"
      | "compatibility"
      | "not_as_expected"
      | "changed_mind"
      | "other";
    conditionNote?: string;
  }>;
  primaryReason:
    | "damaged"
    | "defective"
    | "wrong_item"
    | "size_fit"
    | "not_working"
    | "compatibility"
    | "not_as_expected"
    | "changed_mind"
    | "other";
  customerNote: string;
  idempotencyKey: string;
}): Promise<{ returnRequestId?: string; error?: string }> {
  try {
    const viewer = await requireViewerForApi();
    enforceRateLimit({
      key: `returns:initiate:${viewer.userId}`,
      maxRequests: 20,
      windowMs: 10 * 60 * 1000,
    });
    const returnRequestId = await initiateReturnRequest(viewer, payload);
    revalidatePath("/returns");
    revalidatePath("/merchant");
    return { returnRequestId };
  } catch (err) {
    return {
      error: sanitizePublicActionError(err, "Could not initiate return."),
    };
  }
}

export async function submitTroubleshootingAction(payload: {
  returnRequestId: string;
  action: "request_steps" | "confirm_resolved" | "mark_unresolved" | "skip";
  customerFeedback?: string;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const viewer = await requireViewerForApi();
    enforceRateLimit({
      key: `ai:troubleshoot:${viewer.userId}`,
      maxRequests: 30,
      windowMs: 10 * 60 * 1000,
    });
    const result = await handleCustomerTroubleshootingFeedback({
      viewer,
      returnRequestId: payload.returnRequestId,
      action: payload.action,
      customerFeedback: payload.customerFeedback,
    });

    if (result.shouldGenerateExchanges) {
      const [ret] = await db
        .select({ merchantId: returnRequests.merchantId })
        .from(returnRequests)
        .where(eq(returnRequests.id, payload.returnRequestId))
        .limit(1);

      const [session] = await db
        .select({ id: resolutionSessions.id })
        .from(resolutionSessions)
        .where(eq(resolutionSessions.returnRequestId, payload.returnRequestId))
        .limit(1);

      if (ret && session) {
        await generateExchangeOffersForReturn({
          returnRequestId: payload.returnRequestId,
          merchantId: ret.merchantId,
          sessionId: session.id,
        });
      }
    }

    revalidatePath(`/returns/${payload.returnRequestId}`);
    revalidatePath("/returns");
    revalidatePath("/merchant");
    return { ok: true };
  } catch (err) {
    return {
      error: sanitizePublicActionError(
        err,
        "Unable to process troubleshooting feedback."
      ),
    };
  }
}

export async function loadExchangeOffersAction(
  returnRequestId: string
): Promise<{ ok?: boolean; error?: string }> {
  try {
    const viewer = await requireViewerForApi();
    enforceRateLimit({
      key: `ai:exchange:${viewer.userId}`,
      maxRequests: 25,
      windowMs: 10 * 60 * 1000,
    });
    const customerIds = viewer.customerAccounts.map((c) => c.customerId);
    const [ret] = await db
      .select({
        id: returnRequests.id,
        merchantId: returnRequests.merchantId,
        customerId: returnRequests.customerId,
      })
      .from(returnRequests)
      .where(eq(returnRequests.id, returnRequestId))
      .limit(1);

    if (!ret || !customerIds.includes(ret.customerId)) {
      return { error: "Return request not found." };
    }

    const [session] = await db
      .select({ id: resolutionSessions.id })
      .from(resolutionSessions)
      .where(eq(resolutionSessions.returnRequestId, ret.id))
      .limit(1);

    if (session) {
      await generateExchangeOffersForReturn({
        returnRequestId: ret.id,
        merchantId: ret.merchantId,
        sessionId: session.id,
      });
    }

    revalidatePath(`/returns/${returnRequestId}`);
    return { ok: true };
  } catch (err) {
    return {
      error: sanitizePublicActionError(err, "Unable to load exchange offers."),
    };
  }
}

export async function acceptExchangeOfferAction(payload: {
  returnRequestId: string;
  exchangeOfferId: string;
  idempotencyKey: string;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const viewer = await requireViewerForApi();
    enforceRateLimit({
      key: `exchange:accept:${viewer.userId}`,
      maxRequests: 20,
      windowMs: 10 * 60 * 1000,
    });
    await acceptExchangeOfferAtomic(viewer, payload);
    revalidatePath(`/returns/${payload.returnRequestId}`);
    revalidatePath("/returns");
    revalidatePath("/store");
    revalidatePath("/merchant");
    return { ok: true };
  } catch (err) {
    return {
      error: sanitizePublicActionError(err, "Unable to accept exchange offer."),
    };
  }
}

export async function requestRefundAction(payload: {
  returnRequestId: string;
  reasonNote?: string;
  idempotencyKey: string;
}): Promise<{ ok?: boolean; error?: string }> {
  try {
    const viewer = await requireViewerForApi();
    enforceRateLimit({
      key: `refund:request:${viewer.userId}`,
      maxRequests: 20,
      windowMs: 10 * 60 * 1000,
    });
    await requestReturnRefundAtomic(viewer, payload);
    revalidatePath(`/returns/${payload.returnRequestId}`);
    revalidatePath("/returns");
    revalidatePath("/merchant");
    return { ok: true };
  } catch (err) {
    return {
      error: sanitizePublicActionError(err, "Unable to submit refund request."),
    };
  }
}
