import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  evidenceAssessments,
  merchantMembers,
  merchantSettings,
  products,
  productVariants,
  resolutionMessages,
  resolutionSessions,
  returnEvidence,
  returnItems,
  returnRequests,
  returnStatusHistory,
} from "@/db/schema";
import { runEvidenceAssessmentEngine } from "@/ai/engines/evidence-assessment";
import type { AuthenticatedViewer } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/env/server";
import {
  buildEvidenceStoragePath,
  detectImageMimeFromBytes,
  validateEvidenceUploadMetadata,
} from "@/lib/security/upload-validation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AppError } from "@/lib/utils/errors";
import {
  assertValidReturnTransition,
  type ReturnStatus,
} from "@/features/returns/state-machine";

export async function uploadReturnEvidenceFile(params: {
  viewer: AuthenticatedViewer;
  returnRequestId: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  caption?: string;
}) {
  const customerIds = params.viewer.customerAccounts.map((c) => c.customerId);

  const [ret] = await db
    .select()
    .from(returnRequests)
    .where(eq(returnRequests.id, params.returnRequestId))
    .limit(1);

  if (!ret || !customerIds.includes(ret.customerId)) {
    throw new AppError(
      "NOT_FOUND",
      "Return request not found for your customer account."
    );
  }

  if (
    ret.status === "COMPLETED" ||
    ret.status === "CANCELLED" ||
    ret.status === "REJECTED" ||
    ret.status === "EXCHANGE_ACCEPTED" ||
    ret.status === "RESOLVED"
  ) {
    throw new AppError(
      "STATE_TRANSITION_INVALID",
      "Cannot upload evidence to a closed or resolved return request."
    );
  }

  const [policySettings, itemRows] = await Promise.all([
    db
      .select({
        maxMb: merchantSettings.maxEvidenceUploadMb,
        highValueCents: merchantSettings.autoEscalateHighValueCents,
      })
      .from(merchantSettings)
      .where(eq(merchantSettings.merchantId, ret.merchantId))
      .limit(1),
    db
      .select({
        productName: products.name,
        variantTitle: productVariants.title,
        sku: productVariants.sku,
        unitPriceCents: returnItems.unitPriceCents,
        quantity: returnItems.quantity,
      })
      .from(returnItems)
      .innerJoin(productVariants, eq(returnItems.variantId, productVariants.id))
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(eq(returnItems.returnRequestId, ret.id)),
  ]);

  const maxBytes = (policySettings[0]?.maxMb ?? 10) * 1024 * 1024;
  const validatedMeta = validateEvidenceUploadMetadata({
    mimeType: params.mimeType,
    fileSizeBytes: params.bytes.byteLength,
    maxBytes,
  });

  const detectedMime = detectImageMimeFromBytes(params.bytes);
  if (!detectedMime || detectedMime !== validatedMeta.mimeType) {
    throw new AppError(
      "UPLOAD_INVALID",
      "File signature does not match declared JPEG, PNG, or WebP image format."
    );
  }

  const returnValueCents = itemRows.reduce(
    (sum, i) => sum + i.unitPriceCents * i.quantity,
    0
  );
  const productLabel =
    itemRows.length > 0
      ? itemRows.map((i) => `${i.productName} (${i.variantTitle})`).join(", ")
      : "Returned item";
  const skuList = itemRows.map((i) => i.sku);

  const evidenceId = crypto.randomUUID();
  const storagePath = buildEvidenceStoragePath({
    merchantId: ret.merchantId,
    customerId: ret.customerId,
    returnRequestId: ret.id,
    evidenceId,
    extension: validatedMeta.extension,
  });

  const sha256Checksum = crypto
    .createHash("sha256")
    .update(params.bytes)
    .digest("hex");

  const env = getServerEnv();
  const admin = createSupabaseAdminClient();
  const { error: uploadError } = await admin.storage
    .from(env.SUPABASE_EVIDENCE_BUCKET)
    .upload(storagePath, params.bytes, {
      contentType: validatedMeta.mimeType,
      upsert: false,
    });

  if (uploadError) {
    throw new AppError(
      "INTERNAL_ERROR",
      `Failed to store evidence file: ${uploadError.message}`
    );
  }

  // Preserve uploaded storage blob if AI assessment hits fallback, and roll back storage only if DB persistence itself fails
  try {
    const cleanFileName = params.fileName.slice(0, 120);
    const cleanCaption = params.caption?.trim() || null;

    // Include up to 3 prior uploaded evidence images so multi-image context is assessed holistically
    const priorEvidenceRows = await db
      .select()
      .from(returnEvidence)
      .where(
        and(
          eq(returnEvidence.returnRequestId, ret.id),
          isNull(returnEvidence.deletedAt)
        )
      )
      .orderBy(desc(returnEvidence.createdAt))
      .limit(3);

    const priorHydratedFiles = await Promise.all(
      priorEvidenceRows.map(async (ev) => {
        try {
          const downloaded = await getAuthorizedEvidenceBytes({
            merchantId: ret.merchantId,
            returnRequestId: ret.id,
            evidenceId: ev.id,
          });
          return {
            id: ev.id,
            fileName: ev.fileName,
            mimeType: downloaded.mimeType,
            fileSizeBytes: ev.fileSizeBytes,
            sha256Prefix: ev.sha256Checksum?.slice(0, 12),
            caption: ev.caption,
            bytes: downloaded.bytes,
          };
        } catch {
          return {
            id: ev.id,
            fileName: ev.fileName,
            mimeType: ev.mimeType,
            fileSizeBytes: ev.fileSizeBytes,
            sha256Prefix: ev.sha256Checksum?.slice(0, 12),
            caption: ev.caption,
          };
        }
      })
    );

    const { sessionId: aiSessionId, result: assessment } =
      await runEvidenceAssessmentEngine({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        productLabel,
        skuList,
        reportedReason: ret.primaryReason,
        customerNote: ret.customerNote ?? ret.primaryReason,
        returnValueCents,
        highValueEscalationThresholdCents:
          policySettings[0]?.highValueCents ?? 25000,
        evidenceFiles: [
          {
            id: evidenceId,
            fileName: cleanFileName,
            mimeType: validatedMeta.mimeType,
            fileSizeBytes: params.bytes.byteLength,
            sha256Prefix: sha256Checksum.slice(0, 12),
            caption: cleanCaption,
            bytes: params.bytes,
          },
          ...priorHydratedFiles,
        ],
      });

    const targetStatus: ReturnStatus = assessment.requiresManualReview
      ? "MANUAL_REVIEW"
      : "EVIDENCE_ASSESSMENT";

    const inserted = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select id from public.return_requests where id = ${ret.id} for update`
      );

      const [lockedRet] = await tx
        .select({ status: returnRequests.status })
        .from(returnRequests)
        .where(eq(returnRequests.id, ret.id))
        .limit(1);

      if (
        !lockedRet ||
        ["COMPLETED", "CANCELLED", "REJECTED", "EXCHANGE_ACCEPTED", "RESOLVED"].includes(
          lockedRet.status
        )
      ) {
        throw new AppError(
          "STATE_TRANSITION_INVALID",
          "Return closed before evidence could be recorded."
        );
      }

      const [createdEvidence] = await tx
        .insert(returnEvidence)
        .values({
          id: evidenceId,
          merchantId: ret.merchantId,
          returnRequestId: ret.id,
          uploadedByProfileId: params.viewer.userId,
          storageBucket: env.SUPABASE_EVIDENCE_BUCKET,
          storagePath,
          fileName: cleanFileName,
          mimeType: validatedMeta.mimeType,
          fileSizeBytes: params.bytes.byteLength,
          sha256Checksum,
          status: "uploaded",
          caption: cleanCaption,
        })
        .returning();

      await tx.insert(evidenceAssessments).values({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        returnEvidenceId: createdEvidence.id,
        aiSessionId,
        source: assessment.sourceMode === "ai_vision" ? "ai" : "deterministic",
        reportedIssue: assessment.reportedIssue,
        observableEvidence: assessment.observableEvidence,
        evidenceQuality: assessment.evidenceQuality,
        productConsistency: assessment.productConsistency,
        uncertaintyNotes: assessment.uncertaintyNotes,
        recommendedNextAction: assessment.recommendedNextAction,
        requiresManualReview: assessment.requiresManualReview,
      });

      if (lockedRet.status === "EVIDENCE_COLLECTION") {
        assertValidReturnTransition(
          lockedRet.status as ReturnStatus,
          targetStatus
        );

        await tx
          .update(returnRequests)
          .set({
            status: targetStatus,
            requiresManualReview: assessment.requiresManualReview,
            manualReviewReason: assessment.requiresManualReview
              ? `Photographic evidence uploaded for ${productLabel} (${ret.primaryReason}).`
              : null,
            updatedAt: new Date(),
          })
          .where(eq(returnRequests.id, ret.id));

        await tx.insert(returnStatusHistory).values({
          merchantId: ret.merchantId,
          returnRequestId: ret.id,
          fromStatus: lockedRet.status,
          toStatus: targetStatus,
          actorProfileId: params.viewer.userId,
          actorRole: "system",
          reason: assessment.requiresManualReview
            ? "Evidence recorded; routed to merchant manual review while preserving refund & exchange eligibility."
            : "Evidence recorded; ready for next resolution step.",
        });

        const [session] = await tx
          .select({ id: resolutionSessions.id })
          .from(resolutionSessions)
          .where(eq(resolutionSessions.returnRequestId, ret.id))
          .limit(1);

        if (session) {
          await tx.insert(resolutionMessages).values({
            merchantId: ret.merchantId,
            sessionId: session.id,
            senderType: "system",
            content: assessment.requiresManualReview
              ? "Evidence photo securely saved. Our team will verify it shortly — you can still review compatible exchanges or request a policy-eligible refund below."
              : "Evidence photo securely saved. Continue with resolution options below.",
          });
        }
      }

      await tx.insert(auditLogs).values({
        merchantId: ret.merchantId,
        actorProfileId: params.viewer.userId,
        actorRole: "customer",
        action: "evidence.uploaded",
        entityType: "return_evidence",
        entityId: createdEvidence.id,
        metadataJson: {
          returnRequestId: ret.id,
          productLabel,
          mimeType: validatedMeta.mimeType,
          fileSizeBytes: params.bytes.byteLength,
        },
      });

      return createdEvidence;
    });

    return inserted;
  } catch (err) {
    await admin.storage
      .from(env.SUPABASE_EVIDENCE_BUCKET)
      .remove([storagePath])
      .catch(() => {});
    throw err;
  }
}

export async function getAuthorizedEvidenceSignedUrl(params: {
  viewer: AuthenticatedViewer;
  evidenceId: string;
}): Promise<{ signedUrl: string; mimeType: string; fileName: string }> {
  const [ev] = await db
    .select({
      id: returnEvidence.id,
      merchantId: returnEvidence.merchantId,
      returnRequestId: returnEvidence.returnRequestId,
      storageBucket: returnEvidence.storageBucket,
      storagePath: returnEvidence.storagePath,
      mimeType: returnEvidence.mimeType,
      fileName: returnEvidence.fileName,
      deletedAt: returnEvidence.deletedAt,
      customerId: returnRequests.customerId,
    })
    .from(returnEvidence)
    .innerJoin(
      returnRequests,
      eq(returnEvidence.returnRequestId, returnRequests.id)
    )
    .where(and(eq(returnEvidence.id, params.evidenceId), isNull(returnEvidence.deletedAt)))
    .limit(1);

  if (!ev) {
    throw new AppError("NOT_FOUND", "Evidence record not found.");
  }

  const isOwner = params.viewer.customerAccounts.some(
    (c) => c.customerId === ev.customerId
  );
  const isMerchant = params.viewer.merchantMemberships.some(
    (m) => m.merchantId === ev.merchantId
  );

  if (!isOwner && !isMerchant) {
    throw new AppError(
      "FORBIDDEN",
      "You are not authorized to access this private evidence file."
    );
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage
    .from(ev.storageBucket)
    .createSignedUrl(ev.storagePath, 120);

  if (error || !data?.signedUrl) {
    throw new AppError(
      "INTERNAL_ERROR",
      "Unable to generate temporary evidence view link."
    );
  }

  return {
    signedUrl: data.signedUrl,
    mimeType: ev.mimeType,
    fileName: ev.fileName,
  };
}

/**
 * Server-only helper preparing authorized raw evidence bytes from the private
 * bucket for subsequent multimodal Vision AI inspection.
 */
export async function getAuthorizedEvidenceBytes(params: {
  merchantId: string;
  returnRequestId: string;
  evidenceId: string;
}): Promise<{
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
  sha256Checksum: string | null;
}> {
  const [ev] = await db
    .select({
      storageBucket: returnEvidence.storageBucket,
      storagePath: returnEvidence.storagePath,
      mimeType: returnEvidence.mimeType,
      fileName: returnEvidence.fileName,
      sha256Checksum: returnEvidence.sha256Checksum,
    })
    .from(returnEvidence)
    .where(
      and(
        eq(returnEvidence.id, params.evidenceId),
        eq(returnEvidence.merchantId, params.merchantId),
        eq(returnEvidence.returnRequestId, params.returnRequestId),
        isNull(returnEvidence.deletedAt)
      )
    )
    .limit(1);

  if (!ev) {
    throw new AppError("NOT_FOUND", "Scoped evidence record not found.");
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.storage
    .from(ev.storageBucket)
    .download(ev.storagePath);

  if (error || !data) {
    throw new AppError(
      "INTERNAL_ERROR",
      "Failed to retrieve private evidence object for server inspection."
    );
  }

  const arrayBuffer = await data.arrayBuffer();
  return {
    bytes: new Uint8Array(arrayBuffer),
    mimeType: ev.mimeType,
    fileName: ev.fileName,
    sha256Checksum: ev.sha256Checksum,
  };
}

export async function removeReturnEvidenceFile(params: {
  viewer: AuthenticatedViewer;
  evidenceId: string;
}) {
  const [ev] = await db
    .select({
      id: returnEvidence.id,
      merchantId: returnEvidence.merchantId,
      returnRequestId: returnEvidence.returnRequestId,
      storageBucket: returnEvidence.storageBucket,
      storagePath: returnEvidence.storagePath,
      uploadedByProfileId: returnEvidence.uploadedByProfileId,
      returnStatus: returnRequests.status,
    })
    .from(returnEvidence)
    .innerJoin(
      returnRequests,
      eq(returnEvidence.returnRequestId, returnRequests.id)
    )
    .where(and(eq(returnEvidence.id, params.evidenceId), isNull(returnEvidence.deletedAt)))
    .limit(1);

  if (!ev) {
    throw new AppError("NOT_FOUND", "Evidence not found.");
  }

  const isMerchantMember = await db
    .select({ id: merchantMembers.id })
    .from(merchantMembers)
    .where(
      and(
        eq(merchantMembers.merchantId, ev.merchantId),
        eq(merchantMembers.profileId, params.viewer.userId),
        eq(merchantMembers.isActive, true)
      )
    )
    .limit(1);

  const isUploader = ev.uploadedByProfileId === params.viewer.userId;
  if (!isUploader && isMerchantMember.length === 0) {
    throw new AppError("FORBIDDEN", "Not permitted to delete this evidence.");
  }

  if (
    ev.returnStatus === "COMPLETED" ||
    ev.returnStatus === "CANCELLED" ||
    ev.returnStatus === "EXCHANGE_ACCEPTED" ||
    ev.returnStatus === "RESOLVED"
  ) {
    throw new AppError(
      "STATE_TRANSITION_INVALID",
      "Evidence cannot be deleted on closed or resolved returns."
    );
  }

  const admin = createSupabaseAdminClient();
  const { error: removeError } = await admin.storage
    .from(ev.storageBucket)
    .remove([ev.storagePath]);

  if (removeError) {
    throw new AppError(
      "INTERNAL_ERROR",
      `Failed to remove storage object: ${removeError.message}`
    );
  }

  await db
    .update(returnEvidence)
    .set({ status: "deleted", deletedAt: new Date() })
    .where(eq(returnEvidence.id, ev.id));

  await db.insert(auditLogs).values({
    merchantId: ev.merchantId,
    actorProfileId: params.viewer.userId,
    actorRole: isMerchantMember.length > 0 ? "merchant" : "customer",
    action: "evidence.deleted",
    entityType: "return_evidence",
    entityId: ev.id,
  });
}

export async function listEvidenceForReturn(returnRequestId: string) {
  return db
    .select()
    .from(returnEvidence)
    .where(
      and(
        eq(returnEvidence.returnRequestId, returnRequestId),
        isNull(returnEvidence.deletedAt)
      )
    )
    .orderBy(desc(returnEvidence.createdAt));
}

/**
 * Re-runs multimodal Vision evidence assessment for an existing return using
 * authorized bytes downloaded securely from private Supabase Storage.
 */
export async function reassessReturnEvidenceWithVision(params: {
  merchantId: string;
  actorProfileId: string;
  returnRequestId: string;
}) {
  const [ret] = await db
    .select()
    .from(returnRequests)
    .where(
      and(
        eq(returnRequests.id, params.returnRequestId),
        eq(returnRequests.merchantId, params.merchantId)
      )
    )
    .limit(1);

  if (!ret) {
    throw new AppError("NOT_FOUND", "Return request not found for merchant.");
  }

  const [policySettings, itemRows, uploadedRows] = await Promise.all([
    db
      .select({ highValueCents: merchantSettings.autoEscalateHighValueCents })
      .from(merchantSettings)
      .where(eq(merchantSettings.merchantId, ret.merchantId))
      .limit(1),
    db
      .select({
        productName: products.name,
        variantTitle: productVariants.title,
        sku: productVariants.sku,
        unitPriceCents: returnItems.unitPriceCents,
        quantity: returnItems.quantity,
      })
      .from(returnItems)
      .innerJoin(productVariants, eq(returnItems.variantId, productVariants.id))
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(eq(returnItems.returnRequestId, ret.id)),
    db
      .select()
      .from(returnEvidence)
      .where(
        and(
          eq(returnEvidence.returnRequestId, ret.id),
          isNull(returnEvidence.deletedAt)
        )
      )
      .orderBy(desc(returnEvidence.createdAt))
      .limit(4),
  ]);

  if (uploadedRows.length === 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "No uploaded evidence files are available on this return to inspect."
    );
  }

  const returnValueCents = itemRows.reduce(
    (sum, i) => sum + i.unitPriceCents * i.quantity,
    0
  );
  const productLabel =
    itemRows.length > 0
      ? itemRows.map((i) => `${i.productName} (${i.variantTitle})`).join(", ")
      : "Returned item";

  const hydratedFiles = await Promise.all(
    uploadedRows.map(async (ev) => {
      const downloaded = await getAuthorizedEvidenceBytes({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        evidenceId: ev.id,
      });
      return {
        id: ev.id,
        fileName: ev.fileName,
        mimeType: downloaded.mimeType,
        fileSizeBytes: ev.fileSizeBytes,
        sha256Prefix: ev.sha256Checksum?.slice(0, 12),
        caption: ev.caption,
        bytes: downloaded.bytes,
      };
    })
  );

  const { sessionId: aiSessionId, result, executionMeta } =
    await runEvidenceAssessmentEngine({
      merchantId: ret.merchantId,
      returnRequestId: ret.id,
      productLabel,
      skuList: itemRows.map((i) => i.sku),
      reportedReason: ret.primaryReason,
      customerNote: ret.customerNote ?? ret.primaryReason,
      returnValueCents,
      highValueEscalationThresholdCents: policySettings[0]?.highValueCents ?? 25000,
      evidenceFiles: hydratedFiles,
    });

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from public.return_requests where id = ${ret.id} for update`
    );

    await tx.insert(evidenceAssessments).values({
      merchantId: ret.merchantId,
      returnRequestId: ret.id,
      returnEvidenceId: uploadedRows[0].id,
      aiSessionId,
      source: result.sourceMode === "ai_vision" ? "ai" : "deterministic",
      reportedIssue: result.reportedIssue,
      observableEvidence: result.observableEvidence,
      evidenceQuality: result.evidenceQuality,
      productConsistency: result.productConsistency,
      uncertaintyNotes: result.uncertaintyNotes,
      recommendedNextAction: result.recommendedNextAction,
      requiresManualReview: result.requiresManualReview,
      reviewerProfileId: params.actorProfileId,
      reviewedAt: new Date(),
    });

    if (
      result.requiresManualReview &&
      !ret.requiresManualReview &&
      !["COMPLETED", "CANCELLED", "REJECTED", "EXCHANGE_ACCEPTED", "RESOLVED"].includes(
        ret.status
      )
    ) {
      await tx
        .update(returnRequests)
        .set({ requiresManualReview: true, updatedAt: new Date() })
        .where(eq(returnRequests.id, ret.id));
    }

    await tx.insert(auditLogs).values({
      merchantId: ret.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: "evidence.reassessed",
      entityType: "return_request",
      entityId: ret.id,
      metadataJson: {
        aiSessionId,
        sourceMode: result.sourceMode,
        provider: executionMeta.executedProvider,
        modelId: executionMeta.executedModelId,
        evidenceQuality: result.evidenceQuality,
        requiresManualReview: result.requiresManualReview,
      },
    });
  });

  return { assessment: result, executionMeta };
}
