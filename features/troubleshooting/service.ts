import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  financialEvents,
  products,
  productVariants,
  resolutionMessages,
  resolutionSessions,
  returnItems,
  returnPolicies,
  returnRequests,
  returnStatusHistory,
  troubleshootingAttempts,
} from "@/db/schema";
import { runTroubleshootingEngine } from "@/ai/engines/troubleshooting";
import type { TroubleshootingStep } from "@/db/schema/returns";
import type { AuthenticatedViewer } from "@/lib/auth/session";
import { AppError } from "@/lib/utils/errors";
import {
  assertValidReturnTransition,
  type ReturnStatus,
} from "@/features/returns/state-machine";

/**
 * Generates up to 3 manual-grounded troubleshooting steps from PostgreSQL FTS.
 */
export async function generateTroubleshootingAttempt(params: {
  returnRequestId: string;
  merchantId: string;
  sessionId: string;
  queryText: string;
  productId: string | null;
  attemptNumber: number;
}): Promise<{
  attemptId: string;
  steps: TroubleshootingStep[];
  knowledgeDocumentId: string | null;
}> {
  const { output } = await runTroubleshootingEngine({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    productId: params.productId,
    queryText: params.queryText,
    attemptNumber: params.attemptNumber,
  });

  const steps: TroubleshootingStep[] = output.steps;
  const primaryDocId: string | null = output.primaryDocumentId;
  const matches = output.groundedChunkIds;

  const [createdAttempt] = await db
    .insert(troubleshootingAttempts)
    .values({
      merchantId: params.merchantId,
      returnRequestId: params.returnRequestId,
      sessionId: params.sessionId,
      attemptNumber: params.attemptNumber,
      knowledgeDocumentId: primaryDocId,
      suggestedStepsJson: steps,
      wasResolved: false,
      skipped: false,
    })
    .returning();

  await db
    .update(resolutionSessions)
    .set({
      troubleshootingAttemptCount: params.attemptNumber,
      currentStep: "troubleshooting",
      updatedAt: new Date(),
    })
    .where(eq(resolutionSessions.id, params.sessionId));

  await db.insert(resolutionMessages).values({
    merchantId: params.merchantId,
    sessionId: params.sessionId,
    senderType: "system",
    content:
      matches.length > 0
        ? `Retrieved ${steps.length} manual-grounded troubleshooting check(s) (Attempt ${params.attemptNumber}/3).`
        : `Generated standard hardware checklist (Attempt ${params.attemptNumber}/3).`,
    structuredPayloadJson: {
      attemptNumber: params.attemptNumber,
      retrievalMode: matches.length > 0 ? "fts_keyword" : "fallback",
      steps,
    },
  });

  return {
    attemptId: createdAttempt.id,
    steps,
    knowledgeDocumentId: primaryDocId,
  };
}

