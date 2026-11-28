import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  exchangeOrders,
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
 * Generates up to 3 manual-grounded troubleshooting steps from tenant/product
 * scoped PostgreSQL FTS while preventing duplicate attempt creation under races.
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
  const priorAttempts = await db
    .select({
      attemptNumber: troubleshootingAttempts.attemptNumber,
      suggestedStepsJson: troubleshootingAttempts.suggestedStepsJson,
      customerFeedback: troubleshootingAttempts.customerFeedback,
    })
    .from(troubleshootingAttempts)
    .where(eq(troubleshootingAttempts.sessionId, params.sessionId))
    .orderBy(asc(troubleshootingAttempts.attemptNumber));

  const { sessionId: aiSessionId, output, executionMeta } =
    await runTroubleshootingEngine({
      merchantId: params.merchantId,
      returnRequestId: params.returnRequestId,
      productId: params.productId,
      queryText: params.queryText,
      attemptNumber: params.attemptNumber,
      previousAttempts: priorAttempts.map((a) => ({
        attemptNumber: a.attemptNumber,
        steps: a.suggestedStepsJson.map((s) => ({
          title: s.title,
          instruction: s.instruction,
        })),
        customerFeedback: a.customerFeedback,
      })),
    });

  const steps: TroubleshootingStep[] = output.steps;
  const primaryDocId: string | null = output.primaryDocumentId;

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from public.resolution_sessions where id = ${params.sessionId} for update`
    );

    const [existingAttempt] = await tx
      .select()
      .from(troubleshootingAttempts)
      .where(
        and(
          eq(troubleshootingAttempts.sessionId, params.sessionId),
          eq(troubleshootingAttempts.attemptNumber, params.attemptNumber)
        )
      )
      .limit(1);

    if (existingAttempt) {
      return {
        attemptId: existingAttempt.id,
        steps: existingAttempt.suggestedStepsJson,
        knowledgeDocumentId: existingAttempt.knowledgeDocumentId,
      };
    }

    const [createdAttempt] = await tx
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

    await tx
      .update(resolutionSessions)
      .set({
        troubleshootingAttemptCount: params.attemptNumber,
        currentStep: "troubleshooting",
        updatedAt: new Date(),
      })
      .where(eq(resolutionSessions.id, params.sessionId));

    const sourceLabel = output.primaryDocumentTitle
      ? ` from "${output.primaryDocumentTitle}"`
      : "";
    const manualBanner =
      output.insufficientKnowledge && output.manualAssistanceNote
        ? ` ${output.manualAssistanceNote}`
        : "";
    await tx.insert(resolutionMessages).values({
      merchantId: params.merchantId,
      sessionId: params.sessionId,
      senderType: "system",
      content: `Prepared ${steps.length} guided troubleshooting check(s)${sourceLabel} (Attempt ${params.attemptNumber}/3).${manualBanner}`,
      structuredPayloadJson: {
        attemptNumber: params.attemptNumber,
        retrievalMode: output.retrievalMode,
        sourceMode: output.sourceMode,
        insufficientKnowledge: output.insufficientKnowledge,
        manualAssistanceNote: output.manualAssistanceNote ?? null,
        primaryDocumentId: primaryDocId,
        primaryDocumentTitle: output.primaryDocumentTitle,
        aiSessionId,
        executionMode: executionMeta.executionMode,
        executedProvider: executionMeta.executedProvider,
        executedModelId: executionMeta.executedModelId,
        fallbackReasons: executionMeta.fallbackReasons,
        steps,
      },
    });

    return {
      attemptId: createdAttempt.id,
      steps,
      knowledgeDocumentId: primaryDocId,
    };
  });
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

  const stepPrep = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from public.return_requests where id = ${params.returnRequestId} for update`
    );

    const [ret] = await tx
      .select()
      .from(returnRequests)
      .where(eq(returnRequests.id, params.returnRequestId))
      .limit(1);

    if (!ret || !customerIds.includes(ret.customerId)) {
      throw new AppError("NOT_FOUND", "Return request not found.");
    }

    if (ret.status !== "TROUBLESHOOTING") {
      throw new AppError(
        "STATE_TRANSITION_INVALID",
        `Troubleshooting actions are unavailable while return is in ${ret.status} status.`
      );
    }

    const [existingExchange] = await tx
      .select({ id: exchangeOrders.id })
      .from(exchangeOrders)
      .where(eq(exchangeOrders.returnRequestId, ret.id))
      .limit(1);

    const [existingRefund] = await tx
      .select({ id: financialEvents.id })
      .from(financialEvents)
      .where(
        and(
          eq(financialEvents.returnRequestId, ret.id),
          eq(financialEvents.eventType, "refund_issued_simulated")
        )
      )
      .limit(1);

    if (existingExchange || existingRefund) {
      throw new AppError(
        "CONFLICT",
        "This return already has a finalized exchange or refund."
      );
    }

    const [session] = await tx
      .select()
      .from(resolutionSessions)
      .where(eq(resolutionSessions.returnRequestId, ret.id))
      .limit(1);

    if (!session) {
      throw new AppError("NOT_FOUND", "Resolution session not found.");
    }

    await tx.execute(
      sql`select id from public.resolution_sessions where id = ${session.id} for update`
    );

    const attempts = await tx
      .select()
      .from(troubleshootingAttempts)
      .where(eq(troubleshootingAttempts.sessionId, session.id))
      .orderBy(asc(troubleshootingAttempts.attemptNumber));

    const latestAttempt = attempts[attempts.length - 1];

    if (params.action === "confirm_resolved") {
      assertValidReturnTransition(ret.status as ReturnStatus, "RESOLVED");

      const [policy] = await tx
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

      return {
        done: true as const,
        result: {
          status: "COMPLETED" as ReturnStatus,
          attemptCount: session.troubleshootingAttemptCount,
          shouldGenerateExchanges: false,
        },
      };
    }

    if (params.action === "request_steps") {
      if (session.troubleshootingAttemptCount >= 3) {
        assertValidReturnTransition(ret.status as ReturnStatus, "EXCHANGE_OFFERED");
        await tx
          .update(returnRequests)
          .set({ status: "EXCHANGE_OFFERED", updatedAt: new Date() })
          .where(eq(returnRequests.id, ret.id));

        await tx.insert(returnStatusHistory).values({
          merchantId: ret.merchantId,
          returnRequestId: ret.id,
          fromStatus: ret.status,
          toStatus: "EXCHANGE_OFFERED",
          actorProfileId: params.viewer.userId,
          actorRole: "system",
          reason:
            "Maximum troubleshooting attempts (3/3) reached; offering exchange or refund choices.",
        });

        return {
          done: true as const,
          result: {
            status: "EXCHANGE_OFFERED" as ReturnStatus,
            attemptCount: session.troubleshootingAttemptCount,
            shouldGenerateExchanges: true,
          },
        };
      }

      const [retItem] = await tx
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
        await tx.insert(resolutionMessages).values({
          merchantId: ret.merchantId,
          sessionId: session.id,
          senderType: "customer",
          senderProfileId: params.viewer.userId,
          content: params.customerFeedback,
        });
      }

      return {
        done: false as const,
        nextAttemptNumber: session.troubleshootingAttemptCount + 1,
        merchantId: ret.merchantId,
        sessionId: session.id,
        productId: retItem?.productId ?? null,
        queryText: `${retItem?.productName ?? ""} ${ret.primaryReason} ${ret.customerNote ?? ""} ${params.customerFeedback ?? ""}`,
        currentStatus: ret.status as ReturnStatus,
      };
    }

    // skip or mark_unresolved -> preserve customer right to exchange or legitimate refund
    assertValidReturnTransition(ret.status as ReturnStatus, "EXCHANGE_OFFERED");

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

    return {
      done: true as const,
      result: {
        status: "EXCHANGE_OFFERED" as ReturnStatus,
        attemptCount: session.troubleshootingAttemptCount,
        shouldGenerateExchanges: true,
      },
    };
  });

  if (stepPrep.done) {
    return stepPrep.result;
  }

  await generateTroubleshootingAttempt({
    returnRequestId: params.returnRequestId,
    merchantId: stepPrep.merchantId,
    sessionId: stepPrep.sessionId,
    queryText: stepPrep.queryText,
    productId: stepPrep.productId,
    attemptNumber: stepPrep.nextAttemptNumber,
  });

  return {
    status: stepPrep.currentStatus,
    attemptCount: stepPrep.nextAttemptNumber,
    shouldGenerateExchanges: false,
  };
}
