import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  evidenceAssessments,
  merchantMembers,
  merchantSettings,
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
    ret.status === "REJECTED"
  ) {
    throw new AppError(
      "STATE_TRANSITION_INVALID",
      "Cannot upload evidence to a closed return request."
    );
  }

  const [settings] = await db
    .select({ maxMb: merchantSettings.maxEvidenceUploadMb })
    .from(merchantSettings)
    .where(eq(merchantSettings.merchantId, ret.merchantId))
    .limit(1);

  const maxBytes = (settings?.maxMb ?? 10) * 1024 * 1024;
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

  const [inserted] = await db
    .insert(returnEvidence)
    .values({
      id: evidenceId,
      merchantId: ret.merchantId,
      returnRequestId: ret.id,
      uploadedByProfileId: params.viewer.userId,
      storageBucket: env.SUPABASE_EVIDENCE_BUCKET,
      storagePath,
      fileName: params.fileName.slice(0, 120),
      mimeType: validatedMeta.mimeType,
      fileSizeBytes: params.bytes.byteLength,
      sha256Checksum,
      status: "uploaded",
      caption: params.caption?.trim() || null,
    })
    .returning();

  // Deterministic assessment record (clearly labeled non-AI)
  const items = await db
    .select({
      unitPriceCents: returnItems.unitPriceCents,
      quantity: returnItems.quantity,
    })
    .from(returnItems)
    .where(eq(returnItems.returnRequestId, ret.id));

  const returnValueCents = items.reduce(
    (sum, i) => sum + i.unitPriceCents * i.quantity,
    0
  );

  const [policySettings] = await db
    .select({ highValueCents: merchantSettings.autoEscalateHighValueCents })
    .from(merchantSettings)
    .where(eq(merchantSettings.merchantId, ret.merchantId))
    .limit(1);

  const highValue =
    returnValueCents >= (policySettings?.highValueCents ?? 25000);
  const needsReview =
    ret.primaryReason === "damaged" ||
    ret.primaryReason === "wrong_item" ||
    highValue;

  const targetStatus: ReturnStatus = needsReview
    ? "MANUAL_REVIEW"
    : "EVIDENCE_ASSESSMENT";

  const { sessionId: aiSessionId } = await runEvidenceAssessmentEngine({
    merchantId: ret.merchantId,
    returnRequestId: ret.id,
    productName: ret.returnNumber,
    reportedReason: ret.primaryReason,
    customerNote: ret.customerNote ?? ret.primaryReason,
    evidenceFiles: [
      {
        id: inserted.id,
        fileName: inserted.fileName,
        mimeType: inserted.mimeType,
        fileSizeBytes: inserted.fileSizeBytes,
        caption: inserted.caption,
      },
    ],
  });

  await db.transaction(async (tx) => {
    await tx.insert(evidenceAssessments).values({
      merchantId: ret.merchantId,
      returnRequestId: ret.id,
      returnEvidenceId: inserted.id,
      aiSessionId,
      source: "deterministic",
      reportedIssue: ret.customerNote ?? ret.primaryReason,
      observableEvidence: `Verified ${validatedMeta.mimeType} upload (${Math.round(
        params.bytes.byteLength / 1024
      )} KB, SHA-256 ${sha256Checksum.slice(0, 12)}...).`,
      evidenceQuality:
        params.bytes.byteLength >= 10_000 ? "adequate" : "insufficient",
      productConsistency: "uncertain",
      uncertaintyNotes:
        "Visual AI assessment is disabled in non-AI mode; image queued for deterministic policy & merchant inspection.",
      recommendedNextAction: needsReview
        ? "Merchant review of photographic evidence; refund or replacement remains eligible."
        : "Proceed with troubleshooting or compatible exchange evaluation.",
      requiresManualReview: needsReview,
    });

    if (ret.status === "EVIDENCE_COLLECTION") {
      assertValidReturnTransition(ret.status as ReturnStatus, targetStatus);

      await tx
        .update(returnRequests)
        .set({
          status: targetStatus,
          requiresManualReview: needsReview,
          manualReviewReason: needsReview
            ? `Photographic evidence uploaded for ${ret.primaryReason} claim.`
            : null,
          updatedAt: new Date(),
        })
        .where(eq(returnRequests.id, ret.id));

      await tx.insert(returnStatusHistory).values({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        fromStatus: ret.status,
        toStatus: targetStatus,
        actorProfileId: params.viewer.userId,
        actorRole: "system",
        reason: needsReview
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
          content: needsReview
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
      entityId: inserted.id,
      metadataJson: {
        returnRequestId: ret.id,
        mimeType: validatedMeta.mimeType,
        fileSizeBytes: params.bytes.byteLength,
      },
    });
  });

  return inserted;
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

  if (ev.returnStatus === "COMPLETED" || ev.returnStatus === "CANCELLED") {
    throw new AppError(
      "STATE_TRANSITION_INVALID",
      "Evidence cannot be deleted on closed returns."
    );
  }

  const admin = createSupabaseAdminClient();
  await admin.storage.from(ev.storageBucket).remove([ev.storagePath]);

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
    .select({
      id: returnEvidence.id,
      fileName: returnEvidence.fileName,
      mimeType: returnEvidence.mimeType,
      fileSizeBytes: returnEvidence.fileSizeBytes,
      status: returnEvidence.status,
      caption: returnEvidence.caption,
      createdAt: returnEvidence.createdAt,
    })
    .from(returnEvidence)
    .where(
      and(
        eq(returnEvidence.returnRequestId, returnRequestId),
        isNull(returnEvidence.deletedAt)
      )
    )
    .orderBy(desc(returnEvidence.createdAt));
}