export async function handleCustomerTroubleshootingFeedback(params: {
  viewer: AuthenticatedViewer;
  returnRequestId: string;
  action: "request_steps" | "confirm_resolved" | "mark_unresolved" | "skip";
  customerFeedback?: string;
}): Promise<{
  status: ReturnStatus;
  attemptCount: number;
  shouldGenerateExchanges: boolean;
}> {
  const customerIds = params.viewer.customerAccounts.map((c) => c.customerId);

  const [ret] = await db
    .select()
    .from(returnRequests)
    .where(eq(returnRequests.id, params.returnRequestId))
    .limit(1);

  if (!ret || !customerIds.includes(ret.customerId)) {
    throw new AppError("NOT_FOUND", "Return request not found.");
  }

  const [session] = await db
    .select()
    .from(resolutionSessions)
    .where(eq(resolutionSessions.returnRequestId, ret.id))
    .limit(1);

  if (!session) {
    throw new AppError("NOT_FOUND", "Resolution session not found.");
  }

  const attempts = await db
    .select()
    .from(troubleshootingAttempts)
    .where(eq(troubleshootingAttempts.sessionId, session.id))
    .orderBy(asc(troubleshootingAttempts.attemptNumber));

  const latestAttempt = attempts[attempts.length - 1];

  if (params.action === "confirm_resolved") {
    assertValidReturnTransition(ret.status as ReturnStatus, "RESOLVED");

    const [policy] = await db
      .select()
      .from(returnPolicies)
      .where(
        and(
          eq(returnPolicies.merchantId, ret.merchantId),
          eq(returnPolicies.isDefault, true)
        )
      )
      .limit(1);

    const estimatedSavedCents =
      (policy?.estimatedReturnShippingCents ?? 900) +
      (policy?.estimatedHandlingCostCents ?? 600);

    await db.transaction(async (tx) => {
      if (latestAttempt) {
        await tx
          .update(troubleshootingAttempts)
          .set({
            wasResolved: true,
            customerFeedback:
              params.customerFeedback ?? "Customer confirmed issue resolved.",
          })
          .where(eq(troubleshootingAttempts.id, latestAttempt.id));
      }

      await tx
        .update(resolutionSessions)
        .set({
          troubleshootingResolved: true,
          currentStep: "completed",
          summary: "Resolved via guided product troubleshooting.",
          endedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(resolutionSessions.id, session.id));

      await tx
        .update(returnRequests)
        .set({
          status: "COMPLETED",
          resolutionOutcome: "resolved_via_troubleshooting",
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(returnRequests.id, ret.id));

      await tx.insert(returnStatusHistory).values([
        {
          merchantId: ret.merchantId,
          returnRequestId: ret.id,
          fromStatus: ret.status,
          toStatus: "RESOLVED",
          actorProfileId: params.viewer.userId,
          actorRole: "customer",
          reason: "Customer confirmed troubleshooting resolved the issue.",
        },
        {
          merchantId: ret.merchantId,
          returnRequestId: ret.id,
          fromStatus: "RESOLVED",
          toStatus: "COMPLETED",
          actorProfileId: params.viewer.userId,
          actorRole: "system",
          reason: "Return closed cleanly after troubleshooting resolution.",
        },
      ]);

      await tx
        .insert(financialEvents)
        .values({
          merchantId: ret.merchantId,
          orderId: ret.orderId,
          returnRequestId: ret.id,
          eventType: "avoided_return_cost_estimated",
          amountCents: estimatedSavedCents,
          currency: ret.currency,
          isEstimated: true,
          isSimulated: true,
          description: `Estimated reverse logistics avoided via troubleshooting on ${ret.returnNumber}`,
          idempotencyKey: `avoided-ret-${ret.id}`,
        })
        .onConflictDoNothing();

      await tx.insert(resolutionMessages).values({
        merchantId: ret.merchantId,
        sessionId: session.id,
        senderType: "customer",
        senderProfileId: params.viewer.userId,
        content:
          params.customerFeedback ||
          "Confirmed — the troubleshooting steps fixed the issue.",
      });

      await tx.insert(auditLogs).values({
        merchantId: ret.merchantId,
        actorProfileId: params.viewer.userId,
        actorRole: "customer",
        action: "return.resolved_via_troubleshooting",
        entityType: "return_request",
        entityId: ret.id,
      });
    });

    return {
      status: "COMPLETED",
      attemptCount: session.troubleshootingAttemptCount,
      shouldGenerateExchanges: false,
    };
  }

  if (params.action === "request_steps") {
    if (session.troubleshootingAttemptCount >= 3) {
      // Cap reached: transition cleanly to exchange/refund choice
      assertValidReturnTransition(ret.status as ReturnStatus, "EXCHANGE_OFFERED");
      await db
        .update(returnRequests)
        .set({ status: "EXCHANGE_OFFERED", updatedAt: new Date() })
        .where(eq(returnRequests.id, ret.id));

      return {
        status: "EXCHANGE_OFFERED",
        attemptCount: session.troubleshootingAttemptCount,
        shouldGenerateExchanges: true,
      };
    }

    const [retItem] = await db
      .select({
        productId: products.id,
        productName: products.name,
      })
      .from(returnItems)
      .innerJoin(
        productVariants,
        eq(returnItems.variantId, productVariants.id)
      )
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(eq(returnItems.returnRequestId, ret.id))
      .limit(1);

    if (params.customerFeedback) {
      await db.insert(resolutionMessages).values({
        merchantId: ret.merchantId,
        sessionId: session.id,
        senderType: "customer",
        senderProfileId: params.viewer.userId,
        content: params.customerFeedback,
      });
    }

    const nextNumber = session.troubleshootingAttemptCount + 1;
    await generateTroubleshootingAttempt({
      returnRequestId: ret.id,
      merchantId: ret.merchantId,
      sessionId: session.id,
      queryText: `${retItem?.productName ?? ""} ${ret.primaryReason} ${ret.customerNote ?? ""} ${params.customerFeedback ?? ""}`,
      productId: retItem?.productId ?? null,
      attemptNumber: nextNumber,
    });

    return {
      status: ret.status as ReturnStatus,
      attemptCount: nextNumber,
      shouldGenerateExchanges: false,
    };
  }

  // Skip or mark_unresolved -> move forward to Exchange Offers / Customer Decision
  assertValidReturnTransition(ret.status as ReturnStatus, "EXCHANGE_OFFERED");

  await db.transaction(async (tx) => {
    if (latestAttempt) {
      await tx
        .update(troubleshootingAttempts)
        .set({
          skipped: params.action === "skip",
          customerFeedback:
            params.customerFeedback ??
            (params.action === "skip"
              ? "Customer chose to skip troubleshooting."
              : "Troubleshooting did not resolve the issue."),
        })
        .where(eq(troubleshootingAttempts.id, latestAttempt.id));
    }

    await tx
      .update(resolutionSessions)
      .set({
        troubleshootingSkipped: params.action === "skip",
        currentStep: "exchange_decision",
        updatedAt: new Date(),
      })
      .where(eq(resolutionSessions.id, session.id));

    await tx
      .update(returnRequests)
      .set({
        status: "EXCHANGE_OFFERED",
        updatedAt: new Date(),
      })
      .where(eq(returnRequests.id, ret.id));

    await tx.insert(returnStatusHistory).values({
      merchantId: ret.merchantId,
      returnRequestId: ret.id,
      fromStatus: ret.status,
      toStatus: "EXCHANGE_OFFERED",
      actorProfileId: params.viewer.userId,
      actorRole: "customer",
      reason:
        params.action === "skip"
          ? "Customer skipped troubleshooting; evaluating replacement and refund options."
          : "Issue persisted after troubleshooting; offering compatible exchanges and refund.",
    });

    await tx.insert(resolutionMessages).values({
      merchantId: ret.merchantId,
      sessionId: session.id,
      senderType: "customer",
      senderProfileId: params.viewer.userId,
      content:
        params.action === "skip"
          ? "Skipped troubleshooting to review exchange or refund options."
          : params.customerFeedback || "Those steps did not resolve the issue.",
    });
  });

  return {
    status: "EXCHANGE_OFFERED",
    attemptCount: session.troubleshootingAttemptCount,
    shouldGenerateExchanges: true,
  };
}
